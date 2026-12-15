# Prototyping: CDR KG explorer layout variants

Design prototypes (V1–V8) for showing openEHR composition instances, templates, and archetypes under the terminology hierarchy in TermViz. V8 is the latest target design.

- `index.html` lists all versions; `variants-overview.html` compares V1–V8 with screenshots and notes.
- V1–V4 are static mockups (`img/*.png` + notes). V5, V6, V7 (Swedish/English), and V8 (multilingual SV/EN) are single-file, offline-capable demos with D3 (and `d3-dag`, plus `ehrtslib` in V8) inlined.
- `subsets/` holds cached Swedish terminology subsets (ICD-10-SE, KVÅ, ATC, NPU) used by V8.

All patient data is synthetic or fictitious (Eva Holmgren, Lars Nyström, encounters/templates marked `*`, and "Syntetisk nn" / "Synthetic nn" patients). Vite copies `public/` into `dist/` verbatim under `prototyping/`.
