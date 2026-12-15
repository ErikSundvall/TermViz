export const LANG_KEY = "termviz.mapper.lang.v1";

export function normalizeLang(value) {
  const text = String(value || "").trim().toLowerCase();
  if (text === "sv" || text.startsWith("sv-") || text.startsWith("sv_")) return "sv";
  if (text === "en" || text.startsWith("en-") || text.startsWith("en_")) return "en";
  return null;
}

export function detectInitialLang(search = typeof window !== "undefined" ? window.location.search : "") {
  try {
    const params = new URLSearchParams(search || "");
    const fromUrl = normalizeLang(params.get("lang"));
    if (fromUrl) return fromUrl;
  } catch {
    /* ignore malformed query string */
  }
  try {
    if (typeof localStorage !== "undefined") {
      const fromStorage = normalizeLang(localStorage.getItem(LANG_KEY));
      if (fromStorage) return fromStorage;
    }
  } catch {
    /* ignore private mode / disabled storage */
  }
  return "sv";
}

export function persistLang(lang) {
  const normalized = normalizeLang(lang);
  if (!normalized) return;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LANG_KEY, normalized);
    }
  } catch {
    /* ignore quota or private mode */
  }
}

export const MESSAGES = {
  sv: {
    brandMark: "TERMVIZ DEMO v2",
    handoffDocs: "Koppla från annan app",
    language: "Språk",
    snomedPaneLabel: "SNOMED CT-graf",
    snomedHeading: "SNOMED CT",
    snomedLayoutLabel: "SNOMED-layout",
    layoutForce: "Kraftstyrd",
    layoutTangled: "Trasselträd",
    layoutSugiyama: "Sugiyama",
    clusters: "Kluster",
    clustersTitle:
      "Gruppera mellanliggande SNOMED CT-begrepp längs samma kedja i ett +n-kluster. Klicka på ett kluster för att expandera det. Klicka på den färgade bakgrunden, inte en nod eller båge, för att fälla ihop det. En dragning gör det inte. Om du döljer listan till höger försvinner den färgade bakgrunden.",
    legendShared: "delad",
    legendHover: "hovrad",
    legendChild: "underbegrepp",
    legendParent: "överbegrepp",
    snomedEmpty: "Slå på en kategori i listan.",
    snomedZoomLabel: "Zooma i SNOMED",
    templateZoomLabel: "Zooma i mall",
    zoomIn: "Zooma in",
    zoomOut: "Zooma ut",
    zoomOne: "Ursprunglig skala",
    zoomFit: "Visa alla noder",
    zoomBurst: "Sprid utåt",
    mappingListLabel: "Mappningslista",
    hideFilteredNodes: "Dölj filtrerade noder",
    showFilteredNodes: "Visa filtrerade noder",
    moreEntriesAbove: "Fler poster ovanför",
    moreEntriesBelow: "Fler poster nedanför",
    splitterLabel: "Ändra storlek på SNOMED- och mallpanelerna",
    shelfSplitterLabel: "Ändra bredd på sidopanelen",
    shelfSplitterTitle: "Dra för att ändra bredd på sidopanelen (dubbelklicka för att återställa)",
    templatePaneLabel: "Mallen International Patient Summary",
    templateHeading: "Mall",
    loadTemplate: "Läs in mall",
    loadMap: "Läs in mappningsförslag",
    rotateTree: "rotera träd",
    rotateTreeAria: "Rotera träd. Roten är {where}.",
    dirBottom: "längst ned",
    dirLeft: "till vänster",
    dirTop: "längst upp",
    dirRight: "till höger",
    filterLabel: "Filter",
    filterSuggestions: "Mappningsförslag",
    filterBindings: "Mallbindningar",
    filterAll: "Hela mallen + förslag",
    searchPlaceholder: "Sök i denna lista",
    searchInList: "Sök i {name}",
    thisList: "denna lista",
    templateTreeLabel: "Mallträd",
    templateDialogTitle: "Läs in mall",
    templateDialogNoteHtml:
      'TypeScript-biblioteket <a href="https://github.com/ErikSundvall/ehrtslib" target="_blank" rel="noreferrer">Ehrtslib</a> läser en openEHR-mall i något av formaten OPT, OET, webbmall-JSON eller ADL-fil. En GitHub-fil-URL till en *.t.json-mall från Archetype Designer hämtar även arketypberoenden och -tillslutning.',
    templateUrlLabel: "Mall-URL",
    or: "eller",
    chooseFile: "Välj en fil",
    cancel: "Avbryt",
    loadAction: "Läs in",
    mapDialogTitle: "Läs in mappningsförslag",
    mapDialogNoteHtml:
      'En Snap2SNOMED-mappning är en CSV eller TSV med rubrikrad. Kolumnerna är source_code, source_display, target_code, target_display och relationship_type. Flera rader kan dela samma source_code när det finns fler än en kandidat. relationship_type är TARGET_EQUIVALENT, TARGET_BROADER, TARGET_NARROWER eller TARGET_INEXACT. Demot öppnar den utökade mappningen. Den tidigare kandidatfilen finns fortfarande på webbplatsen: <a href="maps/ips-snap2snomed-extended.csv">utökad mappning</a>, <a href="maps/ips-snap2snomed.csv">första kandidatmappningen</a>.',
    snapLinkImport: "Importera en befintlig mappningsfil",
    snapLinkRel: "Relationstyper",
    snapLinkReview: "Granska en mappning",
    snapLinkGuide: "Användarhandbok för Snap2SNOMED",
    mapUrlLabel: "Mappnings-URL",
    close: "Stäng",
    addChildren: "Lägg till underbegrepp",
    addSiblings: "Lägg till syskonbegrepp",
    pickAll: "Alla",
    pickNone: "Inga",
    pickAdd: "Lägg till valda",
    pinInPlace: "Fäst på plats",
    alwaysShowLabel: "Visa alltid etikett",
    noMatches: "Inga träffar",
    unnamedConcept: "Namnlöst begrepp",
    rel_equivalent: "ekvivalent",
    rel_broader: "bredare",
    rel_narrower: "smalare",
    rel_inexact: "oexakt",
    rel_relationship: "relation",
    relHint_TARGET_EQUIVALENT: "Målbegreppet motsvarar källan",
    relHint_TARGET_BROADER: "Målbegreppet är bredare än källan",
    relHint_TARGET_NARROWER: "Målbegreppet är smalare än källan",
    relHint_TARGET_INEXACT: "Målbegreppet är oexakt i förhållande till källan",
    relAria: "Relation för {term}, {label}. Öppna listan för att ändra.",
    includeTerm: "Inkludera {term}",
    reviewOk: "OK",
    reviewDismiss: "Avfärda",
    showNode: "Visa {name}",
    grabButtonTitle: "Lägg till nästa begrepp du klickar på i grafen överst i {name}",
    grabActive: "Klicka på ett begrepp",
    grabIdle: "Lägg till från graf",
    filteredNodes: "Filtrerade noder",
    showAllSuggestions: "Visa alla mappningsförslag",
    mappingSuggestions: "Mappningsförslag",
    downloadMap: "Ladda ned mappning",
    showAllBindings: "Visa alla mallbindningar",
    templateBindings: "Mallbindningar",
    statCachedSingular: "cachad SNOMED CT-nod",
    statCachedPlural: "cachade SNOMED CT-noder",
    statNodeSingular: "mallnod",
    statNodePlural: "mallnoder",
    statBindingSingular: "mallbindning",
    statBindingPlural: "mallbindningar",
    statSuggestionSingular: "mappningsförslag",
    statSuggestionPlural: "mappningsförslag",
    nothingSwitchedOn: "Inget aktiverat.",
    captionConcepts: "{count} begrepp",
    captionShared: "{count} delade",
    captionFailed: "{count} uppslag misslyckades",
    terminologyNoAnswer: "Terminologiservern svarade inte.",
    twoLayerNote: "tvåskiktsordning (grafen är för stor för optimal)",
    noDescriptions: "Inga benämningar returnerades.",
    loadingDescriptions: "Hämtar benämningar…",
    descriptionsLoadError: "Benämningarna kunde inte hämtas.",
    descKind_FSN: "Fullständigt specificerat namn",
    descKind_PT: "Rekommenderad benämning",
    descKind_SYN: "Synonym",
    descKind_DEF: "Definition",
    descKind_TERM: "Term",
    factStatus: "Status",
    factInactive: "Inaktiv",
    factSharedBy: "Delas av",
    factTemplateNodes: "{count} mallnoder",
    chooseAtLeastOne: "Välj minst ett begrepp.",
    addingSelected: "Lägger till valda begrepp…",
    askingChildren: "Hämtar underbegrepp…",
    askingSiblings: "Hämtar syskonbegrepp…",
    noMoreChildren: "Inga fler underbegrepp att lägga till.",
    noMoreSiblings: "Inga fler syskonbegrepp att lägga till.",
    pickNoteChildren: "{count} underbegrepp. Välj vilka som ska läggas till.",
    pickNoteSiblings: "{count} syskonbegrepp. Välj vilka som ska läggas till.",
    addedConceptsSingular: "Lade till {count} begrepp.",
    addedConceptsPlural: "Lade till {count} begrepp.",
    loading: "Läser in…",
    readingIps: "Läser in International Patient Summary…",
    templateUnreadable: "Mallen kunde inte läsas.",
    enterUrlOrFile: "Ange en URL eller välj en fil.",
    readingFile: "Läser {name}…",
    readingTemplate: "Läser in mallen…",
    lookingUpSnomed: "Slår upp SNOMED CT-begrepp…",
    readingMap: "Läser in mappningen…",
    mapUrlReturned: "Mappnings-URL:en svarade med {status}.",
    matchingAndLookup: "Matchar sökvägar och slår upp SNOMED CT…",
    leftOutSkipped: "Utelämnade {count} inaktiva eller okända koder.",
    notInTemplate: "Finns inte i den här mallen: {list}",
    loadedPaths: "Läste in {count} sökvägar.",
    loadTemplateBeforeMap: "Läs in en mall före en mappning.",
    noPlaceableCodes: "Varje målkod är inaktiv eller saknas i terminologiservern.",
    noSnapRows: "Filen saknar Snap2SNOMED-rader.",
    noSourcePathsInTemplate: "Ingen av källsökvägarna finns i den aktuella mallen.",
    listTitleSingular: "Mappningsförslagslista ({count} källa)",
    listTitlePlural: "Mappningsförslagslista ({count} källor)",
    listTitleFallback: "Mappningsförslagslista",
    invalidUrl: "Ogiltig URL: {value}",
    onlyHttpUrls: "Endast http(s)-URL:er kan läsas in.",
    fetchMapCors:
      "Kunde inte hämta mappningen från {url}. Servern kanske inte kan nås eller tillåter inte förfrågningar från annan domän (CORS).",
    invalidSnapMap:
      "Ogiltig Snap2SNOMED-mappning. Förväntade en CSV eller TSV med kolumnerna source_code, source_display, target_code, target_display och relationship_type.",
    shownAsListNote: "Visas som en lista eftersom data skickades utan matchande mall.",
    postMessageMissingPayload: "Skicka antingen csv (mappningen som text) eller url (en http- eller https-adress).",
    loadingMapHandoff: "Läser in mappningsförslag…",
    templateParamFailed: "Mallen från ?template= kunde inte läsas in: {error}",
    loadingMapFromParam: "Läser in mappningsförslag från ?map= …",
    mapParamFailed: "Mappningen från ?map= kunde inte läsas in: {error}",
    clusterExpandTip: "Kluster av {count} mellanliggande begrepp: {list}. Klicka för att expandera.",
    clusterExpandDefault: "Klicka för att expandera klustret",
    clusterCollapseTip: "Klicka på bakgrunden för att fälla ihop detta kluster med {count} begrepp. En dragning fäller inte ihop det.",
  },
  en: {
    brandMark: "TERMVIZ DEMO v2",
    handoffDocs: "Connecting from another application",
    language: "Language",
    snomedPaneLabel: "SNOMED CT graph",
    snomedHeading: "SNOMED CT",
    snomedLayoutLabel: "SNOMED layout",
    layoutForce: "Force",
    layoutTangled: "Tangled tree",
    layoutSugiyama: "Sugiyama",
    clusters: "Clusters",
    clustersTitle:
      "Group intermediate SNOMED CT concepts on the same chain into a +n cluster. Click a cluster to expand it. Click its coloured background, not a node or an edge, to collapse it. A drag does not. Hiding the list on the right removes the coloured background.",
    legendShared: "shared",
    legendHover: "hover",
    legendChild: "child",
    legendParent: "parent",
    snomedEmpty: "Turn a category on in the list.",
    snomedZoomLabel: "SNOMED zoom",
    templateZoomLabel: "Template zoom",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    zoomOne: "Original scale",
    zoomFit: "Show all nodes",
    zoomBurst: "Burst outward",
    mappingListLabel: "Mapping list",
    hideFilteredNodes: "Hide filtered nodes",
    showFilteredNodes: "Show filtered nodes",
    moreEntriesAbove: "More entries above",
    moreEntriesBelow: "More entries below",
    splitterLabel: "Resize the SNOMED and template panes",
    shelfSplitterLabel: "Resize the sidebar width",
    shelfSplitterTitle: "Drag to resize the sidebar (double-click to reset)",
    templatePaneLabel: "International Patient Summary template",
    templateHeading: "Template",
    loadTemplate: "Load template",
    loadMap: "Load mapping suggestions",
    rotateTree: "rotate tree",
    rotateTreeAria: "Rotate tree. Root is at the {where}.",
    dirBottom: "bottom",
    dirLeft: "left",
    dirTop: "top",
    dirRight: "right",
    filterLabel: "Filter",
    filterSuggestions: "Mapping suggestions",
    filterBindings: "Template bindings",
    filterAll: "Whole template + suggestions",
    searchPlaceholder: "Find in this list",
    searchInList: "Find in {name}",
    thisList: "this list",
    templateTreeLabel: "Template tree",
    templateDialogTitle: "Load template",
    templateDialogNoteHtml:
      'The <a href="https://github.com/ErikSundvall/ehrtslib" target="_blank" rel="noreferrer">Ehrtslib</a> TypeScript library reads an openEHR template in any of the formats OPT, OET, web template JSON, or ADL file. A GitHub file URL to a *.t.json template from Archetype Designer also pulls the archetype dependencies/closure.',
    templateUrlLabel: "Template URL",
    or: "or",
    chooseFile: "Choose a file",
    cancel: "Cancel",
    loadAction: "Load",
    mapDialogTitle: "Load mapping suggestions",
    mapDialogNoteHtml:
      'A Snap2SNOMED map is a CSV or TSV with a header. The columns are source_code, source_display, target_code, target_display, and relationship_type. Several rows can share one source_code when there is more than one candidate. relationship_type is TARGET_EQUIVALENT, TARGET_BROADER, TARGET_NARROWER, or TARGET_INEXACT. The demo opens the extended map. The earlier candidate file is still on this site: <a href="maps/ips-snap2snomed-extended.csv">extended map</a>, <a href="maps/ips-snap2snomed.csv">first candidate map</a>.',
    snapLinkImport: "Import an existing map file",
    snapLinkRel: "Relationship types",
    snapLinkReview: "Review a map",
    snapLinkGuide: "Snap2SNOMED user guide",
    mapUrlLabel: "Map URL",
    close: "Close",
    addChildren: "Add children",
    addSiblings: "Add siblings",
    pickAll: "All",
    pickNone: "None",
    pickAdd: "Add selected",
    pinInPlace: "Pin in place",
    alwaysShowLabel: "Always show label",
    noMatches: "No matches",
    unnamedConcept: "Unnamed concept",
    rel_equivalent: "equivalent",
    rel_broader: "broader",
    rel_narrower: "narrower",
    rel_inexact: "inexact",
    rel_relationship: "relationship",
    relHint_TARGET_EQUIVALENT: "Target is equivalent to source",
    relHint_TARGET_BROADER: "Target is broader than source",
    relHint_TARGET_NARROWER: "Target is narrower than source",
    relHint_TARGET_INEXACT: "Target is inexact to source",
    relAria: "Relationship for {term}, {label}. Open the list to change it.",
    includeTerm: "Include {term}",
    reviewOk: "OK",
    reviewDismiss: "Dismiss",
    showNode: "Show {name}",
    grabButtonTitle: "Add the next concept you click in the graph to the top of {name}",
    grabActive: "Click a concept",
    grabIdle: "Add from graph",
    filteredNodes: "Filtered nodes",
    showAllSuggestions: "Show all mapping suggestions",
    mappingSuggestions: "Mapping suggestions",
    downloadMap: "Download map",
    showAllBindings: "Show all template bindings",
    templateBindings: "Template bindings",
    statCachedSingular: "SNOMED CT node cached",
    statCachedPlural: "SNOMED CT nodes cached",
    statNodeSingular: "template node",
    statNodePlural: "template nodes",
    statBindingSingular: "template binding",
    statBindingPlural: "template bindings",
    statSuggestionSingular: "mapping suggestion",
    statSuggestionPlural: "mapping suggestions",
    nothingSwitchedOn: "Nothing switched on.",
    captionConcepts: "{count} concepts",
    captionShared: "{count} shared",
    captionFailed: "{count} lookups failed",
    terminologyNoAnswer: "The terminology server did not answer.",
    twoLayerNote: "two-layer order (graph too large for optimal)",
    noDescriptions: "No descriptions were returned.",
    loadingDescriptions: "Loading descriptions…",
    descriptionsLoadError: "Descriptions could not be loaded.",
    descKind_FSN: "Fully specified name",
    descKind_PT: "Preferred term",
    descKind_SYN: "Synonym",
    descKind_DEF: "Definition",
    descKind_TERM: "Term",
    factStatus: "Status",
    factInactive: "Inactive",
    factSharedBy: "Shared by",
    factTemplateNodes: "{count} template nodes",
    chooseAtLeastOne: "Choose at least one concept.",
    addingSelected: "Adding the selected concepts…",
    askingChildren: "Asking for child concepts…",
    askingSiblings: "Asking for sibling concepts…",
    noMoreChildren: "No further children to add.",
    noMoreSiblings: "No further siblings to add.",
    pickNoteChildren: "{count} children. Choose which to add.",
    pickNoteSiblings: "{count} siblings. Choose which to add.",
    addedConceptsSingular: "Added {count} concept.",
    addedConceptsPlural: "Added {count} concepts.",
    loading: "Loading…",
    readingIps: "Reading the International Patient Summary…",
    templateUnreadable: "The template could not be read.",
    enterUrlOrFile: "Enter a URL or choose a file.",
    readingFile: "Reading {name}…",
    readingTemplate: "Reading the template…",
    lookingUpSnomed: "Looking up SNOMED CT concepts…",
    readingMap: "Reading the map…",
    mapUrlReturned: "The map URL returned {status}.",
    matchingAndLookup: "Matching paths and looking up SNOMED CT…",
    leftOutSkipped: "Left out {count} inactive or unknown codes.",
    notInTemplate: "Not in this template: {list}",
    loadedPaths: "Loaded {count} paths.",
    loadTemplateBeforeMap: "Load a template before a map.",
    noPlaceableCodes: "Every target code is inactive or missing from the terminology server.",
    noSnapRows: "The file has no Snap2SNOMED rows.",
    noSourcePathsInTemplate: "None of the source paths are in the current template.",
    listTitleSingular: "Mapping suggestion list ({count} source)",
    listTitlePlural: "Mapping suggestion list ({count} sources)",
    listTitleFallback: "Mapping suggestion list",
    invalidUrl: "Not a valid URL: {value}",
    onlyHttpUrls: "Only http(s) URLs can be loaded.",
    fetchMapCors:
      "Could not fetch the map at {url}. The server may be unreachable or may not allow cross-origin requests (CORS).",
    invalidSnapMap:
      "Not a valid Snap2SNOMED map. Expected a CSV or TSV with the columns source_code, source_display, target_code, target_display and relationship_type.",
    shownAsListNote: "Shown as a list, because the data came without a matching template.",
    postMessageMissingPayload: "Send either csv (the map as text) or url (an http or https address).",
    loadingMapHandoff: "Loading mapping suggestions…",
    templateParamFailed: "The template from ?template= could not be loaded: {error}",
    loadingMapFromParam: "Loading mapping suggestions from ?map= …",
    mapParamFailed: "The map from ?map= could not be loaded: {error}",
    clusterExpandTip: "Cluster of {count} intermediate concepts: {list}. Click to expand.",
    clusterExpandDefault: "Click to expand this cluster",
    clusterCollapseTip: "Click the background to collapse this cluster of {count}. A drag does not.",
  },
};

export function t(lang, key, params = {}) {
  const code = normalizeLang(lang) || "sv";
  const dict = MESSAGES[code] || MESSAGES.sv;
  const fallback = MESSAGES.en;
  const template = dict[key] ?? fallback[key] ?? String(key);
  return template.replace(/\{(\w+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  ));
}

export function translateDescKind(lang, kind) {
  const text = String(kind || "");
  if (text === "Fully specified name") return t(lang, "descKind_FSN");
  if (text === "Preferred term") return t(lang, "descKind_PT");
  if (text === "Synonym") return t(lang, "descKind_SYN");
  if (text === "Definition") return t(lang, "descKind_DEF");
  if (text === "Term") return t(lang, "descKind_TERM");
  return text;
}

export function applyDomI18n(lang, root = typeof document !== "undefined" ? document : null) {
  const code = normalizeLang(lang) || "sv";
  if (!root) return code;
  if (root === document && document.documentElement) {
    document.documentElement.lang = code;
  }
  root.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(code, el.dataset.i18n);
  });
  root.querySelectorAll("[data-i18n-html]").forEach((el) => {
    el.innerHTML = t(code, el.dataset.i18nHtml);
  });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.setAttribute("title", t(code, el.dataset.i18nTitle));
  });
  root.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(code, el.dataset.i18nAria));
  });
  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.setAttribute("placeholder", t(code, el.dataset.i18nPlaceholder));
  });
  root.querySelectorAll(".lang-tog[data-lang]").forEach((button) => {
    const active = button.dataset.lang === code;
    button.classList.toggle("is-on", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
  return code;
}
