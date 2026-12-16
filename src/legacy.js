import * as d3 from "d3";
import { leastCommonParents } from "./lcp.js";
import sampleGraph from "./sample-graph.json";
import sampleTemplate from "./sample-template.json";

const SNOMED_ROOT = "138875005";

const d3VersionEl = document.getElementById("d3version");
if (d3VersionEl) d3VersionEl.textContent = d3.version;

const svg = d3.select("#forceSvg");
const lcpButton = document.getElementById("lcp");
const allLabelsButton = document.getElementById("allLabels");
const resetButton = document.getElementById("resetView");

function wrapLabelLines(rawText, maxChars = 22, maxLines = 3) {
  const words = String(rawText || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let current = "";
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        const rest = words.slice(i).join(" ");
        lines.push(rest.length > maxChars + 4 ? `${rest.slice(0, maxChars + 1).trimEnd()}…` : rest);
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function normalizeGraphData(rawGraph) {
  const rawNodes = Array.isArray(rawGraph?.nodes) ? rawGraph.nodes : [];
  const rawLinks = Array.isArray(rawGraph?.links) ? rawGraph.links : [];

  const nodeById = new Map();
  const nodes = [];
  for (let i = 0; i < rawNodes.length; i += 1) {
    const raw = rawNodes[i];
    const id = String(raw?.id ?? raw?.conceptId ?? raw?.sctid ?? i);
    const term = String(raw?.term || raw?.label || raw?.name || raw?.preferredTerm || id);
    if (nodeById.has(id)) continue;
    const node = {
      id,
      term,
      lines: wrapLabelLines(term),
      parents: [],
      children: [],
      depth: 0,
      userFixed: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
    };
    nodeById.set(id, node);
    nodes.push(node);
  }

  function resolveRef(ref) {
    if (ref != null && typeof ref === "object") {
      const oid = String(ref.id ?? ref.conceptId ?? ref.sctid ?? "");
      if (nodeById.has(oid)) return oid;
    }
    const asId = String(ref);
    if (nodeById.has(asId)) return asId;
    if (typeof ref === "number" && rawNodes[ref]) {
      const idxId = String(rawNodes[ref].id ?? rawNodes[ref].conceptId ?? ref);
      if (nodeById.has(idxId)) return idxId;
    }
    return null;
  }

  const linkSeen = new Set();
  const links = [];
  for (const rawLink of rawLinks) {
    const sourceId = resolveRef(rawLink?.source);
    const targetId = resolveRef(rawLink?.target);
    if (!sourceId || !targetId || sourceId === targetId) continue;
    const key = `${sourceId}->${targetId}`;
    if (linkSeen.has(key)) continue;
    linkSeen.add(key);
    links.push({ source: sourceId, target: targetId });
    nodeById.get(sourceId).parents.push(targetId);
    nodeById.get(targetId).children.push(sourceId);
  }

  // Compute topological longest-path depth from SNOMED root (so parents stay strictly above children)
  const rootIds = nodeById.has(SNOMED_ROOT)
    ? [SNOMED_ROOT]
    : nodes.filter((n) => n.parents.length === 0).map((n) => n.id);

  for (const rootId of rootIds) {
    const rootNode = nodeById.get(rootId);
    if (rootNode) rootNode.depth = 0;
  }

  // Relax child depths iteratively (DAG-safe up to |V| passes)
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false;
    for (const edge of links) {
      const child = nodeById.get(edge.source);
      const parent = nodeById.get(edge.target);
      if (child && parent && child.depth < parent.depth + 1) {
        child.depth = parent.depth + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }

  const maxDepth = Math.max(1, ...nodes.map((n) => n.depth));
  return { nodes, links, nodeById, maxDepth };
}

function collectCommonParents(nodeById, focusIds) {
  if (focusIds.length < 2) return new Set();
  const counts = new Map();
  for (const focusId of focusIds) {
    if (!nodeById.has(focusId)) continue;
    const visited = new Set([focusId]);
    const queue = [focusId];
    while (queue.length) {
      const curr = queue.shift();
      const node = nodeById.get(curr);
      if (!node) continue;
      for (const parentId of node.parents) {
        if (!visited.has(parentId)) {
          visited.add(parentId);
          queue.push(parentId);
        }
      }
    }
    for (const id of visited) {
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  const common = new Set();
  for (const [id, count] of counts.entries()) {
    if (count === focusIds.length) common.add(id);
  }
  return common;
}

const graph = normalizeGraphData(sampleGraph);
const rootHierarchy = d3.hierarchy(sampleTemplate);
let templateIdx = 0;
rootHierarchy.each((d) => {
  d.tid = `t_${templateIdx++}`;
  const rawId = d.data?.sctid ?? d.data?.snomedId ?? d.data?.conceptId;
  d.ownSctid = rawId != null && graph.nodeById.has(String(rawId)) ? String(rawId) : null;
});
rootHierarchy.eachAfter((d) => {
  const seen = new Set();
  const list = [];
  if (d.ownSctid) {
    seen.add(d.ownSctid);
    list.push(d.ownSctid);
  }
  if (d.children) {
    for (const child of d.children) {
      for (const id of child.subtreeSctids) {
        if (!seen.has(id)) {
          seen.add(id);
          list.push(id);
        }
      }
    }
  }
  d.subtreeSctids = list;
});

const state = {
  highlightLcp: true,
  showAllLabels: false,
  activeTemplateNode: rootHierarchy,
  hoveredConceptId: null,
  hoveredTemplateTid: null,
  focusIds: [],
  cpIds: new Set(),
  lcpIds: new Set(),
  crosslinks: [],
  width: 1100,
  height: 700,
  snomedTop: 34,
  snomedBottom: 380,
};

// SVG layers
const defs = svg.append("defs");
defs
  .append("marker")
  .attr("id", "legacy-is-a")
  .attr("viewBox", "0 -6 12 12")
  .attr("refX", 17)
  .attr("refY", 0)
  .attr("markerWidth", 9)
  .attr("markerHeight", 9)
  .attr("orient", "auto")
  .append("path")
  .attr("d", "M0,-5 L11,0 L0,5 Z");

const world = svg.append("g").attr("class", "legacy-world");
const bandLayer = world.append("g").attr("class", "legacy-bands");
const treeLinkLayer = world.append("g").attr("class", "tree-links");
const crosslinkLayer = world.append("g").attr("class", "crosslinks");
const forceLinkLayer = world.append("g").attr("class", "force-links");
const treeNodeLayer = world.append("g").attr("class", "tree-nodes");
const forceNodeLayer = world.append("g").attr("class", "force-nodes");
const forceLabelLayer = world.append("g").attr("class", "force-labels");

const zoom = d3
  .zoom()
  .scaleExtent([0.45, 3.2])
  .filter((event) => !event.target.closest(".force-node, .tree-node"))
  .on("zoom", (event) => {
    world.attr("transform", event.transform);
  });

svg.call(zoom).on("dblclick.zoom", null);

const simLinks = graph.links.map((l) => ({ source: l.source, target: l.target }));

let simulation = null;
let bandSepEl = null;
let snomedTagEl = null;
let templateTagEl = null;

function computeStageMetrics() {
  const stageEl = svg.node()?.parentElement;
  const rect = stageEl?.getBoundingClientRect();
  const w = Math.max(520, Math.round(rect?.width || window.innerWidth || 1100));
  const h = Math.max(460, Math.round(rect?.height || window.innerHeight - 120 || 680));
  const sideMargin = Math.max(56, Math.round(w * 0.055));
  const treeBottomMargin = 28;
  const treeHeight = Math.max(84, Math.min(120, Math.round(h * 0.165)));
  const treeLeafY = h - treeBottomMargin - treeHeight;
  const labelClearance = Math.max(112, Math.min(138, Math.round(h * 0.195)));
  const snomedTop = 36;
  const snomedBottom = Math.max(snomedTop + 170, treeLeafY - labelClearance);
  const sepY = Math.round((snomedBottom + treeLeafY - 34) / 2);

  state.width = w;
  state.height = h;
  state.sideMargin = sideMargin;
  state.treeBottomMargin = treeBottomMargin;
  state.treeHeight = treeHeight;
  state.treeLeafY = treeLeafY;
  state.snomedTop = snomedTop;
  state.snomedBottom = snomedBottom;
  state.sepY = sepY;

  svg.attr("viewBox", `0 0 ${w} ${h}`);
}

function layoutDendrogram() {
  const { width: w, height: h, sideMargin, treeBottomMargin, treeHeight } = state;
  const cluster = d3.cluster().size([Math.max(200, w - sideMargin * 2), treeHeight]);
  cluster(rootHierarchy);
  rootHierarchy.each((d) => {
    d.px = sideMargin + d.x;
    d.py = h - treeBottomMargin - d.y;
  });
}

function computeConceptTargets() {
  const { width: w, snomedTop, snomedBottom } = state;
  const snomedSpan = Math.max(120, snomedBottom - snomedTop);

  // Bottom-up X targets anchored to template nodes bound to concepts
  const templateAnchors = new Map();
  rootHierarchy.each((t) => {
    if (!t.ownSctid) return;
    if (!templateAnchors.has(t.ownSctid)) templateAnchors.set(t.ownSctid, []);
    templateAnchors.get(t.ownSctid).push(t.px);
  });

  const xById = new Map();
  for (const [id, xs] of templateAnchors.entries()) {
    xById.set(id, xs.reduce((acc, val) => acc + val, 0) / xs.length);
  }

  // Propagate child X averages upward through parents so subtrees align above their bindings
  const orderedDesc = [...graph.nodes].sort((a, b) => b.depth - a.depth);
  for (const node of orderedDesc) {
    if (xById.has(node.id)) continue;
    const childXs = node.children.map((cid) => xById.get(cid)).filter((v) => v !== undefined);
    if (childXs.length) {
      xById.set(node.id, childXs.reduce((acc, val) => acc + val, 0) / childXs.length);
    }
  }

  // Spread roots/leaves cleanly horizontally while preserving left-to-right binding correspondence
  const xPad = Math.max(96, Math.min(130, Math.round(w * 0.11)));
  for (const node of graph.nodes) {
    const fracY = node.depth / graph.maxDepth;
    node.targetY = snomedTop + 14 + fracY * (snomedSpan - 28);
    if (node.id === SNOMED_ROOT) {
      node.targetX = w / 2;
    } else if (xById.has(node.id)) {
      const anchorX = xById.get(node.id);
      node.targetX = Math.max(xPad, Math.min(w - xPad, anchorX * 0.85 + (w / 2) * 0.15));
    } else {
      node.targetX = w / 2;
    }
  }

  // Enforce clean horizontal separation between sibling nodes sharing the same depth layer
  const byDepth = new Map();
  for (const node of graph.nodes) {
    if (!byDepth.has(node.depth)) byDepth.set(node.depth, []);
    byDepth.get(node.depth).push(node);
  }
  for (const layer of byDepth.values()) {
    if (layer.length < 2) continue;
    layer.sort((a, b) => a.targetX - b.targetX || a.id.localeCompare(b.id));
    const minGap = Math.min(205, Math.floor((w - 2 * xPad) / Math.max(1, layer.length - 1)));
    const meanX = layer.reduce((acc, n) => acc + n.targetX, 0) / layer.length;
    const totalSpan = minGap * (layer.length - 1);
    const startX = Math.max(xPad, Math.min(w - xPad - totalSpan, meanX - totalSpan / 2));
    for (let i = 0; i < layer.length; i += 1) {
      layer[i].targetX = Math.max(xPad, Math.min(w - xPad, startX + i * minGap));
    }
  }
}

function clampNodePosition(node) {
  const xPad = 88;
  const minY = state.snomedTop + 12;
  const maxY = state.snomedBottom - 10;
  node.x = Math.max(xPad, Math.min(state.width - xPad, node.x));
  node.y = Math.max(minY, Math.min(maxY, node.y));
}

function createViewportBoundForce() {
  return () => {
    for (const node of graph.nodes) {
      if (node.fx != null && node.fy != null) continue;
      clampNodePosition(node);
    }
  };
}

function updateActiveState() {
  const activeSet = new Set();
  const focusSeen = new Set();
  const focusIds = [];
  const crosslinks = [];

  if (state.activeTemplateNode) {
    state.activeTemplateNode.each((t) => {
      activeSet.add(t.tid);
      if (t.ownSctid) {
        const concept = graph.nodeById.get(t.ownSctid);
        if (concept) {
          crosslinks.push({ tNode: t, sNode: concept, key: `${t.tid}->${concept.id}` });
          if (!focusSeen.has(concept.id)) {
            focusSeen.add(concept.id);
            focusIds.push(concept.id);
          }
        }
      }
    });
  }

  state.focusIds = focusIds;
  state.focusSet = focusSeen;
  state.crosslinks = crosslinks;

  if (state.highlightLcp && focusIds.length >= 2) {
    state.cpIds = collectCommonParents(graph.nodeById, focusIds);
    state.lcpIds = leastCommonParents(graph.links, focusIds);
  } else {
    state.cpIds = new Set();
    state.lcpIds = new Set();
  }

  treeNodeSel.classed("is-active", (d) => activeSet.has(d.tid));
  renderCrosslinks();
  applyConceptClasses();
}

// Render band markers once
bandSepEl = bandLayer.append("line").attr("class", "legacy-band-sep");
snomedTagEl = bandLayer.append("text").attr("class", "legacy-band-tag").text("SNOMED CT hierarchy (is_a →)");
templateTagEl = bandLayer.append("text").attr("class", "legacy-band-tag").text("Clinical template tree");

function updateBandMarkers() {
  const { width: w, sideMargin, snomedTop, sepY, height: h, treeBottomMargin } = state;
  bandSepEl.attr("x1", sideMargin - 16).attr("x2", w - sideMargin + 16).attr("y1", sepY).attr("y2", sepY);
  snomedTagEl.attr("x", sideMargin - 12).attr("y", snomedTop - 12);
  templateTagEl.attr("x", sideMargin - 12).attr("y", h - treeBottomMargin + 2);
}

// Dendrogram selections
const tNodes = rootHierarchy.descendants();
const tLinks = rootHierarchy.links();

const treeLinkSel = treeLinkLayer
  .selectAll("path.tree-link")
  .data(tLinks)
  .join("path")
  .attr("class", "tree-link");

const treeNodeSel = treeNodeLayer
  .selectAll("g.tree-node")
  .data(tNodes, (d) => d.tid)
  .join((enter) => {
    const g = enter.append("g").attr("class", (d) => `tree-node${d.ownSctid ? " has-binding" : ""}`);
    g.append("circle").attr("class", "node-hit").attr("r", 13);
    g.append("circle").attr("class", "tree-dot").attr("r", (d) => (d.ownSctid ? 5 : 4));

    const leafLabels = g.filter((d) => !d.children?.length);
    leafLabels
      .append("text")
      .attr("class", "tree-leaf-label")
      .attr("transform", "rotate(-90)")
      .attr("x", 9)
      .attr("dy", "0.32em")
      .attr("text-anchor", "start")
      .text((d) => d.data.name);

    const branchLabels = g.filter((d) => Boolean(d.children?.length));
    branchLabels
      .append("text")
      .attr("class", "tree-branch-label shadow")
      .attr("dy", 15)
      .text((d) => d.data.name);
    branchLabels
      .append("text")
      .attr("class", "tree-branch-label ink")
      .attr("dy", 15)
      .text((d) => d.data.name);

    g.append("title").text((d) =>
      d.ownSctid
        ? `${d.data.name} → SNOMED CT ${d.ownSctid} (${graph.nodeById.get(d.ownSctid)?.term || ""})`
        : d.data.name
    );
    return g;
  })
  .on("click", (event, d) => {
    event.stopPropagation();
    state.activeTemplateNode = state.activeTemplateNode === d ? null : d;
    updateActiveState();
  })
  .on("mouseenter", (_event, d) => {
    state.hoveredTemplateTid = d.tid;
    applyHoverHighlight();
  })
  .on("mouseleave", () => {
    state.hoveredTemplateTid = null;
    applyHoverHighlight();
  });

function renderDendrogramPositions() {
  treeLinkSel.attr("d", (d) => {
    const sx = d.source.px;
    const sy = d.source.py;
    const tx = d.target.px;
    const ty = d.target.py;
    const my = (sy + ty) / 2;
    return `M${sx},${sy} C${sx},${my} ${tx},${my} ${tx},${ty}`;
  });
  treeNodeSel.attr("transform", (d) => `translate(${d.px},${d.py})`);
}

// Force graph selections
const forceLinkSel = forceLinkLayer
  .selectAll("line.force-link")
  .data(simLinks)
  .join("line")
  .attr("class", "force-link")
  .attr("marker-end", "url(#legacy-is-a)");

let dragged = false;

const forceNodeSel = forceNodeLayer
  .selectAll("g.force-node")
  .data(graph.nodes, (d) => d.id)
  .join((enter) => {
    const g = enter.append("g").attr("class", "force-node");
    g.append("circle").attr("class", "node-hit").attr("r", 17);
    g.append("circle").attr("class", "node-ring").attr("r", (d) => (d.id === SNOMED_ROOT ? 8.5 : 7));
    g.append("title").text((d) => `${d.term} (${d.id})`);
    return g;
  })
  .on("mouseenter", (_event, d) => {
    state.hoveredConceptId = d.id;
    applyHoverHighlight();
  })
  .on("mouseleave", () => {
    state.hoveredConceptId = null;
    applyHoverHighlight();
  })
  .on("click", (event, d) => {
    event.stopPropagation();
    if (dragged) return;
    d.userFixed = !d.userFixed;
    if (d.userFixed) {
      d.fx = d.x;
      d.fy = d.y;
    } else {
      d.fx = null;
      d.fy = null;
      simulation?.alphaTarget(0.08).restart();
      window.setTimeout(() => simulation?.alphaTarget(0), 220);
    }
    applyConceptClasses();
  })
  .call(
    d3
      .drag()
      .on("start", (event, d) => {
        dragged = false;
        if (!event.active) simulation?.alphaTarget(0.22).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on("drag", (event, d) => {
        dragged = true;
        d.fx = Math.max(40, Math.min(state.width - 40, event.x));
        d.fy = Math.max(state.snomedTop + 8, Math.min(state.sepY - 14, event.y));
      })
      .on("end", (event, d) => {
        if (!event.active) simulation?.alphaTarget(0);
        if (dragged) {
          d.userFixed = true;
        } else if (!d.userFixed) {
          d.fx = null;
          d.fy = null;
        }
        applyConceptClasses();
      })
  );

function buildLabelTexts(textSel) {
  textSel.each(function (d) {
    const t = d3.select(this);
    const total = d.lines.length;
    const baseDy = -(total - 1) * 1.05 - 0.85;
    t.selectAll("tspan")
      .data(d.lines)
      .join("tspan")
      .attr("x", 0)
      .attr("dy", (_line, idx) => (idx === 0 ? `${baseDy.toFixed(2)}em` : "1.1em"))
      .text((line) => line);
  });
}

const forceLabelSel = forceLabelLayer
  .selectAll("g.force-label-group")
  .data(graph.nodes, (d) => d.id)
  .join((enter) => {
    const g = enter.append("g").attr("class", "force-label-group");
    g.append("text").attr("class", "force-label shadow").call(buildLabelTexts);
    g.append("text").attr("class", "force-label ink").call(buildLabelTexts);
    return g;
  });

function renderCrosslinks() {
  const crossSel = crosslinkLayer
    .selectAll("path.crosslink")
    .data(state.crosslinks, (d) => d.key)
    .join("path")
    .attr("class", "crosslink");

  crossSel
    .attr("d", (d) => {
      const sx = d.tNode.px;
      const sy = d.tNode.py - 5;
      const tx = d.sNode.x;
      const ty = d.sNode.y + 8;
      const span = Math.max(40, Math.abs(sy - ty) * 0.45);
      return `M${sx},${sy} C${sx},${sy - span} ${tx},${ty + span} ${tx},${ty}`;
    })
    .classed(
      "is-active",
      (d) =>
        (state.hoveredConceptId && d.sNode.id === state.hoveredConceptId) ||
        (state.hoveredTemplateTid && d.tNode.tid === state.hoveredTemplateTid)
    );
}

function applyConceptClasses() {
  const activeHover = state.hoveredConceptId;
  const incomingNodes = new Set();
  const outgoingNodes = new Set();

  if (activeHover) {
    for (const edge of simLinks) {
      const sId = edge.source.id;
      const tId = edge.target.id;
      if (tId === activeHover) incomingNodes.add(sId);
      if (sId === activeHover) outgoingNodes.add(tId);
    }
  }

  forceNodeSel
    .classed("is-focus", (d) => state.focusSet?.has(d.id))
    .classed("is-cp", (d) => state.cpIds.has(d.id))
    .classed("is-lcp", (d) => state.lcpIds.has(d.id))
    .classed("is-fixed", (d) => d.userFixed)
    .classed("is-active", (d) => d.id === activeHover)
    .classed("is-incoming", (d) => incomingNodes.has(d.id))
    .classed("is-outgoing", (d) => outgoingNodes.has(d.id));

  forceLinkSel
    .classed("is-incoming", (edge) => activeHover && edge.target.id === activeHover)
    .classed("is-outgoing", (edge) => activeHover && edge.source.id === activeHover);

  forceLabelSel
    .classed("is-focus", (d) => state.focusSet?.has(d.id))
    .classed("is-cp", (d) => state.cpIds.has(d.id))
    .classed("is-lcp", (d) => state.lcpIds.has(d.id))
    .classed("is-active", (d) => d.id === activeHover)
    .classed("is-incoming", (d) => incomingNodes.has(d.id))
    .classed("is-outgoing", (d) => outgoingNodes.has(d.id))
    .classed(
      "is-visible",
      (d) =>
        d.id === SNOMED_ROOT ||
        state.focusSet?.has(d.id) ||
        state.cpIds.has(d.id) ||
        state.lcpIds.has(d.id) ||
        d.userFixed ||
        d.id === activeHover ||
        incomingNodes.has(d.id) ||
        outgoingNodes.has(d.id)
    );

  // Raise LCP and active hovered labels cleanly above peer labels
  forceLabelSel.sort((a, b) => {
    const score = (d) =>
      (d.id === activeHover ? 100 : 0) +
      (state.lcpIds.has(d.id) ? 50 : 0) +
      (state.focusSet?.has(d.id) ? 20 : 0) +
      (state.cpIds.has(d.id) ? 10 : 0);
    return score(a) - score(b);
  });
}

function applyHoverHighlight() {
  applyConceptClasses();
  renderCrosslinks();
}

function renderForcePositions() {
  forceLinkSel
    .attr("x1", (d) => d.source.x)
    .attr("y1", (d) => d.source.y)
    .attr("x2", (d) => d.target.x)
    .attr("y2", (d) => d.target.y);
  forceNodeSel.attr("transform", (d) => `translate(${d.x},${d.y})`);
  forceLabelSel.attr("transform", (d) => `translate(${d.x},${d.y})`);
  renderCrosslinks();
}

function initSimulation(resetNodeCoords = true) {
  computeStageMetrics();
  updateBandMarkers();
  layoutDendrogram();
  computeConceptTargets();
  renderDendrogramPositions();

  if (resetNodeCoords) {
    for (const node of graph.nodes) {
      node.userFixed = false;
      node.fx = null;
      node.fy = null;
      node.vx = 0;
      node.vy = 0;
      node.x = node.targetX;
      node.y = node.targetY;
    }
  }

  simulation?.stop();
  simulation = d3
    .forceSimulation(graph.nodes)
    .force(
      "link",
      d3
        .forceLink(simLinks)
        .id((d) => d.id)
        .distance(58)
        .strength(0.85)
    )
    .force("charge", d3.forceManyBody().strength(-330))
    .force("collide", d3.forceCollide(42).iterations(3))
    .force("y", d3.forceY((d) => d.targetY).strength((d) => (d.id === SNOMED_ROOT ? 0.92 : 0.72)))
    .force("x", d3.forceX((d) => d.targetX).strength((d) => (d.id === SNOMED_ROOT ? 0.75 : 0.55)))
    .force("bounds", createViewportBoundForce())
    .alphaDecay(0.03)
    .stop();

  simulation.tick(190);
  for (const node of graph.nodes) clampNodePosition(node);
  simulation.on("tick", renderForcePositions);

  renderForcePositions();
  updateActiveState();
}

lcpButton?.addEventListener("click", () => {
  state.highlightLcp = !state.highlightLcp;
  lcpButton.classList.toggle("is-on", state.highlightLcp);
  lcpButton.setAttribute("aria-pressed", String(state.highlightLcp));
  updateActiveState();
});

allLabelsButton?.addEventListener("click", () => {
  state.showAllLabels = !state.showAllLabels;
  allLabelsButton.classList.toggle("is-on", state.showAllLabels);
  allLabelsButton.setAttribute("aria-pressed", String(state.showAllLabels));
  svg.classed("show-all-labels", state.showAllLabels);
});

resetButton?.addEventListener("click", () => {
  state.activeTemplateNode = rootHierarchy;
  state.highlightLcp = true;
  lcpButton?.classList.add("is-on");
  lcpButton?.setAttribute("aria-pressed", "true");
  svg.transition().duration(250).call(zoom.transform, d3.zoomIdentity);
  initSimulation(true);
});

svg.on("click", () => {
  if (state.hoveredConceptId) {
    state.hoveredConceptId = null;
    applyHoverHighlight();
  }
});

let resizeTimer = 0;
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    computeStageMetrics();
    updateBandMarkers();
    layoutDendrogram();
    computeConceptTargets();
    renderDendrogramPositions();
    for (const node of graph.nodes) clampNodePosition(node);
    simulation
      ?.force("y", d3.forceY((d) => d.targetY).strength((d) => (d.id === SNOMED_ROOT ? 0.92 : 0.72)))
      .force("x", d3.forceX((d) => d.targetX).strength((d) => (d.id === SNOMED_ROOT ? 0.75 : 0.55)));
    simulation?.alpha(0.35).restart();
    window.setTimeout(() => simulation?.stop(), 900);
    renderForcePositions();
  }, 120);
});

initSimulation(true);
