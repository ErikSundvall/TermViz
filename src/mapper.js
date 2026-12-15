import * as d3 from "d3";
import { CATEGORY_HATCHES, NODE_COLORS, burstGraph, categoryPatternId, hatchInk, inkOf, renderSnomedDag, renderSnomedForce, renderSnomedTangled, renderTemplateTree, zoomGraph } from "./termviz-2.js";
import { loadIpsModel, loadTemplateFromText, loadTemplateFromUrl } from "./ips-model.js";
import { RELATIONSHIPS, attachSnapMap, buildListModel, isOpenEhrPath, parseSnapMap, relationshipText, serializeSnapMap } from "./snap2snomed.js";
import { leastCommonParents } from "./lcp.js";
import { cacheSize, cachedConcept, closureToRoot, conceptIsPlaceable, directChildren, hasConceptForLang, lookupDescriptions, snomedBrowserUrl } from "./snomed.js";
import { applyDomI18n, detectInitialLang, normalizeLang, persistLang, t, translateDescKind } from "./i18n.js";
import { buildMiddleCandidate, splitGraphemes, truncateMiddle } from "./middle-ellipsis.js";

const snomedSvg = document.querySelector("#snomedSvg");
const treeSvg = document.querySelector("#treeSvg");
const snomedEmpty = document.querySelector("#snomedEmpty");
const snomedLoading = document.querySelector("#snomedLoading");
const snomedLoadingText = document.querySelector("#snomedLoadingText");
const snomedCaption = document.querySelector("#snomedCaption");
const stats = document.querySelector("#stats");
const detail = document.querySelector("#detail");
const search = document.querySelector("#search");
const errorBox = document.querySelector("#error");
const filterButtons = [...document.querySelectorAll("[data-filter]")];

const linkOverlay = document.querySelector("#linkOverlay");

const state = {
  lang: detectInitialLang(),
  model: null,
  filter: "suggestions",
  query: "",
  focusId: null,
  activeIds: new Set(),
  colors: new Map(),
  colorIndex: 0,
  extraCodes: new Map(),
  snomedToken: 0,
  graph: null,
  hot: null,
  muted: new Map(),
  pins: new Map(),
  released: new Set(),
  shownLabels: new Set(),
  hiddenLabels: new Set(),
  importedCodes: new Set(),
  popNote: "",
  growToken: 0,
  descToken: 0,
  popId: null,
  grabNodeId: null,
  mapReviews: new Map(),
  mapRelations: new Map(),
  dismissIdle: new Set(),
  treeDirection: "bottom",
  templateModel: null,
  userTemplate: false,
  snomedLayout: "sugiyama",
  clustering: true,
  expandedClusters: new Set(),
  viaPostMessage: false,
  treeHidden: false,
  loading: false,
  loadingKey: "loading",
  awaitingHandoff: false,
  captionBase: "",
  lastHandoff: null,
};

function tr(key, params) {
  return t(state.lang, key, params);
}

let loadingTimer = 0;

function setLoading(on, messageKey = "loading") {
  window.clearTimeout(loadingTimer);
  loadingTimer = 0;
  state.loading = Boolean(on);
  if (on) {
    state.loadingKey = messageKey;
    const text = tr(messageKey);
    if (snomedLoadingText) snomedLoadingText.textContent = text;
    state.captionBase = text;
    if (snomedCaption) snomedCaption.textContent = text;
    if (snomedEmpty) snomedEmpty.hidden = true;
    loadingTimer = window.setTimeout(() => {
      loadingTimer = 0;
      if (state.loading && snomedLoading) snomedLoading.hidden = false;
    }, 150);
    return;
  }
  if (snomedLoading) snomedLoading.hidden = true;
  if (!state.model) {
    state.captionBase = "";
    if (snomedCaption) snomedCaption.textContent = "";
  }
}

applyDomI18n(state.lang);

function chip(text) {
  const span = document.createElement("span");
  span.className = "chip";
  span.innerHTML = text;
  return span;
}

function hasBinding(node) {
  return Boolean(node.bindings?.length || node.valueBindings?.length);
}

function project(node, predicate, hide) {
  const children = [];
  for (const child of node.children || []) {
    const projected = project(child, predicate, hide);
    if (!projected) continue;
    if (hide?.(projected)) {
      for (const nested of projected.children || []) {
        if (!nested.valueListItem) children.push(nested);
      }
    } else children.push(projected);
  }
  const keepSelf = predicate(node);
  if (!keepSelf && !children.length) return null;
  if (keepSelf) {
    const have = new Set(children.map((child) => child.id));
    for (const value of node.children || []) {
      if (!value.valueListItem || have.has(value.id)) continue;
      children.push({ ...value, children: [], open: true });
    }
  }
  return { ...node, children, open: true };
}

function openAll(node) {
  node.open = true;
  for (const child of node.children || []) openAll(child);
}

function markOpen(node, depth = 0) {
  let below = false;
  for (const child of node.children) {
    if (markOpen(child, depth + 1)) below = true;
  }
  const showsValues = (node.children || []).some((child) => child.valueListItem);
  node.open = depth < 2 || below || showsValues;
  return Boolean(node.suggestions?.length) || below || showsValues;
}

function nodeHay(node) {
  return [
    node.name,
    node.nodeId,
    node.section,
    ...(node.children || []).filter((child) => child.valueListItem).map((child) => `${child.name} ${child.nodeId}`),
    ...(node.bindings || []).map((binding) => binding.code),
    ...(node.valueBindings || []).map((binding) => `${binding.label || ""} ${binding.atCode || ""} ${binding.code}`),
    ...(node.suggestions || []).map((item) => `${item.code} ${termFor(item.code)}`),
  ].join(" ").toLowerCase();
}

function isSuggestionNode(node) {
  return Boolean(node.suggestions?.length);
}

function isBindingNode(node) {
  return hasBinding(node) || Boolean(node.scopeBindings?.length);
}

function narrowedTree(root) {
  if (state.filter === "suggestions") {
    return project(
      root,
      isSuggestionNode,
      (node) => isBindingNode(node) && !isSuggestionNode(node),
    ) || { ...root, children: [], open: true, name: tr("noMatches") };
  }
  if (state.filter === "bindings") {
    return project(
      root,
      isBindingNode,
      (node) => isSuggestionNode(node) && !isBindingNode(node),
    ) || { ...root, children: [], open: true, name: tr("noMatches") };
  }
  return root;
}

function displayTree() {
  const base = narrowedTree(state.model.tree);
  const query = state.query.trim().toLowerCase();
  if (!query) return base;
  return project(base, (node) => nodeHay(node).includes(query)) || { ...base, children: [], open: true, name: tr("noMatches") };
}

function findNode(id) {
  if (!id || !state.model?.tree) return null;
  let found = null;
  (function walk(node) {
    if (node.id === id) found = node;
    node.children?.forEach(walk);
  })(state.model.tree);
  return found;
}

function activeNodes() {
  return [...state.activeIds].map((id) => findNode(id)).filter(Boolean);
}

function assignStyle(id) {
  if (!state.colors.has(id)) {
    const index = state.colorIndex % NODE_COLORS.length;
    state.colors.set(id, { color: NODE_COLORS[index], index });
    state.colorIndex += 1;
  }
  return state.colors.get(id);
}

function colorFor(id) {
  return assignStyle(id).color;
}

function hatchFor(style) {
  return CATEGORY_HATCHES[style.index % CATEGORY_HATCHES.length];
}

function blockStyle(node) {
  const style = assignStyle(node.id);
  const ink = inkOf(style.color);
  if (node.suggestions?.length) {
    return `--node-color:${style.color};--node-ink:${ink};--hatch-ink:${hatchInk(style.color)};--hatch-angle:${hatchFor(style).angle}deg`;
  }
  return `--node-color:${style.color};--node-ink:${ink}`;
}

function codeLink(code) {
  const href = escapeHtml(snomedBrowserUrl(code, state.lang));
  return `<a class="code-link" href="${href}" target="_blank" rel="noopener noreferrer">${escapeHtml(code)}</a>`;
}

function termLink(code, text) {
  const href = escapeHtml(snomedBrowserUrl(code, state.lang));
  return `<a class="term" href="${href}" target="_blank" rel="noopener noreferrer" data-mid-ellipsis="1" data-full-text="${escapeHtml(text)}">${escapeHtml(text)}</a>`;
}

let measureCanvasCtx = null;
function getMeasureCtx() {
  if (measureCanvasCtx) return measureCanvasCtx;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  measureCanvasCtx = canvas.getContext("2d");
  return measureCanvasCtx;
}

function fitMiddleEllipsis(el) {
  const full = el.dataset.fullText ?? "";
  if (!full) return;
  const available = Math.floor(el.clientWidth);
  if (available <= 0) return;
  const maxWidth = Math.max(0, available - 1);
  const ctx = getMeasureCtx();
  let text = full;
  let truncated = false;
  let keptCount = full.length;
  if (ctx) {
    const style = getComputedStyle(el);
    ctx.font = style.font || `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ({ text, truncated, keptCount } = truncateMiddle(full, maxWidth, (candidate) => ctx.measureText(candidate).width));
  }
  el.textContent = text;
  el.dataset.midFitted = "1";
  if (el.scrollWidth > el.clientWidth) {
    const units = splitGraphemes(full);
    let k = truncated ? keptCount : units.length - 1;
    while (k > 0 && el.scrollWidth > el.clientWidth) {
      k -= 1;
      el.textContent = buildMiddleCandidate(units, k);
      truncated = true;
    }
  }
  el.dataset.midTruncated = truncated ? "1" : "0";
  if (!el.dataset.keepTitle) {
    if (truncated) el.title = full;
    else el.removeAttribute("title");
  }
  if (el.tagName === "A") {
    if (truncated) el.setAttribute("aria-label", full);
    else el.removeAttribute("aria-label");
  }
}

function updateMiddleTruncations() {
  if (!detail || shelfHidden()) return;
  detail.querySelectorAll("[data-mid-ellipsis]").forEach(fitMiddleEllipsis);
}

let midTruncateFrame = 0;
function scheduleMiddleTruncate() {
  if (midTruncateFrame) return;
  midTruncateFrame = requestAnimationFrame(() => {
    midTruncateFrame = 0;
    updateMiddleTruncations();
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function termFor(code, fallback) {
  const known = cachedConcept(code, state.lang);
  if (known?.display && known.display !== String(code)) return known.display;
  return fallback || tr("unnamedConcept");
}

function mapKey(item) {
  return `${item.sourceCode || ""}|${item.code}`;
}

function reviewOf(item) {
  return state.mapReviews.get(mapKey(item)) || "";
}

function relationOf(item) {
  return state.mapRelations.get(mapKey(item)) || item.relationship;
}

function codeOn(node, code) {
  if (!state.activeIds.has(node.id)) return false;
  const item = (node.suggestions || []).find((row) => String(row.code) === String(code));
  if (item && reviewOf(item) === "dismissed") return false;
  return !state.muted.get(node.id)?.has(String(code));
}

function dismissedItem(node, code) {
  const item = (node.suggestions || []).find((row) => String(row.code) === String(code));
  return Boolean(item && reviewOf(item) === "dismissed");
}

function bindingEntries(node) {
  const seen = new Set();
  const rows = [];
  for (const binding of [...(node.bindings || []), ...(node.valueBindings || []), ...(node.scopeBindings || [])]) {
    const code = String(binding.code || "");
    if (!code || seen.has(code)) continue;
    seen.add(code);
    rows.push(binding);
  }
  return rows;
}

function bindingOn(node, code) {
  return (state.extraCodes.get(node.id) || []).map(String).includes(String(code));
}

function bindingNodes() {
  if (!state.model?.tree) return [];
  const nodes = [];
  (function walk(node, ancestors) {
    if (bindingEntries(node).length) nodes.push({ node, ancestors });
    for (const child of node.children || []) walk(child, ancestors.concat(node.name));
  })(state.model.tree, []);
  return nodes;
}

function bindingForest() {
  function walk(node, ancestors) {
    const next = ancestors.concat(node.name);
    const children = (node.children || []).flatMap((child) => walk(child, next));
    if (!bindingEntries(node).length) return children;
    return [{ node, ancestors, children }];
  }
  return state.model ? walk(state.model.tree, []) : [];
}

function bindingsAreAllOn() {
  const nodes = bindingNodes();
  return nodes.length > 0 && nodes.every(({ node }) => {
    const codes = bindingEntries(node);
    return codes.every((binding) => bindingOn(node, binding.code));
  });
}

function selectAllBindings() {
  for (const { node } of bindingNodes()) {
    colorFor(node.id);
    state.extraCodes.set(node.id, bindingEntries(node).map((binding) => String(binding.code)));
  }
}

function paintedIds() {
  const ids = new Set(state.activeIds);
  for (const [id, codes] of state.extraCodes) {
    if (codes?.length) ids.add(id);
  }
  return ids;
}

function codesFor(node, { suggestions = true, bindings = true } = {}) {
  const codes = [];
  if (suggestions) {
    for (const item of node.suggestions || []) {
      if (codeOn(node, item.code)) codes.push(String(item.code));
    }
  }
  if (bindings) {
    for (const code of state.extraCodes.get(node.id) || []) codes.push(String(code));
  }
  return [...new Set(codes)];
}

function switchedBindingCodes(node, scope) {
  const source = scope
    ? (node.scopeBindings || [])
    : [...(node.bindings || []), ...(node.valueBindings || [])];
  const codes = [];
  for (const binding of source) {
    const code = String(binding.code || "");
    if (code && bindingOn(node, code)) codes.push(code);
  }
  return [...new Set(codes)];
}

function activeListings() {
  const byId = new Map();
  const add = (node, hatched, codes, scopeCodes = []) => {
    if (!codes.length && !scopeCodes.length) return;
    const current = byId.get(node.id) || { node, codes: [], scopeCodes: [], hatched: false };
    current.codes.push(...codes);
    current.scopeCodes.push(...scopeCodes);
    current.hatched = current.hatched || hatched;
    byId.set(node.id, current);
  };
  if (state.filter !== "bindings") {
    for (const node of state.model?.suggestions?.attached || []) {
      add(node, true, codesFor(node, { bindings: false }));
    }
  }
  if (state.filter !== "suggestions" && state.model) {
    for (const { node } of bindingNodes()) {
      add(node, false, switchedBindingCodes(node, false), switchedBindingCodes(node, true));
    }
  }
  const listings = [...byId.values()].map((item) => ({
    ...item,
    codes: [...new Set(item.codes)],
    scopeCodes: [...new Set(item.scopeCodes)],
  }));
  // An archetype root lists every code in its scope. Those copies are the
  // same binding as the element that carries the code, so they must not
  // turn the concept into an uncolored shared node.
  const claimed = new Set(listings.flatMap((item) => item.codes));
  for (const item of listings) {
    for (const code of item.scopeCodes) {
      if (!claimed.has(code)) item.codes.push(code);
    }
  }
  return listings.filter((item) => item.codes.length);
}

function categoryState(node) {
  // Dismissed rows are out of the map, so they must not keep the group
  // switch mixed. Otherwise it can never read as fully on, and a click
  // cannot turn the remaining rows off.
  const live = (node.suggestions || []).filter((item) => reviewOf(item) !== "dismissed");
  if (!live.length || !state.activeIds.has(node.id)) return "false";
  const muted = state.muted.get(node.id);
  const on = live.filter((item) => !muted?.has(String(item.code))).length;
  if (on === 0) return "false";
  if (on === live.length) return "true";
  return "mixed";
}

function masterState() {
  const states = (state.model?.suggestions?.attached || [])
    .filter((node) => (node.suggestions || []).some((item) => reviewOf(item) !== "dismissed"))
    .map(categoryState);
  if (!states.length || states.every((item) => item === "false")) return "false";
  if (states.every((item) => item === "true")) return "true";
  return "mixed";
}

function switchHtml(attrs, checked) {
  return `<button class="switch" type="button" role="switch" aria-checked="${checked}" ${attrs}></button>`;
}

function relSvg(kind) {
  const open = `<svg viewBox="0 0 16 16" aria-hidden="true">`;
  const stroke = `fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"`;
  if (kind === "equivalent") return `${open}<path d="M2 6h12M2 10h12" ${stroke}/></svg>`;
  if (kind === "broader") return `${open}<path d="M1.5 4.5h13M4.5 11.5h7" ${stroke}/></svg>`;
  if (kind === "narrower") return `${open}<path d="M4.5 4.5h7M1.5 11.5h13" ${stroke}/></svg>`;
  return `${open}<path d="M1.8 10c1.2-2.5 2.1-2.5 3.1 0s1.9 2.5 3.1 0 1.9-2.5 3.1 0 1.9 2.5 3.1 0" ${stroke}/></svg>`;
}

function relationLabel(type) {
  const suffix = String(type || "").replace("TARGET_", "").toLowerCase();
  if (suffix === "equivalent" || suffix === "broader" || suffix === "narrower" || suffix === "inexact") {
    return tr(`rel_${suffix}`);
  }
  return suffix || tr("rel_relationship");
}

function relationTitle(type) {
  const known = RELATIONSHIPS[type];
  if (!known) return type || tr("rel_relationship");
  const hint = tr(`relHint_${type}`);
  return hint ? `${known.title} — ${hint}` : known.title;
}

function relationPicker(item, term) {
  const relation = relationOf(item);
  const known = RELATIONSHIPS[relation] || { kind: "inexact" };
  const source = escapeHtml(item.sourceCode || "");
  const code = escapeHtml(item.code);
  const label = relationLabel(relation);
  const options = Object.keys(RELATIONSHIPS).map((type) => {
    const info = RELATIONSHIPS[type];
    const selected = type === relation;
    return `<li role="option" class="rel-option${selected ? " is-on" : ""}" data-rel="${type}" aria-selected="${selected ? "true" : "false"}" title="${escapeHtml(relationTitle(type))}">${relSvg(info.kind)}<span>${relationLabel(type)}</span></li>`;
  }).join("");
  const caret = `<svg class="rel-caret" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.2 4.4 6 8l3.8-3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return `<div class="rel-pick" data-source="${source}" data-code="${code}">
    <button type="button" class="rel-face" aria-haspopup="listbox" aria-expanded="false" title="${escapeHtml(relationTitle(relation))}" aria-label="${escapeHtml(tr("relAria", { term, label }))}">${relSvg(known.kind)}<span class="rel-name">${label}</span>${caret}</button>
    <ul class="rel-menu" role="listbox" hidden>${options}</ul>
  </div>`;
}

function guessRow(node, item) {
  const review = reviewOf(item);
  const on = codeOn(node, item.code);
  const term = termFor(item.code, item.display);
  const source = escapeHtml(item.sourceCode || "");
  const code = escapeHtml(item.code);
  return `<article class="guess${on ? "" : " is-off"}${review ? ` is-${review}` : ""}" data-node-id="${escapeHtml(node.id)}" data-code="${code}" data-source="${source}" data-color="${escapeHtml(inkOf(colorFor(node.id)))}">
    <span class="guess-anchor" aria-hidden="true"></span>
    ${switchHtml(`data-row="${code}" data-node="${escapeHtml(node.id)}" aria-label="${escapeHtml(tr("includeTerm", { term }))}"`, on ? "true" : "false")}
    ${termLink(item.code, term)}
    ${codeLink(item.code)}
    ${relationPicker(item, term)}
    <div class="review">
      <button type="button" data-review="accepted" data-source="${source}" data-code="${code}" aria-pressed="${review === "accepted" ? "true" : "false"}">${escapeHtml(tr("reviewOk"))}</button>
      <button type="button" data-review="dismissed" data-source="${source}" data-code="${code}" aria-pressed="${review === "dismissed" ? "true" : "false"}">${escapeHtml(tr("reviewDismiss"))}</button>
    </div>
  </article>`;
}

function nodeBlock(node) {
  const checked = categoryState(node);
  const rows = (node.suggestions || []).map((item) => guessRow(node, item)).join("");
  const grabbing = state.grabNodeId === node.id;
  return `<section class="side-block is-hatched" data-node-id="${escapeHtml(node.id)}" style="${escapeHtml(blockStyle(node))}">
    <header class="cat-head">
      ${switchHtml(`data-cat="node" data-node="${escapeHtml(node.id)}" aria-label="${escapeHtml(tr("showNode", { name: node.name }))}"`, checked)}
      <span class="cat-name" data-mid-ellipsis="1" data-full-text="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>
      <button type="button" class="text-button grab-button${grabbing ? " is-on" : ""}" data-grab="${escapeHtml(node.id)}" aria-pressed="${grabbing ? "true" : "false"}" title="${escapeHtml(tr("grabButtonTitle", { name: node.name }))}">${escapeHtml(grabbing ? tr("grabActive") : tr("grabIdle"))}</button>
    </header>
    ${rows}
  </section>`;
}

function bindNodeState(node) {
  const codes = bindingEntries(node);
  if (!codes.length) return "false";
  const on = codes.filter((binding) => bindingOn(node, binding.code)).length;
  if (on === 0) return "false";
  if (on === codes.length) return "true";
  return "mixed";
}

function bindingMasterState() {
  const nodes = bindingNodes();
  if (!nodes.length || nodes.every(({ node }) => bindNodeState(node) === "false")) return "false";
  if (nodes.every(({ node }) => bindNodeState(node) === "true")) return "true";
  return "mixed";
}

function bindRow(entry) {
  const node = entry.node;
  const checked = bindNodeState(node);
  const on = checked !== "false";
  const codes = bindingEntries(node).filter((binding) => bindingOn(node, binding.code)).map((binding) => String(binding.code));
  const where = entry.ancestors.concat(node.name).join(" / ");
  return `<article class="bind-row${on ? "" : " is-off"}" data-node-id="${escapeHtml(node.id)}" data-codes="${escapeHtml(codes.join(" "))}" data-color="${escapeHtml(inkOf(colorFor(node.id)))}" title="${escapeHtml(where)}" style="${escapeHtml(blockStyle(node))}">
    <span class="guess-anchor" aria-hidden="true"></span>
    ${switchHtml(`data-bind-cat="1" data-node="${escapeHtml(node.id)}" aria-label="${escapeHtml(tr("showNode", { name: node.name }))}"`, checked)}
    <span class="name" data-mid-ellipsis="1" data-full-text="${escapeHtml(node.name)}" data-keep-title="1">${escapeHtml(node.name)}</span>
  </article>`;
}

function bindBranch(entry) {
  const nested = entry.children.map((child) => bindBranch(child)).join("");
  return `<li class="bind-branch">${bindRow(entry)}${nested ? `<ul class="bind-tree">${nested}</ul>` : ""}</li>`;
}

function renderDetail() {
  if (!state.model) {
    detail.innerHTML = "";
    drawSuggestionLines();
    return;
  }
  const suggestions = state.model?.suggestions?.attached || [];
  const master = masterState();
  const blocks = suggestions.map(nodeBlock).join("");
  const bindingChecked = bindingMasterState();
  const bindingRows = bindingForest().map((entry) => bindBranch(entry)).join("");
  const showSuggestions = state.filter !== "bindings";
  const showBindings = state.filter !== "suggestions";
  const suggestionsHtml = `<div class="side-main">
        <header class="cat-head master">
          ${switchHtml(`data-cat="all" aria-label="${escapeHtml(tr("showAllSuggestions"))}"`, master)}
          <span class="cat-name">${escapeHtml(tr("mappingSuggestions"))}</span>
          <button type="button" class="text-button map-download" data-download-map>${escapeHtml(tr("downloadMap"))}</button>
        </header>
        <div class="side-indent">${blocks}</div>
      </div>`;
  const bindingsHtml = `<aside class="side-bind">
        <header class="cat-head">
          ${switchHtml(`data-cat="bindings" aria-label="${escapeHtml(tr("showAllBindings"))}"`, bindingChecked)}
          <span class="cat-name">${escapeHtml(tr("templateBindings"))}</span>
        </header>
        <ul class="bind-tree side-indent">${bindingRows}</ul>
      </aside>`;
  const layout = state.filter === "all" ? " is-stacked" : (showSuggestions === showBindings ? "" : " is-single");
  detail.innerHTML = `<p class="side-kicker">${escapeHtml(tr("filteredNodes"))}</p>
    <div class="side-split${layout}">
      ${showSuggestions ? suggestionsHtml : ""}
      ${showBindings ? bindingsHtml : ""}
    </div>`;
  updateMiddleTruncations();
  scheduleMiddleTruncate();
  drawSuggestionLines();
}

function renderTree() {
  if (state.treeHidden || !state.model?.tree) {
    d3.select(treeSvg).selectAll("*").remove();
    drawSuggestionLines();
    return;
  }
  renderTemplateTree(treeSvg, displayTree(), {
    selectedId: state.focusId,
    activeIds: paintedIds(),
    colorFor: (data) => {
      if (!nodePainted(data)) return null;
      const style = assignStyle(data.id);
      const stroke = inkOf(style.color);
      if (data.suggestions?.length) {
        return { color: style.color, fill: `url(#${categoryPatternId("treeSvg", style.index)})`, stroke };
      }
      return { color: style.color, fill: style.color, stroke };
    },
    direction: state.treeDirection,
    onSelect: onTreeSelect,
    onHover: (data, on) => hoverFromTree(data.id, on),
    onToggle: state.filter === "all" && !state.query
      ? (node) => {
          node.open = !node.open;
          renderTree();
        }
      : null,
  });
  drawSuggestionLines();
}

function nodePainted(data) {
  return state.activeIds.has(data.id) || Boolean(state.extraCodes.get(data.id)?.length);
}

function countLabel(count, singular, plural) {
  return chip(`<strong>${count}</strong> ${escapeHtml(count === 1 ? singular : plural)}`);
}

function renderStats() {
  if (!state.model) return;
  const { comparison, counts, suggestions } = state.model;
  const guesses = (suggestions?.attached || []).reduce((sum, node) => sum + (node.suggestions?.length || 0), 0);
  const bindings = (comparison?.rows || []).filter((row) => row.opt || row.arch).length;
  stats.replaceChildren(
    countLabel(cacheSize(), tr("statCachedSingular"), tr("statCachedPlural")),
    countLabel(counts.nodes, tr("statNodeSingular"), tr("statNodePlural")),
    countLabel(bindings, tr("statBindingSingular"), tr("statBindingPlural")),
    countLabel(guesses, tr("statSuggestionSingular"), tr("statSuggestionPlural")),
  );
}

function refreshAll() {
  renderTree();
  renderDetail();
  refreshGraph();
}

function setCategory(node, on) {
  state.dismissIdle.delete(node.id);
  if (on) {
    colorFor(node.id);
    state.activeIds.add(node.id);
    state.muted.delete(node.id);
  } else {
    state.activeIds.delete(node.id);
    state.muted.delete(node.id);
  }
}

function toggleCategory(node) {
  setCategory(node, categoryState(node) !== "true");
  state.focusId = node.id;
  refreshAll();
}

function toggleMaster() {
  const on = masterState() !== "true";
  for (const node of state.model.suggestions.attached) setCategory(node, on);
  refreshAll();
}

function nodesWithSuggestion(source, code) {
  return (state.model?.suggestions?.attached || []).filter((node) =>
    (node.suggestions || []).some((item) => (item.sourceCode || "") === source && String(item.code) === String(code)));
}

function turnOnly(node, code) {
  const key = String(code);
  // Dismissed siblings are already out. Muting them too makes a later
  // undo leave the other copy of the same path switched off.
  const others = (node.suggestions || [])
    .filter((item) => String(item.code) !== key && reviewOf(item) !== "dismissed")
    .map((item) => String(item.code));
  colorFor(node.id);
  state.activeIds.add(node.id);
  if (others.length) state.muted.set(node.id, new Set(others));
  else state.muted.delete(node.id);
}

function ensureOn(node, code) {
  const key = String(code);
  colorFor(node.id);
  state.activeIds.add(node.id);
  const muted = state.muted.get(node.id);
  if (!muted?.has(key)) return;
  muted.delete(key);
  if (muted.size === 0) state.muted.delete(node.id);
}

function muteCode(node, code) {
  const key = String(code);
  const codes = (node.suggestions || []).map((item) => String(item.code));
  const muted = new Set(state.muted.get(node.id) || []);
  muted.add(key);
  const anyOn = codes.some((item) => !muted.has(item) && !dismissedItem(node, item));
  if (!anyOn) {
    state.activeIds.delete(node.id);
    state.muted.delete(node.id);
    return;
  }
  state.activeIds.add(node.id);
  state.muted.set(node.id, muted);
}

// A dismissed row is out. Bringing it back switches that row on again and
// leaves every sibling the way the group currently has it. When the whole
// group is off, only the restored row comes on.
function restoreRow(node, code) {
  if (!state.activeIds.has(node.id)) turnOnly(node, code);
  else ensureOn(node, code);
}

function retireIfIdle(node) {
  if (!node || !state.activeIds.has(node.id)) return;
  const muted = state.muted.get(node.id);
  const anyOn = (node.suggestions || []).some((item) => reviewOf(item) !== "dismissed" && !muted?.has(String(item.code)));
  if (!anyOn) {
    state.activeIds.delete(node.id);
    state.dismissIdle.add(node.id);
  }
}

function toggleCode(node, code) {
  const key = String(code);
  const item = (node.suggestions || []).find((row) => String(row.code) === key);
  state.focusId = node.id;
  if (item && reviewOf(item) === "dismissed") {
    setMapReview(item.sourceCode || "", key, "dismissed", node.id, { reveal: true });
    return;
  }
  if (codeOn(node, key)) muteCode(node, key);
  else if (!state.activeIds.has(node.id)) turnOnly(node, key);
  else ensureOn(node, key);
  refreshAll();
}

function setBinding(node, code, on) {
  const extras = new Set((state.extraCodes.get(node.id) || []).map(String));
  if (on) extras.add(String(code));
  else extras.delete(String(code));
  if (extras.size) {
    colorFor(node.id);
    state.extraCodes.set(node.id, [...extras]);
  } else state.extraCodes.delete(node.id);
  state.focusId = node.id;
  refreshAll();
}

function toggleAllBindings(node) {
  const rows = bindingEntries(node);
  const allOn = rows.length > 0 && rows.every((binding) => bindingOn(node, binding.code));
  if (allOn) state.extraCodes.delete(node.id);
  else {
    colorFor(node.id);
    state.extraCodes.set(node.id, rows.map((binding) => String(binding.code)));
  }
  state.focusId = node.id;
  refreshAll();
}

function toggleBindingMaster() {
  if (bindingMasterState() === "true") {
    for (const { node } of bindingNodes()) state.extraCodes.delete(node.id);
  } else selectAllBindings();
  refreshAll();
}

function onTreeSelect(node) {
  state.focusId = node.id;
  if (node.suggestions?.length) {
    toggleCategory(node);
    return;
  }
  if (bindingEntries(node).length) {
    toggleAllBindings(node);
    return;
  }
  renderTree();
  renderDetail();
}

function pairHighlight(id, on) {
  treeSvg.querySelectorAll(".is-pair").forEach((element) => element.classList.remove("is-pair"));
  detail.querySelectorAll(".is-pair").forEach((element) => element.classList.remove("is-pair"));
  if (!on || !id) return;
  const treeNode = treeSvg.querySelector(`.tpl-node[data-id="${CSS.escape(id)}"]`);
  const sides = [...detail.querySelectorAll(`[data-node-id="${CSS.escape(id)}"]`)];
  treeNode?.classList.add("is-pair");
  for (const side of sides) side.classList.add("is-pair");
  const side = sides.find((element) => element.classList.contains("guess") || element.classList.contains("bind-row")) || sides[0];
  const treePort = document.querySelector("#treeViewport");
  if (treeNode && treePort) {
    const box = treeNode.getBoundingClientRect();
    const view = treePort.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom || box.left < view.left || box.right > view.right) {
      treeNode.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
  if (side && !shelfHidden()) {
    const box = side.getBoundingClientRect();
    const view = detail.getBoundingClientRect();
    if (box.top < view.top || box.bottom > view.bottom) side.scrollIntoView({ block: "nearest" });
  }
}

function listingRows(id) {
  if (!id) return [];
  return [...detail.querySelectorAll(`.guess[data-node-id="${CSS.escape(id)}"], .bind-row[data-node-id="${CSS.escape(id)}"]`)]
    .filter((row) => !row.classList.contains("is-off"));
}

function rowCodes(row) {
  return (row.dataset.codes || row.dataset.code || "").split(/\s+/).filter(Boolean);
}

function headingRows(head) {
  const section = head.closest(".side-block");
  if (section) return [...section.querySelectorAll(".guess:not(.is-off), .bind-row:not(.is-off)")];
  if (head.querySelector('[data-cat="bindings"]')) {
    return [...detail.querySelectorAll(".bind-row:not(.is-off)")];
  }
  if (head.querySelector('[data-cat="all"]')) {
    return [...detail.querySelectorAll(".side-main .guess:not(.is-off)")];
  }
  return [];
}

function headingHot(head) {
  const section = head.closest(".side-block");
  if (section?.dataset.nodeId) return { type: "node", nodeId: section.dataset.nodeId };
  if (head.querySelector('[data-cat="bindings"]')) return { type: "kind", kind: "bind" };
  if (head.querySelector('[data-cat="all"]')) return { type: "kind", kind: "guess" };
  return null;
}

let treeHoverId = null;

function hoverFromTree(id, on) {
  if (treeHoverId && treeHoverId !== (on ? id : null)) {
    for (const code of listingRows(treeHoverId).flatMap(rowCodes)) pinConcept(code, false);
  }
  if (!on) {
    pairHighlight(id, false);
    if (state.hot?.fromTree) {
      state.hot = null;
      paintDash();
    }
    treeHoverId = null;
    return;
  }
  treeHoverId = id;
  pairHighlight(id, true);
  const codes = [...new Set(listingRows(id).flatMap(rowCodes))];
  for (const code of codes) pinConcept(code, true);
  state.hot = codes.length ? { type: "node", nodeId: id, fromTree: true } : null;
  paintDash();
}

function ancestorsOf(code, parents) {
  const seen = new Set();
  const stack = [String(code)];
  while (stack.length) {
    const current = stack.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    for (const parent of parents.get(current) || []) stack.push(parent);
  }
  return seen;
}

function annotate(graph) {
  const parents = new Map();
  for (const link of graph.links || []) {
    const child = String(link.source?.id ?? link.source);
    const parent = String(link.target?.id ?? link.target);
    parents.set(child, [...(parents.get(child) || []), parent]);
  }
  const marks = new Map();
  const included = new Set();
  const suggestionOf = new Map();
  const lcpIds = leastCommonParents(graph.links || [], activeListings().flatMap((listing) => listing.codes));
  for (const listing of activeListings()) {
    const node = listing.node;
    const style = assignStyle(node.id);
    const mark = {
      nodeId: node.id,
      fill: listing.hatched ? `url(#${categoryPatternId("snomedSvg", style.index)})` : style.color,
      stroke: inkOf(style.color),
    };
    for (const code of listing.codes) {
      const suggestion = (node.suggestions || []).find((item) => String(item.code) === code);
      if (suggestion) {
        const relation = relationOf(suggestion);
        const list = suggestionOf.get(code) || [];
        list.push({
          color: style.color,
          fill: mark.fill,
          stroke: mark.stroke,
          templateName: node.name,
          relationship: relation || "",
          reason: relationTitle(relation),
        });
        suggestionOf.set(code, list);
      }
      const painted = marks.get(code) || [];
      if (!painted.some((item) => item.nodeId === node.id)) painted.push(mark);
      marks.set(code, painted);
      for (const id of ancestorsOf(code, parents)) included.add(id);
    }
  }
  for (const code of state.importedCodes) {
    for (const id of ancestorsOf(code, parents)) included.add(id);
  }
  const kept = [];
  for (const item of graph.nodes) {
    const id = String(item.id);
    if (!included.has(id)) continue;
    const paints = marks.get(id) || [];
    const share = new Set(paints.map((paint) => paint.nodeId)).size;
    const guesses = suggestionOf.get(id) || [];
    const shared = share >= 2;
    item.suggestion = guesses.length > 0;
    item.sources = guesses;
    item.commonality = share;
    item.cp = shared;
    item.lcp = lcpIds.has(id);
    item.name = item.display && item.display !== id ? item.display : "";
    item.fillOpacity = 1;
    item.pinned = state.importedCodes.has(id);
    item.sliceFills = paints.map((paint) => paint.fill);
    if (!paints.length) {
      item.fill = "#ffffff";
      item.stroke = "#9aa8b5";
    } else if (shared) {
      item.fill = paints[0].fill;
      item.stroke = "#1c2430";
    } else {
      item.fill = paints[0].fill;
      item.stroke = paints[0].stroke;
    }
    kept.push(item);
  }
  const keptIds = new Set(kept.map((item) => String(item.id)));
  graph.nodes = kept;
  graph.links = (graph.links || []).filter((link) => {
    const source = String(link.source?.id ?? link.source);
    const target = String(link.target?.id ?? link.target);
    return keptIds.has(source) && keptIds.has(target);
  });
  return graph;
}

function forceOptions() {
  return {
    onTick: () => {
      drawSuggestionLines();
      placePop();
    },
    onSelect: (item) => {
      if (item?.kind === "cluster") {
        state.expandedClusters.add(item.clusterId || item.id);
        hideGraphTip();
        renderSnomed();
        drawSuggestionLines();
        if (state.snomedLayout !== "force") requestAnimationFrame(() => zoomGraph(snomedSvg, "fit"));
        return;
      }
      if (state.grabNodeId) {
        const node = findNode(state.grabNodeId);
        state.grabNodeId = null;
        document.querySelector("#snomedPane")?.classList.remove("is-grabbing");
        if (node) addFromGraph(node, item);
        return;
      }
      openPop(item);
    },
    onLinger: (item) => openPop(item),
    pins: state.pins,
    released: state.released,
    labels: state.shownLabels,
    labelHidden: state.hiddenLabels,
    onPinMove: (item) => {
      const id = String(item.id);
      state.released.delete(id);
      state.pins.set(id, { x: item.x, y: item.y, auto: Boolean(item.autoPin) });
    },
  };
}

async function refreshGraph() {
  if (!state.model) return null;
  const token = ++state.snomedToken;
  const lang = state.lang;
  const unique = [...new Set([
    ...activeListings().flatMap((item) => item.codes),
    ...state.importedCodes,
  ])];
  if (!unique.length) {
    state.graph = null;
    renderSnomed();
    snomedEmpty.hidden = false;
    state.captionBase = tr("nothingSwitchedOn");
    snomedCaption.textContent = state.captionBase;
    drawSuggestionLines();
    return null;
  }
  snomedEmpty.hidden = true;
  try {
    const graph = await closureToRoot(unique, { lang });
    if (token !== state.snomedToken) return null;
    annotate(graph);
    for (const listing of activeListings()) {
      for (const code of listing.codes) {
        const id = String(code);
        if (!state.hiddenLabels.has(id)) state.shownLabels.add(id);
      }
    }
    for (const node of graph.nodes) {
      const id = String(node.id);
      if (!node.lcp && !state.importedCodes.has(id)) continue;
      if (!state.hiddenLabels.has(id)) state.shownLabels.add(id);
    }
    state.graph = graph;
    const shared = graph.nodes.filter((node) => node.cp).length;
    const misses = graph.nodes.filter((node) => node.error).length;
    const base = tr("captionConcepts", { count: graph.nodes.length });
    state.captionBase = misses
      ? `${base} · ${tr("captionFailed", { count: misses })}`
      : `${base}${shared ? ` · ${tr("captionShared", { count: shared })}` : ""}`;
    snomedCaption.textContent = state.captionBase;
    const reopen = state.popId;
    renderSnomed();
    if (reopen) {
      const el = snomedSvg.querySelector(`[data-id="${CSS.escape(reopen)}"]`);
      if (el) openPop(d3.select(el).datum());
    }
    drawSuggestionLines();
    if (state.snomedLayout !== "force") requestAnimationFrame(() => zoomGraph(snomedSvg, "fit"));
    renderStats();
  } catch (error) {
    if (token !== state.snomedToken) return null;
    state.captionBase = tr("terminologyNoAnswer");
    snomedCaption.textContent = state.captionBase;
    errorBox.hidden = false;
    errorBox.textContent = error instanceof Error ? error.message : String(error);
    return error instanceof Error ? error : new Error(String(error));
  }
  return null;
}

function conceptLabel(item) {
  return item?.name || item?.display || tr("unnamedConcept");
}

function renderDescriptions(rows) {
  if (!rows.length) return `<p class="pop-desc-status">${escapeHtml(tr("noDescriptions"))}</p>`;
  const langs = new Set(rows.map((row) => row.lang).filter(Boolean));
  const showLangTag = langs.size > 1;
  return `<ul class="pop-descriptions">${rows.map((row) => {
    const kindText = translateDescKind(state.lang, row.kind);
    const tag = showLangTag && row.lang ? ` (${row.lang})` : "";
    return `<li><span class="kind">${escapeHtml(kindText + tag)}</span>${escapeHtml(row.term)}</li>`;
  }).join("")}</ul>`;
}

async function showDescriptions(code) {
  const host = document.querySelector("#popDescriptions");
  if (!host) return;
  const id = String(code);
  const lang = state.lang;
  const known = cachedConcept(id, lang);
  if (Array.isArray(known?.descriptions)) {
    host.innerHTML = renderDescriptions(known.descriptions);
    return;
  }
  const token = ++state.descToken;
  host.innerHTML = `<p class="pop-desc-status">${escapeHtml(tr("loadingDescriptions"))}</p>`;
  try {
    const rows = await lookupDescriptions(id, { lang });
    if (token !== state.descToken || state.popId !== id || state.lang !== lang) return;
    host.innerHTML = renderDescriptions(rows);
    placePop();
  } catch (error) {
    if (token !== state.descToken || state.popId !== id || state.lang !== lang) return;
    host.innerHTML = `<p class="pop-desc-status">${escapeHtml(error instanceof Error ? error.message : tr("descriptionsLoadError"))}</p>`;
    placePop();
  }
}

function openPop(item) {
  if (!item) return;
  state.popId = String(item.id);
  const pop = document.querySelector("#conceptPop");
  document.querySelector("#popTitle").textContent = conceptLabel(item);
  document.querySelector("#popCode").innerHTML = codeLink(item.id);
  const facts = [];
  if (item.inactive) facts.push([tr("factStatus"), tr("factInactive")]);
  if (item.commonality > 1) facts.push([tr("factSharedBy"), tr("factTemplateNodes", { count: item.commonality })]);
  document.querySelector("#popFacts").innerHTML = facts.map(([name, value]) => `<dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd>`).join("");
  showDescriptions(item.id);
  const note = state.popNote;
  state.popNote = "";
  const status = document.querySelector("#popGrowStatus");
  if (status) status.textContent = note;
  const pick = document.querySelector("#popPick");
  if (pick) pick.hidden = true;
  pop.classList.remove("is-wide");
  for (const button of pop.querySelectorAll("#popChildren, #popSiblings, #popPickAdd")) button.disabled = false;
  document.querySelector("#popSources").innerHTML = (item.sources || []).map((source) => {
    const reason = source.relationship ? relationTitle(source.relationship) : source.reason;
    return `<p><strong>${escapeHtml(source.templateName)}</strong>${reason ? ` — ${escapeHtml(reason)}` : ""}</p>`;
  }).join("");
  document.querySelector("#popPin").setAttribute("aria-checked", item.userPinned ? "true" : "false");
  document.querySelector("#popLabel").setAttribute("aria-checked", item.showLabel ? "true" : "false");
  pop.hidden = false;
  placePop();
}

function placePop() {
  const pop = document.querySelector("#conceptPop");
  if (!pop || pop.hidden || !state.popId) return;
  const circle = snomedSvg.querySelector(`[data-id="${CSS.escape(state.popId)}"] .node-disk`);
  if (!circle) {
    pop.hidden = true;
    return;
  }
  const anchor = circle.getBoundingClientRect();
  const margin = 8;
  const width = pop.offsetWidth || 260;
  const height = pop.offsetHeight || 180;
  let left = anchor.right + margin;
  let top = anchor.top - 8;
  if (left + width > window.innerWidth - margin) left = anchor.left - width - margin;
  if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - height - margin);
  if (left < margin) left = margin;
  if (top < margin) top = margin;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function closePop() {
  state.growToken += 1;
  state.descToken += 1;
  const pop = document.querySelector("#conceptPop");
  if (pop) pop.hidden = true;
  state.popId = null;
}

function placeSearch() {
  const button = document.querySelector(`[data-filter="${state.filter}"]`);
  const pill = button?.closest(".filter-pill");
  if (pill && search && search.parentElement !== pill) pill.append(search);
  const name = button?.textContent?.trim() || tr("thisList");
  search?.setAttribute("aria-label", tr("searchInList", { name }));
}

function markFilter(name) {
  state.filter = name;
  document.querySelectorAll("[data-filter]").forEach((button) => {
    const on = button.dataset.filter === name;
    button.classList.toggle("is-on", on);
    button.closest(".filter-pill")?.classList.toggle("is-on", on);
  });
  placeSearch();
}

async function relativesOf(kind, id) {
  const lang = state.lang;
  if (kind === "children") return directChildren(id, { lang });
  const el = snomedSvg.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const item = el ? d3.select(el).datum() : null;
  const parents = [...new Set((item?.outgoing || []).map((edge) => String(edge.target?.id || "")).filter(Boolean))];
  const lists = await Promise.all(parents.map((parent) => directChildren(parent, { lang })));
  const seen = new Set();
  const rows = [];
  for (const list of lists) {
    for (const row of list) {
      if (row.code === id || seen.has(row.code)) continue;
      seen.add(row.code);
      rows.push(row);
    }
  }
  return rows;
}

function showPick(kind, rows) {
  const pop = document.querySelector("#conceptPop");
  const list = document.querySelector("#popPickList");
  pop?.classList.add("is-wide");
  if (list) {
    list.innerHTML = rows.map((row) => {
      return `<label><input type="checkbox" value="${escapeHtml(row.code)}" /><span>${escapeHtml(row.display)} <span class="pick-code">${escapeHtml(row.code)}</span></span></label>`;
    }).join("");
  }
  const note = document.querySelector("#popPickNote");
  if (note) note.textContent = tr(kind === "children" ? "pickNoteChildren" : "pickNoteSiblings", { count: rows.length });
  const pick = document.querySelector("#popPick");
  if (pick) pick.hidden = false;
  const status = document.querySelector("#popGrowStatus");
  if (status) status.textContent = "";
  placePop();
}

async function importConcepts(codes) {
  for (const code of codes) state.importedCodes.add(String(code));
  const count = codes.length;
  state.popNote = tr(count === 1 ? "addedConceptsSingular" : "addedConceptsPlural", { count });
  await refreshGraph();
}

async function offerRelatives(kind) {
  const id = state.popId;
  if (!id) return;
  const token = ++state.growToken;
  const status = document.querySelector("#popGrowStatus");
  const buttons = [...document.querySelectorAll("#popChildren, #popSiblings")];
  for (const button of buttons) button.disabled = true;
  const pick = document.querySelector("#popPick");
  if (pick) pick.hidden = true;
  document.querySelector("#conceptPop")?.classList.remove("is-wide");
  if (status) status.textContent = tr(kind === "children" ? "askingChildren" : "askingSiblings");
  try {
    const present = new Set((state.graph?.nodes || []).map((node) => String(node.id)));
    const rows = (await relativesOf(kind, id))
      .filter((row) => !present.has(row.code))
      .sort((a, b) => a.display.localeCompare(b.display) || a.code.localeCompare(b.code));
    if (token !== state.growToken || state.popId !== id) return;
    if (!rows.length) {
      if (status) status.textContent = tr(kind === "children" ? "noMoreChildren" : "noMoreSiblings");
      return;
    }
    if (rows.length <= 5) {
      await importConcepts(rows.map((row) => row.code));
      return;
    }
    showPick(kind, rows);
  } catch (error) {
    if (token !== state.growToken || state.popId !== id) return;
    if (status) status.textContent = error instanceof Error ? error.message : tr("terminologyNoAnswer");
  } finally {
    if (token === state.growToken) {
      for (const button of buttons) button.disabled = false;
    }
  }
}

function setUserPin(item, on) {
  const id = String(item.id);
  const el = snomedSvg.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (on) {
    state.released.delete(id);
    item.userPinned = true;
    item.autoPin = false;
    item.layoutFixed = false;
    item.fx = item.x;
    item.fy = item.y;
    state.pins.set(id, { x: item.x, y: item.y, auto: false });
    el?.classList.add("is-user-pinned");
  } else {
    state.pins.delete(id);
    state.released.add(id);
    item.userPinned = false;
    item.autoPin = false;
    item.layoutFixed = false;
    item.fx = null;
    item.fy = null;
    el?.classList.remove("is-user-pinned");
  }
  document.querySelector("#popPin")?.setAttribute("aria-checked", on ? "true" : "false");
  snomedSvg.__termvizSimulation?.alpha(0.5).restart();
}

function setGrab(nodeId) {
  const next = nodeId && state.grabNodeId === nodeId ? null : (nodeId || null);
  if (next === state.grabNodeId) return;
  state.grabNodeId = next;
  document.querySelector("#snomedPane")?.classList.toggle("is-grabbing", Boolean(next));
  renderDetail();
  drawSuggestionLines();
}

function addFromGraph(node, concept) {
  const code = String(concept.id);
  const sourceCode = node.suggestionSetId || node.suggestions?.[0]?.sourceCode || "";
  const sourceDisplay = node.suggestions?.[0]?.sourceDisplay || node.name || "";
  const display = termFor(code, concept.name || concept.display || "");
  const list = [...(node.suggestions || [])];
  const existing = list.find((item) => String(item.code) === code);
  const item = existing || {
    code,
    display,
    relationship: "TARGET_EQUIVALENT",
    reason: relationTitle("TARGET_EQUIVALENT"),
    sourceCode,
    sourceDisplay,
  };
  node.suggestions = [item, ...list.filter((row) => row !== item)];
  if (!node.suggestionSetId && sourceCode) node.suggestionSetId = sourceCode;
  const attached = state.model?.suggestions?.attached;
  if (attached && !attached.includes(node)) attached.push(node);
  if (state.mapReviews.get(`${sourceCode}|${code}`) === "dismissed") state.mapReviews.delete(`${sourceCode}|${code}`);
  if (!state.activeIds.has(node.id)) turnOnly(node, code);
  else ensureOn(node, code);
  state.focusId = node.id;
  refreshAll();
}

function setShowLabel(item, on) {
  const id = String(item.id);
  const el = snomedSvg.querySelector(`[data-id="${CSS.escape(id)}"]`);
  item.showLabel = on;
  item.labelOff = !on;
  if (on) {
    state.hiddenLabels.delete(id);
    state.shownLabels.add(id);
    el?.classList.add("is-labeled");
    el?.classList.remove("is-label-off");
  } else {
    state.shownLabels.delete(id);
    state.hiddenLabels.add(id);
    el?.classList.remove("is-labeled");
    el?.classList.add("is-label-off");
  }
  document.querySelector("#popLabel")?.setAttribute("aria-checked", on ? "true" : "false");
  if (state.snomedLayout === "sugiyama") renderSnomed({ preserve: true });
}

function lineIsHot(item) {
  if (!state.hot) return false;
  if (state.hot.type === "code") return item.code === state.hot.code;
  if (state.hot.type === "node") return item.nodeId === state.hot.nodeId;
  if (state.hot.type === "kind") return item.kind === state.hot.kind;
  return item.key === state.hot.key;
}

function syncCues(rows) {
  const cueUp = document.querySelector("#cueUp");
  const cueDown = document.querySelector("#cueDown");
  const port = detail.getBoundingClientRect();
  let above = detail.scrollTop > 2;
  let below = detail.scrollTop + detail.clientHeight < detail.scrollHeight - 2;
  for (const row of rows) {
    const box = row.getBoundingClientRect();
    if (box.bottom < port.top + 1) above = true;
    if (box.top > port.bottom - 1) below = true;
  }
  cueUp.hidden = !above;
  cueDown.hidden = !below;
}

function overlayPoint(clientX, clientY) {
  if (!linkOverlay) return { x: clientX, y: clientY };
  const point = linkOverlay.createSVGPoint();
  point.x = clientX;
  point.y = clientY;
  const inverse = linkOverlay.getScreenCTM()?.inverse();
  if (!inverse) return { x: clientX, y: clientY };
  const local = point.matrixTransform(inverse);
  return { x: local.x, y: local.y };
}

function conceptDisk(code) {
  const direct = snomedSvg.querySelector(`[data-id="${CSS.escape(code)}"] .node-disk`);
  if (direct) return direct;
  for (const cluster of snomedSvg.querySelectorAll(".is-cluster")) {
    const members = (cluster.getAttribute("data-members") || "").split(/\s+/);
    if (members.includes(String(code))) return cluster.querySelector(".node-disk");
  }
  return null;
}

function showGraphTip(event, text) {
  const tip = document.querySelector("#graphTip");
  if (!tip) return;
  tip.hidden = false;
  tip.textContent = text;
  tip.style.left = `${Math.max(8, Math.min(window.innerWidth - 320, event.clientX + 14))}px`;
  tip.style.top = `${Math.max(8, Math.min(window.innerHeight - 72, event.clientY + 14))}px`;
}

function hideGraphTip() {
  const tip = document.querySelector("#graphTip");
  if (tip) tip.hidden = true;
}

function collapseCluster(id) {
  state.expandedClusters.delete(id);
  hideGraphTip();
  renderSnomed();
  drawSuggestionLines();
  if (state.snomedLayout !== "force") requestAnimationFrame(() => zoomGraph(snomedSvg, "fit"));
}

function syncClusterChrome() {
  snomedSvg?.classList.toggle("is-clusters-plain", shelfHidden());
}

function circleCenter(circle) {
  const svg = circle.ownerSVGElement;
  const matrix = circle.getScreenCTM();
  if (!svg || !matrix) return null;
  const point = svg.createSVGPoint();
  const screen = point.matrixTransform(matrix);
  return overlayPoint(screen.x, screen.y);
}

function rowPoint(row) {
  const port = detail.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  if (box.bottom < port.top + 1) {
    const cue = document.querySelector("#cueUp").getBoundingClientRect();
    return overlayPoint(cue.left + cue.width / 2, cue.top + cue.height / 2);
  }
  if (box.top > port.bottom - 1) {
    const cue = document.querySelector("#cueDown").getBoundingClientRect();
    return overlayPoint(cue.left + cue.width / 2, cue.top + cue.height / 2);
  }
  const anchor = row.querySelector(".guess-anchor") || row;
  const from = anchor.getBoundingClientRect();
  return overlayPoint(from.left + from.width / 2, from.top + from.height / 2);
}

function shelfHidden() {
  return document.querySelector(".snomed-body")?.classList.contains("is-shelf-hidden");
}

function syncShelfToggleLabel() {
  const button = document.querySelector("#shelfToggle");
  button?.setAttribute("aria-label", shelfHidden() ? tr("showFilteredNodes") : tr("hideFilteredNodes"));
}

function fitTree() {
  if (state.treeHidden || !state.model) return;
  // A short list is not blown up to fill the panel.
  const maxScale = state.model?.kind === "list" ? 1.4 : 8;
  requestAnimationFrame(() => zoomGraph(treeSvg, "fit", maxScale));
}

let viewFrame = 0;
function scheduleLines() {
  if (viewFrame) return;
  viewFrame = requestAnimationFrame(() => {
    viewFrame = 0;
    drawSuggestionLines();
  });
}

function clipLinesToTopPane() {
  const pane = document.querySelector("#snomedPane");
  if (!pane || !linkOverlay) return;
  const box = pane.getBoundingClientRect();
  const top = Math.max(0, box.top);
  const right = Math.max(0, window.innerWidth - box.right);
  const bottom = Math.max(0, window.innerHeight - box.bottom);
  const left = Math.max(0, box.left);
  linkOverlay.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px)`;
}

function drawSuggestionLines() {
  if (!linkOverlay) return;
  clipLinesToTopPane();
  if (shelfHidden()) {
    d3.select(linkOverlay).selectAll("g.dash").remove();
    return;
  }
  const rows = [...detail.querySelectorAll(".guess:not(.is-off), .bind-row:not(.is-off)")];
  syncCues(rows);
  const overlay = d3.select(linkOverlay);
  const width = window.innerWidth;
  const height = window.innerHeight;
  overlay.attr("width", width).attr("height", height).attr("viewBox", `0 0 ${width} ${height}`);
  const lines = [];
  for (const row of rows) {
    const color = row.dataset.color || "#1c2430";
    const nodeId = row.dataset.nodeId || "";
    const codes = (row.dataset.codes || row.dataset.code || "").split(/\s+/).filter(Boolean);
    const from = rowPoint(row);
    for (const code of codes) {
      const circle = conceptDisk(code);
      const to = circle ? circleCenter(circle) : null;
      if (!to) continue;
      lines.push({
        key: `${nodeId}:${code}`,
        nodeId,
        code,
        kind: row.classList.contains("bind-row") ? "bind" : "guess",
        color,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
      });
    }
  }
  const group = overlay.selectAll("g.dash").data(lines, (item) => item.key).join("g").attr("class", "dash");
  group.selectAll("line.dash-link")
    .data((item) => [item])
    .join("line")
    .attr("class", "dash-link")
    .attr("pointer-events", "none")
    .attr("x1", (item) => item.x1)
    .attr("y1", (item) => item.y1)
    .attr("x2", (item) => item.x2)
    .attr("y2", (item) => item.y2)
    .attr("stroke", (item) => item.color)
    .attr("stroke-dasharray", "7 5")
    .attr("stroke-linecap", "round")
    .each(function land(item) {
      const length = this.getTotalLength?.() || Math.hypot(item.x2 - item.x1, item.y2 - item.y1);
      d3.select(this).attr("stroke-dashoffset", length - 6);
    });
  paintDash();
}

function paintDash() {
  d3.select(linkOverlay).selectAll("line.dash-link").each(function paint(item) {
    const on = lineIsHot(item);
    d3.select(this)
      .attr("stroke-opacity", on ? 0.9 : 0.16)
      .attr("stroke-width", on ? 2.4 : 1.25);
  });
}

function pinConcept(code, on) {
  const node = code ? snomedSvg.querySelector(`[data-id="${CSS.escape(code)}"]`) : null;
  node?.classList.toggle("is-pinned", on);
}

function renderSnomed({ preserve = false } = {}) {
  syncClusterChrome();
  const draw = state.snomedLayout === "tangled"
    ? renderSnomedTangled
    : state.snomedLayout === "sugiyama"
      ? renderSnomedDag
      : renderSnomedForce;
  const note = draw(snomedSvg, state.graph || { nodes: [], links: [] }, {
    ...forceOptions(),
    preserve,
    clustering: state.clustering,
    expanded: state.expandedClusters,
    onCollapseCluster: collapseCluster,
    onClusterHover: showGraphTip,
    onClusterHoverEnd: hideGraphTip,
    formatClusterTip: (count, list) => tr("clusterExpandTip", { count, list }),
    formatCollapseTip: (count) => tr("clusterCollapseTip", { count }),
    clusterExpandDefault: tr("clusterExpandDefault"),
    unnamedLabel: tr("unnamedConcept"),
    twoLayerNote: tr("twoLayerNote"),
    onFrame: () => {
      drawSuggestionLines();
      placePop();
    },
  });
  const base = state.captionBase || "";
  snomedCaption.textContent = typeof note === "string" && note ? (base ? `${base} · ${note}` : note) : base;
}

function relayout() {
  if (!state.model) return;
  renderTree();
  if (state.graph) renderSnomed();
  else drawSuggestionLines();
  placePop();
  scheduleMiddleTruncate();
  if (state.graph && state.snomedLayout !== "force") requestAnimationFrame(() => zoomGraph(snomedSvg, "fit"));
  else drawSuggestionLines();
}

function listModelTitle(sources) {
  if (!sources) return tr("listTitleFallback");
  return tr(sources === 1 ? "listTitleSingular" : "listTitlePlural", { count: sources });
}

function isHostedByAnotherApp() {
  if (state.viaPostMessage) return true;
  try {
    if (window.parent && window.parent !== window) return true;
  } catch {
    return true;
  }
  try {
    if (window.opener && window.opener !== window) return true;
  } catch {
    return true;
  }
  return false;
}

function isSingleNodeModel(model) {
  if (!model) return false;
  if (model.kind === "list") return (model.suggestions?.attached?.length ?? 0) <= 1;
  return (model.counts?.nodes ?? 0) <= 1;
}

function syncTreePaneVisibility() {
  const hide = isHostedByAnotherApp() && (state.awaitingHandoff || isSingleNodeModel(state.model));
  state.treeHidden = hide;
  const bench = document.querySelector("#bench");
  const splitter = document.querySelector("#splitter");
  const treePane = document.querySelector(".pane-tree");
  bench?.classList.toggle("is-tree-hidden", hide);
  if (splitter) splitter.hidden = hide;
  if (treePane) treePane.hidden = hide;
}

async function setLanguage(nextLang, { persist = true } = {}) {
  const lang = normalizeLang(nextLang);
  if (!lang || lang === state.lang) return;
  state.lang = lang;
  if (persist) persistLang(lang);
  applyDomI18n(lang);
  if (state.loading) {
    const loadingText = tr(state.loadingKey || "loading");
    if (snomedLoadingText) snomedLoadingText.textContent = loadingText;
    state.captionBase = loadingText;
    if (snomedCaption) snomedCaption.textContent = loadingText;
  }
  if (state.model?.kind === "list") {
    const sources = state.model.sourceCount ?? state.model.suggestions?.attached?.length ?? 0;
    const title = listModelTitle(sources);
    state.model.templateId = title;
    if (state.model.tree) state.model.tree.name = title;
  }
  const now = document.querySelector("#templateNow");
  if (now && state.model) {
    const label = templateLabel(state.model.templateId);
    now.textContent = label;
    now.title = state.model.templateId;
  }
  const tplFile = document.querySelector("#templateFile")?.files?.[0];
  const tplFileName = document.querySelector("#templateFileName");
  if (tplFileName && !tplFile) tplFileName.textContent = tr("chooseFile");
  const mapFile = document.querySelector("#mapFile")?.files?.[0];
  const mapFileName = document.querySelector("#mapFileName");
  if (mapFileName && !mapFile) mapFileName.textContent = tr("chooseFile");
  setTreeDirection(state.treeDirection);
  placeSearch();
  syncShelfToggleLabel();
  refreshHandoffMessage();
  if (!state.model) return;
  renderStats();
  renderTree();
  renderDetail();
  await refreshGraph();
  if (state.lang !== lang) return;
  renderStats();
  renderDetail();
  if (state.popId) {
    const el = snomedSvg.querySelector(`[data-id="${CSS.escape(state.popId)}"]`);
    const datum = el ? d3.select(el).datum() : null;
    if (datum) openPop(datum);
  }
}

function wireChrome() {
  document.querySelectorAll(".lang-tog[data-lang]").forEach((button) => {
    button.addEventListener("click", () => {
      void setLanguage(button.dataset.lang);
    });
  });
  filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
      markFilter(button.dataset.filter);
      if (state.model && state.filter === "all") openAll(state.model.tree);
      if (state.model && state.filter === "suggestions" && masterState() !== "true") {
        for (const node of state.model.suggestions.attached) setCategory(node, true);
        refreshAll();
        fitTree();
        return;
      }
      if (state.model && state.filter === "bindings" && !bindingsAreAllOn()) {
        selectAllBindings();
        refreshAll();
        fitTree();
        return;
      }
      renderTree();
      renderDetail();
      refreshGraph();
      fitTree();
    });
  });
  document.querySelector("#shelfToggle")?.addEventListener("click", () => {
    const body = document.querySelector(".snomed-body");
    const hidden = body?.classList.toggle("is-shelf-hidden");
    snomedSvg?.classList.toggle("is-clusters-plain", Boolean(hidden));
    const button = document.querySelector("#shelfToggle");
    button?.setAttribute("aria-expanded", hidden ? "false" : "true");
    syncShelfToggleLabel();
    if (hidden) {
      d3.select(linkOverlay).selectAll("g.dash").remove();
      return;
    }
    const started = performance.now();
    const follow = () => {
      if (shelfHidden()) return;
      scheduleMiddleTruncate();
      drawSuggestionLines();
      if (performance.now() - started < 340) requestAnimationFrame(follow);
    };
    follow();
  });
  document.querySelectorAll("[data-layout]").forEach((button) => {
    button.addEventListener("click", () => {
      state.snomedLayout = button.dataset.layout;
      const pane = document.querySelector("#snomedPane");
      pane?.classList.toggle("is-tangled", state.snomedLayout === "tangled");
      pane?.classList.toggle("is-sugiyama", state.snomedLayout === "sugiyama");
      document.querySelectorAll("[data-layout]").forEach((other) => other.classList.toggle("is-on", other === button));
      renderSnomed();
      drawSuggestionLines();
      requestAnimationFrame(() => zoomGraph(snomedSvg, "fit"));
    });
  });
  document.querySelector("#clusterToggle")?.addEventListener("click", () => {
    state.clustering = !state.clustering;
    const button = document.querySelector("#clusterToggle");
    button?.classList.toggle("is-on", state.clustering);
    button?.setAttribute("aria-pressed", state.clustering ? "true" : "false");
    hideGraphTip();
    renderSnomed();
    drawSuggestionLines();
    if (state.snomedLayout !== "force") requestAnimationFrame(() => zoomGraph(snomedSvg, "fit"));
  });
  for (const viewport of [document.querySelector("#snomedViewport"), document.querySelector("#treeViewport")]) {
    viewport?.querySelectorAll("[data-zoom]").forEach((button) => {
      button.addEventListener("click", () => {
        const svg = viewport.querySelector("svg");
        if (!svg) return;
        if (button.dataset.zoom === "burst") {
          burstGraph(svg);
          return;
        }
        zoomGraph(svg, button.dataset.zoom);
      });
    });
  }
  search.addEventListener("input", () => {
    state.query = search.value;
    renderTree();
    fitTree();
  });
  detail.addEventListener("click", (event) => {
    const option = event.target.closest(".rel-option");
    if (option && detail.contains(option)) {
      event.preventDefault();
      const pick = option.closest(".rel-pick");
      setMapRelation(pick.dataset.source, pick.dataset.code, option.dataset.rel);
      return;
    }
    const face = event.target.closest(".rel-face");
    if (face && detail.contains(face)) {
      event.preventDefault();
      const menu = face.parentElement.querySelector(".rel-menu");
      const willOpen = menu.hidden;
      closeRelMenus();
      if (willOpen) openRelMenu(face, menu);
      return;
    }
    closeRelMenus();
    const grab = event.target.closest("[data-grab]");
    if (grab && detail.contains(grab)) {
      event.preventDefault();
      setGrab(grab.dataset.grab);
      return;
    }
    const review = event.target.closest("[data-review]");
    if (review && detail.contains(review)) {
      event.preventDefault();
      const nodeId = review.closest("article.guess")?.dataset.nodeId;
      setMapReview(review.dataset.source, review.dataset.code, review.dataset.review, nodeId);
      return;
    }
    if (event.target.closest("[data-download-map]")) {
      event.preventDefault();
      downloadMap();
      return;
    }
    const button = event.target.closest(".switch");
    if (!button || !detail.contains(button)) return;
    event.preventDefault();
    const node = findNode(button.dataset.node);
    if (button.dataset.cat === "all") toggleMaster();
    else if (button.dataset.cat === "bindings") toggleBindingMaster();
    else if (button.dataset.cat === "node" && node) toggleCategory(node);
    else if (button.dataset.row && node) toggleCode(node, button.dataset.row);
    else if (button.dataset.bindCat && node) toggleAllBindings(node);
    else if (button.dataset.binding && node) setBinding(node, button.dataset.binding, button.getAttribute("aria-checked") !== "true");
  });
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest?.(".rel-pick")) closeRelMenus();
  });
  detail.addEventListener("mouseover", (event) => {
    const block = event.target.closest?.("[data-node-id]");
    if (block?.dataset.nodeId) pairHighlight(block.dataset.nodeId, true);
    const guess = event.target.closest?.(".guess, .bind-row");
    if (guess && detail.contains(guess)) {
      const codes = rowCodes(guess);
      for (const code of codes) pinConcept(code, true);
      state.hot = guess.classList.contains("bind-row")
        ? { type: "node", nodeId: guess.dataset.nodeId }
        : { type: "key", key: `${guess.dataset.nodeId || ""}:${guess.dataset.code}` };
      paintDash();
      return;
    }
    const head = event.target.closest?.(".cat-head");
    if (!head || !detail.contains(head)) return;
    for (const code of headingRows(head).flatMap(rowCodes)) pinConcept(code, true);
    state.hot = headingHot(head);
    paintDash();
  });
  detail.addEventListener("mouseout", (event) => {
    const block = event.target.closest?.("[data-node-id]");
    const nextBlock = event.relatedTarget?.closest?.("[data-node-id]");
    if (block && nextBlock !== block) pairHighlight(block.dataset.nodeId, false);
    const guess = event.target.closest?.(".guess, .bind-row");
    if (guess) {
      const next = event.relatedTarget?.closest?.(".guess, .bind-row");
      if (next === guess) return;
      for (const code of rowCodes(guess)) pinConcept(code, false);
      if (!event.relatedTarget?.closest?.(".cat-head")) {
        state.hot = null;
        paintDash();
      }
      return;
    }
    const head = event.target.closest?.(".cat-head");
    if (!head || !detail.contains(head)) return;
    if (event.relatedTarget?.closest?.(".cat-head") === head) return;
    const nextRow = event.relatedTarget?.closest?.(".guess, .bind-row");
    const keep = nextRow ? new Set(rowCodes(nextRow)) : new Set();
    for (const code of headingRows(head).flatMap(rowCodes)) {
      if (!keep.has(code)) pinConcept(code, false);
    }
    if (!nextRow) {
      state.hot = null;
      paintDash();
    }
  });
  snomedSvg.addEventListener("mouseover", (event) => {
    const node = event.target.closest?.(".force-node");
    if (!node || !snomedSvg.contains(node)) return;
    state.hot = { type: "code", code: node.dataset.id };
    paintDash();
  });
  snomedSvg.addEventListener("mouseout", (event) => {
    const node = event.target.closest?.(".force-node");
    if (!node) return;
    const next = event.relatedTarget?.closest?.(".force-node");
    if (next === node) return;
    if (state.hot?.type === "code" && state.hot.code === node.dataset.id) {
      state.hot = null;
      paintDash();
    }
  });
  detail.addEventListener("scroll", () => {
    closeRelMenus();
    drawSuggestionLines();
  }, { passive: true });
  document.querySelector("#cueUp").addEventListener("click", () => {
    detail.scrollBy({ top: -Math.max(48, detail.clientHeight * 0.75), behavior: "smooth" });
  });
  document.querySelector("#cueDown").addEventListener("click", () => {
    detail.scrollBy({ top: Math.max(48, detail.clientHeight * 0.75), behavior: "smooth" });
  });
  document.querySelector("#popClose").addEventListener("click", closePop);
  document.querySelector("#popPin").addEventListener("click", () => {
    const el = state.popId && snomedSvg.querySelector(`[data-id="${CSS.escape(state.popId)}"]`);
    const item = el ? d3.select(el).datum() : null;
    if (item) setUserPin(item, !item.userPinned);
  });
  document.querySelector("#popLabel").addEventListener("click", () => {
    const el = state.popId && snomedSvg.querySelector(`[data-id="${CSS.escape(state.popId)}"]`);
    const item = el ? d3.select(el).datum() : null;
    if (item) setShowLabel(item, !item.showLabel);
  });
  document.querySelector("#popChildren").addEventListener("click", () => offerRelatives("children"));
  document.querySelector("#popSiblings").addEventListener("click", () => offerRelatives("siblings"));
  document.querySelector("#popPickAll").addEventListener("click", () => {
    document.querySelectorAll("#popPickList input").forEach((input) => { input.checked = true; });
  });
  document.querySelector("#popPickNone").addEventListener("click", () => {
    document.querySelectorAll("#popPickList input").forEach((input) => { input.checked = false; });
  });
  document.querySelector("#popPickAdd").addEventListener("click", async () => {
    const chosen = [...document.querySelectorAll("#popPickList input:checked")].map((input) => input.value);
    const status = document.querySelector("#popGrowStatus");
    if (!chosen.length) {
      if (status) status.textContent = tr("chooseAtLeastOne");
      return;
    }
    const button = document.querySelector("#popPickAdd");
    if (button) button.disabled = true;
    if (status) status.textContent = tr("addingSelected");
    try {
      await importConcepts(chosen);
    } catch (error) {
      if (status) status.textContent = error instanceof Error ? error.message : tr("terminologyNoAnswer");
      if (button) button.disabled = false;
    }
  });
  document.querySelector("#snomedViewport").addEventListener("click", (event) => {
    if (event.target === snomedSvg || event.target.id === "snomedViewport") {
      closePop();
      if (state.grabNodeId) setGrab(null);
    }
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeRelMenus();
      closePop();
      if (state.grabNodeId) setGrab(null);
    }
  });
  const bench = document.querySelector("#bench");
  const topPane = document.querySelector("#snomedPane");
  const splitter = document.querySelector("#splitter");
  let dragging = false;
  function applySplit(percent) {
    const clamped = Math.min(82, Math.max(18, percent));
    topPane.style.flex = `0 0 ${clamped}%`;
    splitter.setAttribute("aria-valuenow", String(Math.round(clamped)));
  }
  function splitFromPointer(event) {
    const rect = bench.getBoundingClientRect();
    applySplit(((event.clientY - rect.top) / rect.height) * 100);
  }
  splitter.addEventListener("pointerdown", (event) => {
    dragging = true;
    splitter.classList.add("is-resizing");
    document.body.classList.add("is-pane-resizing");
    splitter.setPointerCapture(event.pointerId);
    splitFromPointer(event);
  });
  splitter.addEventListener("pointermove", (event) => {
    if (dragging) splitFromPointer(event);
  });
  function endSplit() {
    if (!dragging) return;
    dragging = false;
    splitter.classList.remove("is-resizing");
    document.body.classList.remove("is-pane-resizing");
    relayout();
  }
  splitter.addEventListener("pointerup", endSplit);
  splitter.addEventListener("pointercancel", endSplit);
  splitter.addEventListener("dblclick", () => {
    applySplit(60);
    relayout();
  });
  splitter.addEventListener("keydown", (event) => {
    const now = Number(splitter.getAttribute("aria-valuenow")) || 60;
    if (event.key === "ArrowUp") applySplit(now - 4);
    if (event.key === "ArrowDown") applySplit(now + 4);
    if (event.key === "ArrowUp" || event.key === "ArrowDown") relayout();
  });

  const SHELF_WIDTH_KEY = "termviz.mapper.shelfWidth.v1";
  const MIN_SHELF_WIDTH = 260;
  const MIN_GRAPH_WIDTH = 200;
  const snomedBody = document.querySelector(".snomed-body");
  const detailShelf = document.querySelector("#detailShelf");
  const shelfSplitter = document.querySelector("#shelfSplitter");
  if (shelfSplitter && snomedBody) {
    let shelfDragging = false;
    let shelfMoved = false;
    let dragStartX = 0;
    let dragStartWidth = 0;
    function shelfBounds() {
      const bodyRect = snomedBody.getBoundingClientRect();
      const splitterWidth = shelfSplitter.offsetWidth || 10;
      const max = Math.max(MIN_SHELF_WIDTH, Math.floor(bodyRect.width - MIN_GRAPH_WIDTH - splitterWidth));
      const min = Math.min(MIN_SHELF_WIDTH, max);
      return { min, max, bodyRect };
    }
    function syncShelfAria() {
      const { min, max } = shelfBounds();
      const width = Math.round(detailShelf?.getBoundingClientRect().width || 460);
      shelfSplitter.setAttribute("aria-valuemin", String(min));
      shelfSplitter.setAttribute("aria-valuemax", String(max));
      shelfSplitter.setAttribute("aria-valuenow", String(width));
    }
    function applyShelfWidth(px, { persist = false } = {}) {
      if (px == null) {
        snomedBody.style.removeProperty("--shelf-width");
        if (persist) {
          try {
            localStorage.removeItem(SHELF_WIDTH_KEY);
          } catch {
            /* private mode */
          }
        }
        requestAnimationFrame(syncShelfAria);
        return;
      }
      const { min, max } = shelfBounds();
      const clamped = Math.round(Math.min(max, Math.max(min, px)));
      snomedBody.style.setProperty("--shelf-width", `${clamped}px`);
      shelfSplitter.setAttribute("aria-valuemin", String(min));
      shelfSplitter.setAttribute("aria-valuemax", String(max));
      shelfSplitter.setAttribute("aria-valuenow", String(clamped));
      if (persist) {
        try {
          localStorage.setItem(SHELF_WIDTH_KEY, String(clamped));
        } catch {
          /* private mode */
        }
      }
    }
    try {
      const raw = localStorage.getItem(SHELF_WIDTH_KEY);
      const saved = raw == null ? NaN : Number(raw);
      if (Number.isFinite(saved) && saved >= MIN_SHELF_WIDTH && window.innerWidth > 760) {
        applyShelfWidth(saved);
      } else {
        requestAnimationFrame(syncShelfAria);
      }
    } catch {
      requestAnimationFrame(syncShelfAria);
    }
    window.addEventListener("resize", () => {
      if (window.innerWidth <= 760) return;
      const raw = snomedBody.style.getPropertyValue("--shelf-width");
      if (raw) {
        const current = parseFloat(raw);
        const { min, max } = shelfBounds();
        if (Number.isFinite(current) && (current > max || current < min)) {
          applyShelfWidth(current, { persist: false });
        }
      } else {
        syncShelfAria();
      }
    });
    shelfSplitter.addEventListener("pointerdown", (event) => {
      if (shelfHidden() || window.innerWidth <= 760) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      shelfDragging = true;
      shelfMoved = false;
      dragStartX = event.clientX;
      dragStartWidth = Math.round(detailShelf?.getBoundingClientRect().width || 460);
      snomedBody.classList.add("is-resizing");
      document.body.classList.add("is-shelf-resizing");
      shelfSplitter.setPointerCapture(event.pointerId);
    });
    shelfSplitter.addEventListener("pointermove", (event) => {
      if (!shelfDragging) return;
      const dx = dragStartX - event.clientX;
      if (!shelfMoved && Math.abs(dx) < 2) return;
      shelfMoved = true;
      applyShelfWidth(dragStartWidth + dx);
      scheduleMiddleTruncate();
      scheduleLines();
    });
    function endShelfSplit() {
      if (!shelfDragging) return;
      shelfDragging = false;
      snomedBody.classList.remove("is-resizing");
      document.body.classList.remove("is-shelf-resizing");
      if (!shelfMoved) return;
      shelfMoved = false;
      const current = Math.round(detailShelf?.getBoundingClientRect().width || dragStartWidth);
      applyShelfWidth(current, { persist: true });
      relayout();
      updateMiddleTruncations();
    }
    shelfSplitter.addEventListener("pointerup", endShelfSplit);
    shelfSplitter.addEventListener("pointercancel", endShelfSplit);
    shelfSplitter.addEventListener("dblclick", () => {
      if (shelfHidden()) return;
      shelfDragging = false;
      shelfMoved = false;
      snomedBody.classList.remove("is-resizing");
      document.body.classList.remove("is-shelf-resizing");
      applyShelfWidth(null, { persist: true });
      relayout();
      scheduleMiddleTruncate();
    });
    shelfSplitter.addEventListener("keydown", (event) => {
      if (shelfHidden() || window.innerWidth <= 760) return;
      const now = Math.round(detailShelf?.getBoundingClientRect().width || Number(shelfSplitter.getAttribute("aria-valuenow")) || 460);
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        applyShelfWidth(now + 24, { persist: true });
        relayout();
        updateMiddleTruncations();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        applyShelfWidth(now - 24, { persist: true });
        relayout();
        updateMiddleTruncations();
      } else if (event.key === "Home") {
        event.preventDefault();
        applyShelfWidth(null, { persist: true });
        relayout();
        scheduleMiddleTruncate();
      }
    });
  }
  if (typeof ResizeObserver !== "undefined" && detail) {
    new ResizeObserver(() => {
      scheduleMiddleTruncate();
      scheduleLines();
    }).observe(detail);
  }
  document.fonts?.ready?.then(() => scheduleMiddleTruncate());
}

wireChrome();
setTreeDirection(state.treeDirection);
for (const element of [document.querySelector("#snomedViewport"), document.querySelector("#treeViewport")]) {
  element?.addEventListener("scroll", drawSuggestionLines, { passive: true });
}
snomedSvg.addEventListener("termviz-view", scheduleLines);

function templateLabel(id) {
  const text = String(id || tr("templateHeading"));
  if (/^https?:/i.test(text)) {
    const file = decodeURIComponent(text.split("/").pop()?.split("?")[0] || text);
    return file.replace(/\.(opt|oet|xml|adl|adls|json)$/i, "") || file;
  }
  return text.replace(/^openEHR-EHR-[A-Z]+\./, "").replace(/\.v\d+.*$/, "").replaceAll("_", " ") || text;
}

function pruneSuggestions(model) {
  const attached = [];
  (function walk(node) {
    if (!node) return;
    if (node.suggestions?.length) {
      node.suggestions = node.suggestions.filter((item) => conceptIsPlaceable(item.code));
      if (!node.suggestions.length) {
        node.suggestions = null;
        node.suggestionSetId = null;
      }
    }
    if (node.suggestions?.length) attached.push(node);
    for (const child of node.children || []) walk(child);
  })(model.tree);
  if (model.suggestions) model.suggestions.attached = attached;
}

function showModel(model) {
  pruneSuggestions(model);
  const wasList = state.model?.kind === "list";
  state.model = model;
  if (model.kind !== "list") state.templateModel = model;
  syncTreePaneVisibility();
  // A list has no template, so its tree starts turned once, as after one press of Rotate tree.
  if (model.kind === "list" && !wasList) setTreeDirection(nextTreeDirection("bottom"));
  else if (model.kind !== "list" && wasList) setTreeDirection("bottom");
  state.activeIds = new Set();
  state.extraCodes = new Map();
  state.muted = new Map();
  state.colors = new Map();
  state.colorIndex = 0;
  state.query = "";
  state.focusId = null;
  state.popId = null;
  state.importedCodes = new Set();
  state.grabNodeId = null;
  document.querySelector("#snomedPane")?.classList.remove("is-grabbing");
  state.mapReviews = new Map();
  state.mapRelations = new Map();
  state.dismissIdle = new Set();
  if (search) search.value = "";
  const label = templateLabel(model.templateId);
  const now = document.querySelector("#templateNow");
  if (now) {
    now.textContent = label;
    now.title = model.templateId;
  }
  const hasSuggestions = (model.suggestions?.attached || []).length > 0;
  markFilter(hasSuggestions ? "suggestions" : "bindings");
  if (hasSuggestions) markOpen(model.tree);
  else openAll(model.tree);
  for (const node of model.suggestions?.attached || []) setCategory(node, true);
  selectAllBindings();
  state.focusId = model.suggestions?.attached?.[0]?.id || bindingNodes()[0]?.id || null;
  renderStats();
  renderTree();
  renderDetail();
  const pending = refreshGraph();
  fitTree();
  return pending;
}

function templateMessage(text, failed) {
  const status = document.querySelector("#templateStatus");
  if (!status) return;
  status.hidden = !text;
  status.textContent = text || "";
  status.classList.toggle("is-error", Boolean(failed));
}

function setTemplateBusy(on) {
  const dialog = document.querySelector("#templateDialog");
  if (!dialog) return;
  if (on) dialog.dataset.busy = "true";
  else delete dialog.dataset.busy;
  for (const control of dialog.querySelectorAll("input, button")) control.disabled = on;
}

async function loadFromDialog() {
  const dialog = document.querySelector("#templateDialog");
  const urlField = document.querySelector("#templateUrl");
  const fileField = document.querySelector("#templateFile");
  const url = urlField?.value.trim() || "";
  const file = fileField?.files?.[0];
  if (!file && !url) {
    templateMessage(tr("enterUrlOrFile"), true);
    return;
  }
  setTemplateBusy(true);
  templateMessage(file ? tr("readingFile", { name: file.name }) : tr("readingTemplate"), false);
  try {
    const model = file
      ? await loadTemplateFromText(await file.text(), { name: file.name })
      : await loadTemplateFromUrl(url);
    templateMessage(tr("lookingUpSnomed"), false);
    const graphError = await showModel(model);
    if (graphError) throw graphError;
    state.userTemplate = true;
    state.awaitingHandoff = false;
    setLoading(false);
    if (urlField) urlField.value = "";
    if (fileField) fileField.value = "";
    const fileName = document.querySelector("#templateFileName");
    if (fileName) fileName.textContent = tr("chooseFile");
    dialog?.close();
    templateMessage("", false);
  } catch (error) {
    templateMessage(error instanceof Error ? error.message : String(error), true);
  } finally {
    setTemplateBusy(false);
  }
}

const templateDialog = document.querySelector("#templateDialog");
document.querySelector("#loadTemplate")?.addEventListener("click", () => {
  templateMessage("", false);
  templateDialog?.showModal();
});
document.querySelector("#templateCancel")?.addEventListener("click", () => {
  if (templateDialog?.dataset.busy === "true") return;
  templateDialog?.close();
});
templateDialog?.addEventListener("cancel", (event) => {
  if (templateDialog.dataset.busy === "true") event.preventDefault();
});
document.querySelector("#templateGo")?.addEventListener("click", () => {
  loadFromDialog();
});
document.querySelector("#templateUrl")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    loadFromDialog();
  }
});
document.querySelector("#templateFile")?.addEventListener("change", () => {
  const file = document.querySelector("#templateFile")?.files?.[0];
  const fileName = document.querySelector("#templateFileName");
  if (fileName) fileName.textContent = file ? file.name : tr("chooseFile");
});

function setMapReview(source, code, review, nodeId, { reveal = false } = {}) {
  const key = `${source}|${code}`;
  const current = state.mapReviews.get(key) || "";
  const next = current === review ? "" : review;
  if (next) state.mapReviews.set(key, next);
  else state.mapReviews.delete(key);
  const clicked = nodeId ? findNode(nodeId) : null;
  const shares = nodesWithSuggestion(source, code);
  // OK, and clearing Dismiss, switch that row on in every group that is
  // still on and in every copy that the dismissal itself switched off.
  // A group switched off by its own header stays off. Clearing OK does not
  // touch activation. Siblings are not muted or revived as a side effect.
  if (next === "accepted" || (current === "dismissed" && next !== "dismissed")) {
    for (const node of shares) {
      const bringBack = state.activeIds.has(node.id)
        || state.dismissIdle.has(node.id)
        || (node.id === clicked?.id && (next === "accepted" || reveal));
      if (bringBack) restoreRow(node, code);
      state.dismissIdle.delete(node.id);
    }
  } else if (next === "dismissed") {
    for (const node of shares) retireIfIdle(node);
  }
  renderDetail();
  renderTree();
  refreshGraph();
}

function closeRelMenus() {
  detail.querySelectorAll(".rel-menu").forEach((menu) => {
    menu.hidden = true;
  });
  detail.querySelectorAll('.rel-face[aria-expanded="true"]').forEach((face) => {
    face.setAttribute("aria-expanded", "false");
  });
}

function openRelMenu(face, menu) {
  menu.hidden = false;
  face.setAttribute("aria-expanded", "true");
  const rect = face.getBoundingClientRect();
  const width = Math.max(rect.width, menu.offsetWidth);
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  const below = rect.bottom + 2;
  const height = menu.offsetHeight;
  menu.style.top = below + height > window.innerHeight - 8 && rect.top > height + 8
    ? `${rect.top - height - 2}px`
    : `${below}px`;
}

function setMapRelation(source, code, relationship) {
  if (!RELATIONSHIPS[relationship]) return;
  state.mapRelations.set(`${source}|${code}`, relationship);
  renderDetail();
  refreshGraph();
}

function downloadMap() {
  const seen = new Set();
  const rows = [];
  for (const node of state.model?.suggestions?.attached || []) {
    for (const item of node.suggestions || []) {
      if (reviewOf(item) === "dismissed") continue;
      const key = mapKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        sourceCode: item.sourceCode,
        sourceDisplay: item.sourceDisplay,
        code: item.code,
        display: item.display || termFor(item.code, ""),
        relationship: relationOf(item),
      });
    }
  }
  const blob = new Blob([serializeSnapMap(rows)], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "snap2snomed-reviewed.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function snapshotSuggestions(root) {
  const bag = [];
  (function walk(node) {
    if (!node) return;
    if (node.suggestions) bag.push([node, node.suggestions, node.suggestionSetId]);
    for (const child of node.children || []) walk(child);
  })(root);
  return bag;
}

function clearSuggestions(root) {
  (function walk(node) {
    if (!node) return;
    node.suggestions = null;
    node.suggestionSetId = null;
    for (const child of node.children || []) walk(child);
  })(root);
}

function restoreSuggestions(root, bag) {
  clearSuggestions(root);
  for (const [node, suggestions, id] of bag) {
    node.suggestions = suggestions;
    node.suggestionSetId = id;
  }
}

async function applyMapRows(rows) {
  if (!state.model?.tree) throw new Error(tr("loadTemplateBeforeMap"));
  const unseen = [...new Set(rows.map((row) => row.code).filter((code) => !hasConceptForLang(code, state.lang)))];
  if (unseen.length) await closureToRoot(unseen, { lang: state.lang });
  const skipped = rows.filter((row) => !conceptIsPlaceable(row.code));
  rows = rows.filter((row) => conceptIsPlaceable(row.code));
  if (!rows.length) throw new Error(tr(skipped.length ? "noPlaceableCodes" : "noSnapRows"));
  const previous = snapshotSuggestions(state.model.tree);
  clearSuggestions(state.model.tree);
  const result = attachSnapMap(state.model.tree, rows);
  if (!result.attached.length) {
    restoreSuggestions(state.model.tree, previous);
    throw Object.assign(new Error(tr("noSourcePathsInTemplate")), { code: "no-match" });
  }
  state.model.suggestions = result;
  syncTreePaneVisibility();
  state.mapReviews = new Map();
  state.mapRelations = new Map();
  state.dismissIdle = new Set();
  state.grabNodeId = null;
  document.querySelector("#snomedPane")?.classList.remove("is-grabbing");
  state.activeIds = new Set();
  state.colors = new Map();
  state.colorIndex = 0;
  state.muted = new Map();
  markFilter("suggestions");
  markOpen(state.model.tree);
  for (const node of result.attached) setCategory(node, true);
  state.focusId = result.attached[0]?.id || null;
  renderStats();
  renderTree();
  renderDetail();
  const failed = await refreshGraph();
  fitTree();
  if (failed) throw failed;
  return { ...result, skipped: skipped.length };
}

// Shows a map with no matching template as its own tree (see README: "A list without a template").
async function applyListRows(rows) {
  const unseen = [...new Set(rows.map((row) => row.code).filter((code) => !hasConceptForLang(code, state.lang)))];
  if (unseen.length) await closureToRoot(unseen, { lang: state.lang });
  const skipped = rows.filter((row) => !conceptIsPlaceable(row.code));
  rows = rows.filter((row) => conceptIsPlaceable(row.code));
  if (!rows.length) throw new Error(tr(skipped.length ? "noPlaceableCodes" : "noSnapRows"));
  const model = buildListModel(rows);
  const sources = new Set(rows.map((row) => row.sourceCode)).size;
  model.sourceCount = sources;
  model.templateId = listModelTitle(sources);
  if (model.tree) model.tree.name = model.templateId;
  const failed = await showModel(model);
  if (failed) throw failed;
  return { attached: model.suggestions.attached, missing: [], skipped: skipped.length, mode: "list" };
}

// One entry for every incoming map. A list is shown as its own tree when
//   - the caller asks for it (listOnly), or
//   - the map was handed over by a call (?map=, postMessage: handoff) and no template was supplied
//     (no working ?template=, nothing loaded with Load template), whatever its source codes are, or
//   - the map came from the Load mapping suggestions dialog, no template was supplied, and either no
//     source_code is an openEHR path or none of them is in the template shown (the default one).
// Otherwise the map is matched against the template as before. The dialog never switches to a list
// just because the default template was not chosen explicitly.
async function applyIncomingMap(rows, { listOnly = false, handoff = false } = {}) {
  const templateGiven = state.userTemplate;
  if (listOnly || (handoff && !templateGiven) || (!state.model?.tree && !templateGiven) || (!templateGiven && !rows.some((row) => isOpenEhrPath(row.sourceCode)))) {
    return applyListRows(rows);
  }
  if (state.model?.kind === "list" && state.templateModel) await showModel(state.templateModel);
  try {
    return { ...(await applyMapRows(rows)), mode: "template" };
  } catch (error) {
    if (error?.code === "no-match" && !templateGiven) return applyListRows(rows);
    throw error;
  }
}

function mapMessage(text, failed) {
  const status = document.querySelector("#mapStatus");
  if (!status) return;
  status.hidden = !text;
  status.textContent = text || "";
  status.classList.toggle("is-error", Boolean(failed));
}

function setMapBusy(on) {
  const dialog = document.querySelector("#mapDialog");
  if (!dialog) return;
  if (on) dialog.dataset.busy = "true";
  else delete dialog.dataset.busy;
  for (const control of dialog.querySelectorAll("input, button")) control.disabled = on;
}

async function loadMapFromDialog() {
  const dialog = document.querySelector("#mapDialog");
  const urlField = document.querySelector("#mapUrl");
  const fileField = document.querySelector("#mapFile");
  const url = urlField?.value.trim() || "";
  const file = fileField?.files?.[0];
  if (!file && !url) {
    mapMessage(tr("enterUrlOrFile"), true);
    return;
  }
  setMapBusy(true);
  mapMessage(file ? tr("readingFile", { name: file.name }) : tr("readingMap"), false);
  try {
    let text = "";
    if (file) text = await file.text();
    else {
      const response = await fetch(url);
      if (!response.ok) throw new Error(tr("mapUrlReturned", { status: response.status }));
      text = await response.text();
    }
    mapMessage(tr("matchingAndLookup"), false);
    const result = await applyIncomingMap(parseSnapMap(text));
    state.awaitingHandoff = false;
    setLoading(false);
    if (fileField) fileField.value = "";
    const fileName = document.querySelector("#mapFileName");
    if (fileName) fileName.textContent = tr("chooseFile");
    if (urlField) urlField.value = "";
    const notes = [];
    if (result.skipped) notes.push(tr("leftOutSkipped", { count: result.skipped }));
    if (result.missing.length) notes.push(tr("notInTemplate", { list: result.missing.join(", ") }));
    if (notes.length) {
      mapMessage(`${tr("loadedPaths", { count: result.attached.length })} ${notes.join(" ")}`, false);
      return;
    }
    dialog?.close();
    mapMessage("", false);
  } catch (error) {
    mapMessage(error instanceof Error ? error.message : String(error), true);
  } finally {
    setMapBusy(false);
  }
}

const mapDialog = document.querySelector("#mapDialog");
document.querySelector("#loadMap")?.addEventListener("click", () => {
  mapMessage("", false);
  mapDialog?.showModal();
});
document.querySelector("#mapCancel")?.addEventListener("click", () => {
  if (mapDialog?.dataset.busy === "true") return;
  mapDialog?.close();
});
mapDialog?.addEventListener("cancel", (event) => {
  if (mapDialog.dataset.busy === "true") event.preventDefault();
});
document.querySelector("#mapGo")?.addEventListener("click", () => {
  loadMapFromDialog();
});
document.querySelector("#mapUrl")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    loadMapFromDialog();
  }
});
document.querySelector("#mapFile")?.addEventListener("change", () => {
  const file = document.querySelector("#mapFile")?.files?.[0];
  const fileName = document.querySelector("#mapFileName");
  if (fileName) fileName.textContent = file ? file.name : tr("chooseFile");
});
const TREE_DIRECTIONS = ["bottom", "left", "top", "right"];

function rotateTreeLabel(direction) {
  const keys = { bottom: "dirBottom", left: "dirLeft", top: "dirTop", right: "dirRight" };
  const where = tr(keys[direction] || "dirBottom");
  return tr("rotateTreeAria", { where });
}

function nextTreeDirection(direction) {
  const at = TREE_DIRECTIONS.indexOf(direction);
  return TREE_DIRECTIONS[(at + 1) % TREE_DIRECTIONS.length];
}

function setTreeDirection(direction) {
  state.treeDirection = direction;
  document.querySelector("#treeSide")?.setAttribute("aria-label", rotateTreeLabel(direction));
}

document.querySelector("#treeSide")?.addEventListener("click", () => {
  setTreeDirection(nextTreeDirection(state.treeDirection));
  renderTree();
  fitTree();
});

// ---- Hand-over from another application: ?map=<url>, ?template=<url> and window.postMessage ----

const handoffBox = document.querySelector("#handoff");

function handoffMessage(text, failed) {
  if (!handoffBox) return;
  handoffBox.hidden = !text;
  handoffBox.textContent = text || "";
  handoffBox.classList.toggle("error", Boolean(failed));
  handoffBox.classList.toggle("note", !failed);
  handoffBox.setAttribute("role", failed ? "alert" : "status");
}

function setHandoff(render, failed) {
  state.lastHandoff = render ? { render, failed } : null;
  handoffMessage(render ? render() : "", failed);
}

function refreshHandoffMessage() {
  if (!state.lastHandoff) return;
  handoffMessage(state.lastHandoff.render(), state.lastHandoff.failed);
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

function httpUrl(value) {
  let url;
  try {
    url = new URL(String(value || "").trim(), window.location.href);
  } catch {
    throw new Error(tr("invalidUrl", { value }));
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(tr("onlyHttpUrls"));
  }
  return url.href;
}

async function fetchMapText(value) {
  const url = httpUrl(value);
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error(tr("fetchMapCors", { url }));
  }
  if (!response.ok) throw new Error(tr("mapUrlReturned", { status: response.status }));
  return response.text();
}

// Parses Snap2SNOMED text and applies it like the Load mapping suggestions dialog.
async function applyMapText(text, options = {}) {
  const rows = parseSnapMap(text);
  if (!rows.length) {
    throw new Error(tr("invalidSnapMap"));
  }
  return applyIncomingMap(rows, options);
}

function mapNotes(result) {
  const notes = [];
  if (result.skipped) notes.push(tr("leftOutSkipped", { count: result.skipped }));
  if (result.missing.length) notes.push(tr("notInTemplate", { list: result.missing.join(", ") }));
  if (result.mode === "list") notes.unshift(tr("shownAsListNote"));
  return notes;
}

function renderHandoffResult(result) {
  if (state.treeHidden && result.mode === "list" && !result.skipped && !result.missing.length) {
    return "";
  }
  const notes = mapNotes(result);
  return notes.length ? `${tr("loadedPaths", { count: result.attached.length })} ${notes.join(" ")}` : "";
}

let resolveModelReady;
let rejectModelReady;
const modelReady = new Promise((resolve, reject) => {
  resolveModelReady = resolve;
  rejectModelReady = reject;
});
modelReady.catch(() => {});
// Hand-overs run one at a time, in arrival order, after the template model is ready.
let handoffQueue = modelReady;

function enqueueHandoff(task) {
  const run = handoffQueue.then(task);
  handoffQueue = run.catch(() => {});
  return run;
}

function replyTarget(event) {
  return event.origin && event.origin !== "null" ? event.origin : "*";
}

function reply(event, payload) {
  const target = event.source;
  if (!target || typeof target.postMessage !== "function") return;
  try {
    target.postMessage(payload, replyTarget(event));
  } catch {
    // The sender went away.
  }
}

window.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object" || data.type !== "termviz:load-map") return;
  state.viaPostMessage = true;
  const id = data.id;
  const withId = (payload) => (id === undefined ? payload : { ...payload, id });
  if (typeof data.csv !== "string" && typeof data.url !== "string") {
    reply(event, withId({ type: "termviz:map-error", message: tr("postMessageMissingPayload") }));
    return;
  }
  enqueueHandoff(async () => {
    state.awaitingHandoff = false;
    if (!state.model) setLoading(true, "loading");
    try {
      const requestedLang = normalizeLang(data.lang);
      if (requestedLang && requestedLang !== state.lang) {
        await setLanguage(requestedLang, { persist: false });
      }
      setHandoff(() => tr("loadingMapHandoff"), false);
      const text = typeof data.csv === "string" ? data.csv : await fetchMapText(data.url);
      const result = await applyMapText(text, { listOnly: data.listOnly === true, handoff: true });
      const summary = renderHandoffResult(result);
      setHandoff(summary ? () => renderHandoffResult(result) : null, false);
      reply(event, withId({
        type: "termviz:map-loaded",
        attached: result.attached.length,
        skipped: result.skipped,
        missing: result.missing,
        mode: result.mode,
      }));
    } catch (error) {
      const msg = describeError(error);
      setHandoff(() => msg, true);
      reply(event, withId({ type: "termviz:map-error", message: msg }));
    } finally {
      setLoading(false);
      syncTreePaneVisibility();
    }
  }).catch(() => {});
});

// Tell a host window (opener or parent frame) that it can send termviz:load-map.
function announceReady() {
  const hosts = new Set();
  if (window.opener && window.opener !== window) hosts.add(window.opener);
  if (window.parent && window.parent !== window) hosts.add(window.parent);
  for (const host of hosts) {
    try {
      host.postMessage({ type: "termviz:ready" }, "*");
    } catch {
      // The host went away.
    }
  }
}

async function startFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const templateParam = params.get("template");
  const mapParam = params.get("map");
  let templateFailed = false;
  try {
    if (templateParam) {
      setLoading(true, "loading");
      try {
        const model = await loadTemplateFromUrl(httpUrl(templateParam));
        const graphError = await showModel(model);
        if (graphError) throw graphError;
        state.userTemplate = true;
        if (!mapParam) setLoading(false);
      } catch (error) {
        templateFailed = true;
        const msg = describeError(error);
        setHandoff(() => tr("templateParamFailed", { error: msg }), true);
        await showModel(await loadIpsModel());
        setLoading(false);
      }
    } else if (mapParam) {
      setLoading(true, "loading");
      syncTreePaneVisibility();
    } else if (isHostedByAnotherApp()) {
      state.awaitingHandoff = true;
      syncTreePaneVisibility();
      setLoading(true, "loading");
    } else {
      setLoading(true, "readingIps");
      try {
        await showModel(await loadIpsModel());
      } finally {
        setLoading(false);
      }
    }
  } catch (error) {
    setLoading(false);
    errorBox.hidden = false;
    errorBox.textContent = describeError(error);
    state.captionBase = tr("templateUnreadable");
    snomedCaption.textContent = state.captionBase;
    rejectModelReady(error);
    return;
  }
  resolveModelReady();
  if (!mapParam) return;
  if (templateFailed) return;
  await enqueueHandoff(async () => {
    try {
      setHandoff(() => tr("loadingMapFromParam"), false);
      const listOnly = params.get("list") === "1" || params.get("mode") === "list";
      const result = await applyMapText(await fetchMapText(mapParam), { listOnly, handoff: true });
      const summary = renderHandoffResult(result);
      setHandoff(summary ? () => renderHandoffResult(result) : null, false);
    } catch (error) {
      const msg = describeError(error);
      setHandoff(() => tr("mapParamFailed", { error: msg }), true);
    } finally {
      setLoading(false);
    }
  });
}

startFromUrl();
announceReady();

window.addEventListener("resize", () => relayout());
