/**
 * SNOMED CT lookups against the HL7 Nordic Ontoserver (FHIR R4).
 * Each concept is stored in memory and in localStorage, including its
 * direct is-a parents and per-language display names, so switching between
 * Swedish and English fetches missing translations without discarding cached
 * concepts.
 */

import bundledClosure from "./snomed-closure.json";
import { descriptionsFromDesignations } from "./snomed-terms.js";

export const SNOMED_SYSTEM = "http://snomed.info/sct";
export const SNOMED_SWEDISH_EDITION = "http://snomed.info/sct/45991000052106";
export const SNOMED_ROOT = "138875005";
export const ONTOSERVER = "https://tx-nordics.fhir.org/fhir/r4";
export const BUNDLED_CONCEPTS = bundledClosure.concepts.length;

function normalizeLang(lang) {
  return String(lang || "").trim().toLowerCase().startsWith("sv") ? "sv" : "en";
}

export function snomedBrowserUrl(code, lang = "en") {
  const l = normalizeLang(lang);
  const url = new URL("https://browser.ihtsdotools.org/");
  url.searchParams.set("perspective", "full");
  url.searchParams.set("conceptId1", String(code));
  if (l === "sv") {
    url.searchParams.set("edition", "MAIN/SNOMEDCT-SE");
    url.searchParams.set("languages", "sv,en");
  } else {
    url.searchParams.set("edition", "MAIN");
  }
  return url.toString();
}

const LEGACY_CACHE_KEY = "termviz.snomed.lookup.v1";
const CACHE_KEY = "termviz.snomed.lookup.v2";
const memory = new Map();
const inflight = new Map();

function storage() {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function normalizeRecord(code, raw) {
  const key = String(code);
  const displays = {};
  if (raw?.displays && typeof raw.displays === "object") {
    if (raw.displays.en) displays.en = String(raw.displays.en);
    if (raw.displays.sv) displays.sv = String(raw.displays.sv);
  }
  if (!displays.en && raw?.display) {
    displays.en = String(raw.display);
  }
  const descriptions = {};
  if (raw?.descriptions && !Array.isArray(raw.descriptions) && typeof raw.descriptions === "object") {
    if (Array.isArray(raw.descriptions.en)) descriptions.en = raw.descriptions.en;
    if (Array.isArray(raw.descriptions.sv)) descriptions.sv = raw.descriptions.sv;
  } else if (Array.isArray(raw?.descriptions)) {
    descriptions.en = raw.descriptions;
  }
  const fetched = new Set(Array.isArray(raw?.fetchedLangs) ? raw.fetchedLangs.map(normalizeLang) : []);
  if (!raw?.fetchedLangs && !raw?.error && displays.en) fetched.add("en");
  if (displays.sv) fetched.add("sv");
  return {
    code: key,
    displays,
    fetchedLangs: [...fetched],
    parents: (raw?.parents || []).map(String),
    inactive: Boolean(raw?.inactive),
    descriptions,
    error: raw?.error || null,
  };
}

function loadDisk() {
  const box = storage();
  if (!box) return;
  try {
    const saved = JSON.parse(box.getItem(CACHE_KEY) || "{}");
    for (const [code, record] of Object.entries(saved)) {
      if (!memory.has(code)) memory.set(code, normalizeRecord(code, record));
    }
  } catch {
    /* ignore a damaged cache */
  }
  try {
    const legacy = JSON.parse(box.getItem(LEGACY_CACHE_KEY) || "{}");
    for (const [code, record] of Object.entries(legacy)) {
      if (!memory.has(code)) memory.set(code, normalizeRecord(code, record));
    }
  } catch {
    /* ignore a damaged legacy cache */
  }
}

let persistTimer = 0;
function persistSoon() {
  const box = storage();
  if (!box) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const dump = {};
    for (const [code, record] of memory) dump[code] = record;
    try {
      box.setItem(CACHE_KEY, JSON.stringify(dump));
    } catch {
      /* quota or private mode */
    }
  }, 200);
}

loadDisk();

for (const concept of bundledClosure.concepts) {
  const key = String(concept.code);
  const existing = memory.get(key);
  const displays = { ...(existing?.displays || {}) };
  if (concept.display) displays.en = concept.display;
  if (concept.displaySv) displays.sv = concept.displaySv;
  const descriptions = { ...(existing?.descriptions || {}) };
  if (Array.isArray(concept.descriptions)) {
    descriptions.en = descriptionsFromDesignations(concept.descriptions, { preferLang: "en" });
  }
  if (Array.isArray(concept.descriptionsSv)) {
    descriptions.sv = descriptionsFromDesignations(concept.descriptionsSv, { preferLang: "sv" });
  }
  const fetched = new Set(existing?.fetchedLangs || []);
  if (concept.display) fetched.add("en");
  if (concept.displaySv) fetched.add("sv");
  memory.set(key, {
    code: key,
    displays,
    fetchedLangs: [...fetched],
    parents: (concept.parents || existing?.parents || []).map(String),
    inactive: Boolean(concept.inactive),
    descriptions,
    error: null,
  });
}

function displayForRecord(record, lang = "en") {
  if (!record) return "";
  const l = normalizeLang(lang);
  if (l === "sv") return record.displays?.sv || record.displays?.en || "";
  return record.displays?.en || record.displays?.sv || "";
}

function snapshotRecord(record, lang = "en", fromCache = true) {
  if (!record) return null;
  const l = normalizeLang(lang);
  return {
    code: record.code,
    display: displayForRecord(record, l),
    displays: { ...(record.displays || {}) },
    parents: record.parents || [],
    inactive: Boolean(record.inactive),
    descriptions: record.descriptions?.[l],
    error: record.error || null,
    fromCache,
  };
}

function parameterValue(parameter) {
  return parameter.valueString ?? parameter.valueCode ?? parameter.valueBoolean ?? null;
}

export function parseLookup(body) {
  const parameters = body?.parameter || [];
  const display = parameters.find((item) => item.name === "display");
  const parents = [];
  let inactive = false;
  for (const parameter of parameters) {
    if (parameter.name !== "property") continue;
    const parts = Object.fromEntries(
      (parameter.part || []).map((part) => [part.name, parameterValue(part)]),
    );
    if (parts.code === "parent" && parts.valueCode) parents.push(String(parts.valueCode));
    if (parts.code === "parent" && !parts.valueCode && parts.value) {
      parents.push(String(parts.value));
    }
    if (parts.code === "inactive") inactive = parts.valueBoolean === true || parts.value === true;
  }
  return {
    display: display ? String(parameterValue(display) || "") : "",
    parents: [...new Set(parents)],
    inactive,
  };
}

function parseDesignations(body) {
  const designations = [];
  for (const parameter of body?.parameter || []) {
    if (parameter.name !== "designation") continue;
    const parts = {};
    for (const part of parameter.part || []) {
      if (part.name === "language") parts.language = part.valueCode || part.valueString || "";
      else if (part.name === "use") parts.use = part.valueCoding || { code: part.valueCode || "", display: part.valueString || "" };
      else if (part.name === "value") parts.value = part.valueString || "";
    }
    if (parts.value) designations.push(parts);
  }
  return designations;
}

function lookupUrl(key, lang, { version, extraProperties = [] } = {}) {
  const url = new URL(`${ONTOSERVER}/CodeSystem/$lookup`);
  url.searchParams.set("system", SNOMED_SYSTEM);
  if (version) url.searchParams.set("version", version);
  url.searchParams.set("code", key);
  for (const prop of extraProperties) url.searchParams.append("property", prop);
  url.searchParams.set("displayLanguage", lang);
  url.searchParams.set("_format", "json");
  return url;
}

async function fetchLookupWithFallback(key, lang, extraProperties, signal) {
  const l = normalizeLang(lang);
  const headers = { Accept: "application/fhir+json", "Accept-Language": l };
  const primaryVersion = l === "sv" ? SNOMED_SWEDISH_EDITION : null;
  const fallbackVersion = l === "sv" ? null : SNOMED_SWEDISH_EDITION;
  let response = await fetch(lookupUrl(key, l, { version: primaryVersion, extraProperties }), {
    headers,
    signal,
  });
  if (response.status === 404) {
    response = await fetch(lookupUrl(key, l, { version: fallbackVersion, extraProperties }), {
      headers,
      signal,
    });
  }
  return response;
}

export async function lookupConcept(code, { lang = "en", signal } = {}) {
  const key = String(code);
  const l = normalizeLang(lang);
  const existing = memory.get(key);
  if (existing && (existing.fetchedLangs.includes(l) || existing.error)) {
    return snapshotRecord(existing, l, true);
  }
  const inflightKey = `${l}:${key}`;
  if (inflight.has(inflightKey)) return inflight.get(inflightKey);
  const pending = fetchLookup(key, l, signal);
  inflight.set(inflightKey, pending);
  try {
    return await pending;
  } finally {
    inflight.delete(inflightKey);
  }
}

async function fetchLookup(key, lang, signal) {
  const l = normalizeLang(lang);
  const response = await fetchLookupWithFallback(key, l, ["parent", "inactive"], signal);
  const previous = memory.get(key);
  if (!response.ok) {
    const record = {
      code: key,
      displays: { ...(previous?.displays || {}) },
      fetchedLangs: [...new Set(previous?.fetchedLangs || [])],
      parents: previous?.parents || [],
      inactive: Boolean(previous?.inactive),
      descriptions: { ...(previous?.descriptions || {}) },
      error: previous?.displays && Object.keys(previous.displays).length ? null : `Ontoserver returned ${response.status} for ${key}`,
    };
    memory.set(key, record);
    persistSoon();
    return snapshotRecord(record, l, false);
  }
  const parsed = parseLookup(await response.json());
  const displays = { ...(previous?.displays || {}) };
  if (parsed.display) displays[l] = parsed.display;
  const fetched = new Set(previous?.fetchedLangs || []);
  fetched.add(l);
  const record = {
    code: key,
    displays,
    fetchedLangs: [...fetched],
    parents: parsed.parents.length ? parsed.parents : (previous?.parents || []),
    inactive: parsed.inactive,
    descriptions: { ...(previous?.descriptions || {}) },
    error: null,
  };
  memory.set(key, record);
  persistSoon();
  return snapshotRecord(record, l, false);
}

/**
 * Direct is-a children, with display names, from the terminology server.
 * Pages until the expansion is complete, and stops after a few thousand.
 */
export async function directChildren(code, { lang = "en", signal } = {}) {
  const l = normalizeLang(lang);
  const headers = { Accept: "application/fhir+json", "Accept-Language": l };
  const found = [];
  const seen = new Set();
  let offset = 0;
  const pageSize = 500;
  let useSwedishEdition = l === "sv";
  for (let page = 0; page < 8; page += 1) {
    const buildUrl = (swedish) => {
      const systemUri = swedish ? SNOMED_SWEDISH_EDITION : SNOMED_SYSTEM;
      const url = new URL(`${ONTOSERVER}/ValueSet/$expand`);
      url.searchParams.set("url", `${systemUri}?fhir_vs=ecl/<!${code}`);
      url.searchParams.set("count", String(pageSize));
      url.searchParams.set("displayLanguage", l);
      if (offset) url.searchParams.set("offset", String(offset));
      url.searchParams.set("_format", "json");
      return url;
    };
    let response = await fetch(buildUrl(useSwedishEdition), { headers, signal });
    if (useSwedishEdition && page === 0 && (response.status === 404 || response.status === 422)) {
      useSwedishEdition = false;
      response = await fetch(buildUrl(false), { headers, signal });
    }
    if (!response.ok) {
      throw new Error(`Ontoserver returned ${response.status} while listing children of ${code}`);
    }
    const body = await response.json();
    const contains = body.expansion?.contains || [];
    for (const item of contains) {
      const id = String(item.code || "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      found.push({ code: id, display: item.display || id });
    }
    const total = Number(body.expansion?.total);
    offset += contains.length;
    if (!contains.length) break;
    if (Number.isFinite(total) && offset >= total) break;
    if (contains.length < pageSize) break;
  }
  return found;
}

export async function lookupDescriptions(code, { lang = "en", signal } = {}) {
  const key = String(code);
  const l = normalizeLang(lang);
  const known = memory.get(key);
  if (known && Array.isArray(known.descriptions?.[l])) return known.descriptions[l];
  const response = await fetchLookupWithFallback(key, l, ["designation"], signal);
  if (!response.ok) {
    throw new Error(`Ontoserver returned ${response.status} while reading descriptions of ${key}`);
  }
  const body = await response.json();
  const parsed = parseLookup(body);
  const designations = parseDesignations(body);
  if (parsed.display) {
    designations.push({
      language: l,
      use: { code: "preferredForLanguage", display: "Preferred For Language" },
      value: parsed.display,
    });
  }
  const descriptions = descriptionsFromDesignations(designations, { preferLang: l });
  const previous = memory.get(key);
  const displays = { ...(previous?.displays || {}) };
  if (parsed.display) displays[l] = parsed.display;
  const fetched = new Set(previous?.fetchedLangs || []);
  fetched.add(l);
  const record = {
    code: key,
    displays,
    fetchedLangs: [...fetched],
    parents: previous?.parents?.length ? previous.parents : parsed.parents,
    inactive: previous ? Boolean(previous.inactive) : parsed.inactive,
    descriptions: { ...(previous?.descriptions || {}), [l]: descriptions },
    error: null,
  };
  memory.set(key, record);
  persistSoon();
  return descriptions;
}

export function hasConceptForLang(code, lang = "en") {
  const record = memory.get(String(code));
  if (!record) return false;
  if (record.error) return true;
  return record.fetchedLangs.includes(normalizeLang(lang));
}

export function cachedConcept(code, lang = "en") {
  const record = memory.get(String(code));
  return snapshotRecord(record, lang, true);
}

export function conceptIsPlaceable(code) {
  const known = memory.get(String(code));
  if (!known || known.inactive || known.error) return false;
  if (!(known.parents || []).length && String(code) !== SNOMED_ROOT) return false;
  return true;
}

export function cacheSize() {
  return memory.size;
}

/**
 * Every suggested concept, plus every ancestor, up to and including the
 * SNOMED CT root. Parents outside the returned set are not drawn.
 */
export async function closureToRoot(codes, { lang = "en", onProgress, signal } = {}) {
  const l = normalizeLang(lang);
  const pending = [...new Set(codes.map(String))];
  if (!pending.includes(SNOMED_ROOT)) pending.push(SNOMED_ROOT);
  const seen = new Set();
  let fetched = 0;
  while (pending.length) {
    const batch = pending.splice(0, 6);
    const records = await Promise.all(
      batch.filter((code) => !seen.has(code)).map(async (code) => {
        seen.add(code);
        const record = await lookupConcept(code, { lang: l, signal });
        fetched += 1;
        return record;
      }),
    );
    for (const record of records) {
      if (record.code === SNOMED_ROOT) continue;
      for (const parent of record.parents) {
        if (!seen.has(parent)) pending.push(parent);
      }
    }
    onProgress?.({ fetched, cached: memory.size });
  }

  const info = new Map();
  for (const code of seen) {
    const record = memory.get(code);
    if (record) info.set(code, record);
  }

  const children = new Map();
  for (const record of info.values()) {
    for (const parent of record.parents) {
      if (!info.has(parent)) continue;
      if (parent === record.code) continue;
      const list = children.get(parent) || [];
      list.push(record.code);
      children.set(parent, list);
    }
  }

  const depth = new Map();
  if (info.has(SNOMED_ROOT)) {
    const queue = [SNOMED_ROOT];
    depth.set(SNOMED_ROOT, 0);
    while (queue.length) {
      const code = queue.shift();
      for (const child of children.get(code) || []) {
        const next = depth.get(code) + 1;
        if (!depth.has(child) || next < depth.get(child)) {
          depth.set(child, next);
          queue.push(child);
        }
      }
    }
  }
  let orphanDepth = (depth.size ? Math.max(...depth.values()) : 0) + 1;
  for (const code of info.keys()) {
    if (!depth.has(code)) depth.set(code, orphanDepth);
  }

  const nodes = [...info.values()].map((record) => ({
    id: record.code,
    display: displayForRecord(record, l) || record.code,
    parents: record.parents.filter((parent) => info.has(parent) && parent !== record.code),
    depth: depth.get(record.code) ?? orphanDepth,
    inactive: record.inactive,
    error: record.error,
  }));
  const links = [];
  for (const node of nodes) {
    for (const parent of node.parents) {
      links.push({ source: node.id, target: parent });
    }
  }
  return { nodes, links, root: SNOMED_ROOT };
}
