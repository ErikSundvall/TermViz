const KIND_ORDER = ["Fully specified name", "Preferred term", "Synonym", "Definition"];

export function descriptionKind(use) {
  const text = String(use || "");
  if (/fully specified/i.test(text)) return "Fully specified name";
  if (/definition/i.test(text)) return "Definition";
  if (/synonym/i.test(text)) return "Synonym";
  if (/preferred/i.test(text) || /^display$/i.test(text)) return "Preferred term";
  return text || "Term";
}

function primaryLanguage(raw) {
  const text = String(raw || "").trim().toLowerCase();
  if (!text) return "";
  const match = text.match(/^[a-z]{2,3}/);
  return match ? match[0] : text;
}

/** Distinct SNOMED CT descriptions. The same term in two dialects is kept once. */
export function descriptionsFromDesignations(designations, { preferLang } = {}) {
  const best = new Map();
  const preferred = primaryLanguage(preferLang);
  for (const item of designations || []) {
    const term = String(item.value ?? item.term ?? "").trim();
    if (!term) continue;
    const kind = descriptionKind(item.use?.display || item.use?.code || item.kind || "");
    const lang = primaryLanguage(item.language || item.lang || "");
    const rank = KIND_ORDER.indexOf(kind);
    const nextRank = rank === -1 ? KIND_ORDER.length : rank;
    const key = `${lang}|${term.toLocaleLowerCase()}`;
    const current = best.get(key);
    if (!current || nextRank < current.rank) best.set(key, { kind, term, lang, rank: nextRank });
  }
  return [...best.values()]
    .sort((a, b) => {
      if (preferred) {
        const aPref = a.lang === preferred ? 0 : 1;
        const bPref = b.lang === preferred ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
      }
      return a.rank - b.rank || a.term.localeCompare(b.term);
    })
    .map(({ kind, term, lang }) => (lang ? { kind, term, lang } : { kind, term }));
}
