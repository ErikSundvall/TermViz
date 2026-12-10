import fs from "node:fs";
import path from "node:path";
import { parseAdl, parseOptXml } from "../public/vendor/ehrtslib-0.11.0-parser.min.js";
import { buildIpsModel } from "../src/ips-model.js";
import { parseSnapMap } from "../src/snap2snomed.js";
import { descriptionsFromDesignations } from "../src/snomed-terms.js";

const rootDir = path.resolve(import.meta.dirname, "..");
const ONTOSERVER = "https://tx-nordics.fhir.org/fhir/r4";
const SYSTEM = "http://snomed.info/sct";
const SWEDISH_EDITION = "http://snomed.info/sct/45991000052106";
const SNOMED_ROOT = "138875005";

function parameterValue(parameter) {
  return parameter.valueString ?? parameter.valueCode ?? parameter.valueBoolean ?? null;
}

function parseLookup(body) {
  const parameters = body?.parameter || [];
  const display = parameters.find((item) => item.name === "display");
  const parents = [];
  const designations = [];
  let inactive = false;
  for (const parameter of parameters) {
    if (parameter.name === "designation") {
      const parts = {};
      for (const part of parameter.part || []) {
        if (part.name === "language") parts.language = part.valueCode || part.valueString || "";
        else if (part.name === "use") parts.use = part.valueCoding || { code: part.valueCode || "", display: part.valueString || "" };
        else if (part.name === "value") parts.value = part.valueString || "";
      }
      if (parts.value) designations.push(parts);
      continue;
    }
    if (parameter.name !== "property") continue;
    const parts = Object.fromEntries(
      (parameter.part || []).map((part) => [part.name, parameterValue(part)]),
    );
    if (parts.code === "parent" && parts.valueCode) parents.push(String(parts.valueCode));
    if (parts.code === "parent" && !parts.valueCode && parts.value) parents.push(String(parts.value));
    if (parts.code === "inactive") inactive = parts.valueBoolean === true || parts.value === true;
  }
  return {
    display: display ? String(parameterValue(display) || "") : "",
    parents: [...new Set(parents)],
    inactive,
    designations,
  };
}

async function lookup(code) {
  const url = new URL(`${ONTOSERVER}/CodeSystem/$lookup`);
  url.searchParams.set("system", SYSTEM);
  url.searchParams.set("code", code);
  url.searchParams.set("property", "parent");
  url.searchParams.append("property", "inactive");
  url.searchParams.set("_format", "json");
  const response = await fetch(url, { headers: { Accept: "application/fhir+json" } });
  if (response.status === 404) {
    const known = mapRows.find((row) => row.code === code);
    return { code, display: known?.display || "", parents: [], inactive: false };
  }
  if (!response.ok) throw new Error(`Ontoserver ${response.status} for ${code}`);
  const parsed = parseLookup(await response.json());
  return { code, display: parsed.display, parents: parsed.parents, inactive: parsed.inactive };
}

async function lookupSwedish(code) {
  const buildUrl = (version) => {
    const url = new URL(`${ONTOSERVER}/CodeSystem/$lookup`);
    url.searchParams.set("system", SYSTEM);
    if (version) url.searchParams.set("version", version);
    url.searchParams.set("code", code);
    url.searchParams.set("property", "designation");
    url.searchParams.set("displayLanguage", "sv");
    url.searchParams.set("_format", "json");
    return url;
  };
  let response = await fetch(buildUrl(SWEDISH_EDITION), {
    headers: { Accept: "application/fhir+json", "Accept-Language": "sv" },
  });
  if (response.status === 404) {
    response = await fetch(buildUrl(null), {
      headers: { Accept: "application/fhir+json", "Accept-Language": "sv" },
    });
  }
  if (response.status === 404) {
    return { displaySv: "", descriptionsSv: [] };
  }
  if (!response.ok) throw new Error(`Ontoserver Swedish ${response.status} for ${code}`);
  const parsed = parseLookup(await response.json());
  const designations = [...parsed.designations];
  if (parsed.display) {
    designations.push({
      language: "sv",
      use: { code: "preferredForLanguage", display: "Preferred For Language" },
      value: parsed.display,
    });
  }
  return {
    displaySv: parsed.display,
    descriptionsSv: descriptionsFromDesignations(designations, { preferLang: "sv" }),
  };
}

const optXml = fs.readFileSync(path.join(rootDir, "public/models/International_Patient_Summary.opt"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "public/models/ips-fileset/adl-manifest.json"), "utf8"));
const adlEntries = manifest.map((filePath) => ({
  path: filePath,
  text: fs.readFileSync(path.join(rootDir, "public/models/ips-fileset", filePath), "utf8"),
}));
const mapRows = ["ips-snap2snomed.csv", "ips-snap2snomed-extended.csv"].flatMap((name) => (
  parseSnapMap(fs.readFileSync(path.join(rootDir, "public/maps", name), "utf8"))
));
const model = buildIpsModel({ optXml, adlEntries, parseOptXml, parseAdl, mapRows });

const seeds = new Set(mapRows.map((row) => row.code));
(function walk(node) {
  for (const binding of [...(node.bindings || []), ...(node.valueBindings || []), ...(node.scopeBindings || [])]) {
    if (binding.code) seeds.add(String(binding.code));
  }
  for (const child of node.children || []) walk(child);
})(model.tree);

const concepts = new Map();
const previousPath = path.join(rootDir, "src/snomed-closure.json");
if (fs.existsSync(previousPath)) {
  const previous = JSON.parse(fs.readFileSync(previousPath, "utf8"));
  for (const concept of previous.concepts || []) {
    concepts.set(String(concept.code), {
      code: String(concept.code),
      display: concept.display || "",
      displaySv: concept.displaySv || "",
      parents: (concept.parents || []).map(String),
      inactive: Boolean(concept.inactive),
      descriptions: Array.isArray(concept.descriptions) ? concept.descriptions : undefined,
      descriptionsSv: Array.isArray(concept.descriptionsSv) ? concept.descriptionsSv : undefined,
    });
  }
  for (const code of previous.seeds || []) seeds.add(String(code));
}
const pending = [...seeds, SNOMED_ROOT];
while (pending.length) {
  const batch = pending.splice(0, 6);
  const records = await Promise.all(batch.filter((code) => !concepts.has(code)).map(async (code) => {
    concepts.set(code, null);
    const record = await lookup(code);
    return record;
  }));
  for (const record of records) {
    concepts.set(record.code, record);
    if (record.code === SNOMED_ROOT) continue;
    for (const parent of record.parents) {
      if (!concepts.has(parent)) pending.push(parent);
    }
  }
  process.stderr.write(`concepts ${[...concepts.values()].filter(Boolean).length}\n`);
}

const list = [...concepts.values()].filter(Boolean).sort((a, b) => a.code.localeCompare(b.code));
async function expandDescriptions(codes) {
  if (!codes.length) return [];
  const url = new URL(`${ONTOSERVER}/ValueSet/$expand`);
  url.searchParams.set("url", `${SYSTEM}?fhir_vs=ecl/${codes.join(" OR ")}`);
  url.searchParams.set("includeDesignations", "true");
  url.searchParams.set("count", String(codes.length));
  url.searchParams.set("_format", "json");
  const response = await fetch(url, { headers: { Accept: "application/fhir+json" } });
  if (response.status === 422 && codes.length > 1) {
    const mid = Math.ceil(codes.length / 2);
    return [...await expandDescriptions(codes.slice(0, mid)), ...await expandDescriptions(codes.slice(mid))];
  }
  if (!response.ok) {
    if (codes.length === 1) return [];
    throw new Error(`Ontoserver ${response.status} while reading descriptions`);
  }
  const body = await response.json();
  return body.expansion?.contains || [];
}
const missingDescriptions = list.filter((item) => !Array.isArray(item.descriptions)).map((item) => item.code);
const byCode = new Map(list.map((item) => [item.code, item]));
for (let index = 0; index < missingDescriptions.length; index += 25) {
  const contains = await expandDescriptions(missingDescriptions.slice(index, index + 25));
  for (const item of contains) {
    const record = byCode.get(String(item.code));
    if (record) record.descriptions = descriptionsFromDesignations(item.designation || []);
  }
}
for (const item of list) {
  if (!Array.isArray(item.descriptions)) item.descriptions = [];
}

const needSwedish = list.filter((item) => !item.displaySv || !Array.isArray(item.descriptionsSv));
for (let index = 0; index < needSwedish.length; index += 6) {
  const batch = needSwedish.slice(index, index + 6);
  const results = await Promise.all(batch.map(async (item) => ({ item, sv: await lookupSwedish(item.code) })));
  for (const { item, sv } of results) {
    item.displaySv = sv.displaySv || item.display;
    item.descriptionsSv = sv.descriptionsSv;
  }
  process.stderr.write(`swedish ${Math.min(index + 6, needSwedish.length)}/${needSwedish.length}\n`);
}

const missing = list.filter((item) => !item.display);
if (missing.length) {
  console.error("missing displays", missing.map((item) => item.code));
  process.exit(1);
}
const payload = {
  source: ONTOSERVER,
  system: SYSTEM,
  root: SNOMED_ROOT,
  edition: "http://snomed.info/sct/900000000000207008",
  swedishEdition: SWEDISH_EDITION,
  seeds: [...seeds].sort(),
  concepts: list.map((item) => ({
    code: item.code,
    display: item.display,
    displaySv: item.displaySv || item.display,
    parents: item.parents,
    inactive: item.inactive,
    descriptions: item.descriptions || [],
    descriptionsSv: item.descriptionsSv || [],
  })),
};
const out = path.join(rootDir, "src/snomed-closure.json");
fs.writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`);
console.log(`wrote ${list.length} concepts from ${seeds.size} seeds to ${out}`);
