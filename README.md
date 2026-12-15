# TermViz

Browser-based terminology and clinical information-model visualisation built around SNOMED CT `is_a` hierarchies and openEHR templates/archetypes.

The live showcase and documentation index are published at [eriksundvall.github.io/TermViz](https://eriksundvall.github.io/TermViz/) via [.github/workflows/pages.yml](.github/workflows/pages.yml). All nine original 2013 files (`termviz-test-1.html`, `termviz.js`, `js/d3.v2.min.js`, `AAUtemplateConverter.html`, `LCP.html`, `LCP2.html`, `least-common-parent.js`, `serverResponse.json`, `todo.md`) are preserved untouched, alongside updated D3 7.9.2 views (`src/termviz-2.js`, `src/legacy.js`) and Nordic Ontoserver v2 adapters (`*-v2.html`).

## Pages & guides

- [index.html](index.html) — landing page separating the 2026 D3 7 tools, Nordic Ontoserver v2 updates, and untouched 2013 originals
- [termviz-mapper-test.html](termviz-mapper-test.html) — IPS SNOMED CT & openEHR mapping bench
  - Developer integration guide (`?map=`, `?template=`, `postMessage` handoff): [public/mapper-handoff.html](public/mapper-handoff.html) ([raw Markdown](public/mapper-handoff.md))
- [termviz-test-1-d3v7.html](termviz-test-1-d3v7.html) — unified D3 7.9.2 port of the 2013 cardiovascular hierarchy and inverted template dendrogram with cross-links and least-common-parent highlight
- [public/prototyping/index.html](public/prototyping/index.html) & [public/prototyping/variants-overview.html](public/prototyping/variants-overview.html) — design prototypes V1–V8 comparing ontology DAGs, archetypes/templates, and synthetic/fictitious patient cohorts ([notes](public/prototyping/README.md))
- [termviz-test-1-v2.html](termviz-test-1-v2.html), [AAUtemplateConverter-v2.html](AAUtemplateConverter-v2.html), [LCP-v2.html](LCP-v2.html), [LCP2-v2.html](LCP2-v2.html) — v2 updates of the 2013 pages pointing to the [HL7 Nordic Ontoserver](https://tx-nordics.fhir.org/fhir/r4/) and local [js/d3.v2.min.js](js/d3.v2.min.js)
- [termviz-test-1.html](termviz-test-1.html), [AAUtemplateConverter.html](AAUtemplateConverter.html), [LCP.html](LCP.html), [LCP2.html](LCP2.html) — untouched 2013 D3 v2 originals

## Mapping bench overview

- **Templates & archetypes (`src/ips-model.js`)**: parses openEHR OPT, OET, web template JSON, and ADL via bundled [ehrtslib](https://github.com/ErikSundvall/ehrtslib) (`public/vendor/ehrtslib-0.11.0-parser.min.js`), starting standalone from the CKM International Patient Summary (`public/models/International_Patient_Summary.opt` and `public/models/ips-fileset`).
- **SNOMED CT visualisations (`src/termviz-2.js`, `src/snomed.js`)**: supports Sugiyama layered DAGs (with collapsible `+n` chain clusters), tangled-tree, and force-directed layouts, backed by pre-fetched closures in `src/snomed-closure.json` plus live HL7 Nordic Ontoserver lookups cached per language in `localStorage`.
- **Multilingual UI & review (`src/mapper.js`, `src/snap2snomed.js`)**: defaults to Swedish (`sv`, Swedish SNOMED CT edition `45991000052106`) with a live `Svenska | English` switcher, Snap2SNOMED CSV/TSV import/export, resizable side panel with middle-ellipsis truncation, and external URL/`postMessage` embedding (see [public/mapper-handoff.html](public/mapper-handoff.html) for the protocol and parameters).

## Development & verification

```bash
npm install
npm run dev      # dev server on http://localhost:44731
npm run check    # model, cluster, and middle-ellipsis checks in Node
npm run pages    # production build with TERMVIZ_BASE=/TermViz/ into dist/
```

- `npm run fetch-snomed` rebuilds `src/snomed-closure.json` from the Nordic Ontoserver.
- `node scripts/check-handoff.mjs` runs headless Chromium checks against a running server (`APP=http://localhost:45001`) using `playwright-core` (not a runtime dependency).

## Citing the original work

For publications about previous TermViz work, see [scholar.google.com/scholar?q=termviz+sundvall](https://scholar.google.com/scholar?q=termviz+sundvall).

TermViz is based on mostly publicly funded research and is free to use under the MIT licence below, except SNOMED CT examples which remain under SNOMED CT licence terms (the Nordic Ontoserver endpoint is a public HL7 terminology server, not a bulk extract).

1. Interactive Visualization and Navigation of Complex Terminology Systems, Exemplified by SNOMED CT. Sundvall E, Nyström M, Petersson H, Åhlfeldt H. *MIE 2006*, p. 851–856. [urn:nbn:se:liu:diva-38011](https://urn.kb.se/resolve?urn=urn:nbn:se:liu:diva-38011)
2. Methods and applications for visualization of SNOMED CT concept sets. Anne Randorff Højen, Erik Sundvall, Kirstine Rosenbeck Gøeg. [doi:10.4338/ACI-2013-09-RA-0071](https://doi.org/10.4338/ACI-2013-09-RA-0071)
3. Visualizing sets of SNOMED CT concepts to support consistent terminology implementation and reuse of clinical data. Anne Randorff Højen, Erik Sundvall, Kirstine Rosenbeck Gøeg. *Medinfo 2013*. [doi:10.3233/978-1-61499-289-9-1160](https://doi.org/10.3233/978-1-61499-289-9-1160)

Further context is in chapter 3.1 of Erik Sundvall’s thesis, [urn:nbn:se:liu:diva-87693](http://urn.kb.se/resolve?urn=urn:nbn:se:liu:diva-87693).

## Licence

MIT. Copyright (C) 2013 Erik Sundvall & Anne Randorff Rasmussen. (The 2026 additions build on that project.)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

D3 is ISC (Mike Bostock). ehrtslib is Apache-2.0 (Erik Sundvall), vendored at `public/vendor/ehrtslib-0.11.0-parser.min.js`. The bundled patient-summary files are from CKM template `1013.26.376`.
