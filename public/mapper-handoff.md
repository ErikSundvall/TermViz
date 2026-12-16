# Connecting the TermViz mapping bench to another application

This note is for a developer who has an application that already generates SNOMED CT mapping suggestions and wants to use the TermViz mapping bench as an extra visualiser and review tool.

The bench is a static web page. It runs entirely in the browser; there is no server component.

## Where the code is

- Formatted HTML version: <https://eriksundvall.github.io/TermViz/mapper-handoff.html>
- Repository: <https://github.com/ErikSundvall/TermViz> (MIT licence)
- Page: `termviz-mapper-test.html`, published at <https://eriksundvall.github.io/TermViz/termviz-mapper-test.html>
- Logic: `src/mapper.js`
- Snap2SNOMED reader and writer: `src/snap2snomed.js`
- Run it locally: `npm install`, then `npm run dev` (port 44731, open `/termviz-mapper-test.html`)

## Using it by hand

When opened directly with no query parameters or host window, the page opens on the International Patient Summary template with a sample set of suggestions.

- **Load template** takes an openEHR template (OPT, OET, web template JSON or ADL), as a file or from a URL.
- **Load mapping suggestions** takes a Snap2SNOMED CSV or TSV, as a file or from a URL. The columns are:

  | Column | Meaning |
  | --- | --- |
  | `source_code` | The source item. For an openEHR template this is the path, for example `openEHR-EHR-CLUSTER.medication.v1/items[at0071]`. |
  | `source_display` | A label for the source item. |
  | `target_code` | The suggested SNOMED CT concept id. |
  | `target_display` | The suggested concept's term. |
  | `relationship_type` | `TARGET_EQUIVALENT`, `TARGET_BROADER`, `TARGET_NARROWER` or `TARGET_INEXACT`. |

  Several rows can share one `source_code`.
- In the page you can accept (OK) or dismiss each suggestion and change its relationship, and add a concept from the graph. **Download map** saves the reviewed map as `snap2snomed-reviewed.csv`.

## Handing over a list from your application

There is no server API, and a POST cannot be used: the page is static, and GitHub Pages answers a POST with `405`. Use one of the two ways below, or load a file by hand.

When launched with `?map=`, `?template=`, or hosted inside another application (`window.open` / `<iframe>`), the bench skips loading the default International Patient Summary example and displays a **Loading…** indicator (after a brief delay) until the supplied template, map, or `termviz:load-map` message arrives.

### 1. A link: `?map=<url>`

```
https://eriksundvall.github.io/TermViz/termviz-mapper-test.html?map=https%3A%2F%2Fexample.org%2Fmy-map.csv
```

- The address is URL-encoded and must be `http` or `https`.
- The page skips loading the default IPS example, fetches the map with GET, and applies it like **Load mapping suggestions**. If the fetch fails, or the file is not a map, the reason is shown under the header.
- Optional `?template=<url>` loads a template from a URL in place of the International Patient Summary, like **Load template**. If it cannot be loaded, the page falls back to the International Patient Summary and skips the map.
- **CORS:** the map must be readable from another origin, so your server has to send `Access-Control-Allow-Origin`. GitHub Pages and raw.githubusercontent.com do. If you cannot send that header, use postMessage with the CSV text instead.
- Optional `?list=1` (or `?mode=list`) shows the map as a plain list; see below.
- Optional `?lang=sv` or `?lang=en` sets the UI and SNOMED CT lookup language (defaults to Swedish `sv`, using the Swedish SNOMED CT edition `45991000052106`; users can switch between `Svenska` and `English` at any time in the top bar, or the host can pass `lang: "sv" | "en"` on `termviz:load-map`).

### 2. postMessage

Open the bench in a popup or an iframe and send it a message. When hosted inside another window, the bench skips loading the default IPS example, stays in a loading state with the bottom tree pane hidden, and posts `{ type: "termviz:ready" }` to `window.opener` and `window.parent` as soon as it listens. A map that arrives earlier is queued until the page is ready.

| Message | Direction | Shape |
| --- | --- | --- |
| load a map from text | application → bench | `{ type: "termviz:load-map", csv: "<csv text>", lang?: "sv" \| "en" }` |
| load a map from a URL | application → bench | `{ type: "termviz:load-map", url: "https://…" }` (GET, needs CORS) |
| ready | bench → application | `{ type: "termviz:ready" }` |
| success | bench → application | `{ type: "termviz:map-loaded", attached: <n>, skipped: <n>, missing: [...], mode: "template" or "list" }` |
| failure | bench → application | `{ type: "termviz:map-error", message: "..." }` |

`attached` is the number of items that received suggestions, `skipped` the number of rows left out because their SNOMED CT code is inactive or unknown, and `missing` the source paths that are not in the loaded template. A `load-map` message may carry an `id`, which is echoed in the reply, and `listOnly: true` to force the list view. The reply goes to the sender, with the sender's origin as target. Other message types are ignored, and a message can only load a map.

```js
const origin = "https://eriksundvall.github.io";
const bench = window.open(`${origin}/TermViz/termviz-mapper-test.html`);

window.addEventListener("message", (event) => {
  if (event.source !== bench) return;
  const msg = event.data;
  if (msg?.type === "termviz:ready") {
    bench.postMessage({ type: "termviz:load-map", csv: mapAsCsvText }, origin);
  } else if (msg?.type === "termviz:map-loaded") {
    console.log(`Loaded ${msg.attached} items (${msg.mode})`);
  } else if (msg?.type === "termviz:map-error") {
    console.warn(msg.message);
  }
});
```

For an iframe, use `iframe.contentWindow` in place of `bench`.

## A list without an information model

Your data may be just a list of suggestions, with no template. The bench then shows the list itself in the lower panel, as a tree, and the SNOMED CT graph above still shows the suggested concepts. The review controls (OK, Dismiss, relationship) work on the list items. When opened from another application (via `iframe`, `window.open`, or `postMessage`) and there is only a single source node in the lower panel, that panel is hidden automatically so the SNOMED CT graph uses the full height.

A map handed over by your application (`?map=` or a `termviz:load-map` message) is shown as a list when any of these holds:

1. no template was supplied: no working `?template=`, and none loaded with **Load template**. This is the case even when every `source_code` is an openEHR path that exists in the default International Patient Summary template, so opening `termviz-mapper-test.html?map=<url>` shows the list, not IPS;
2. the caller asks for it: `?list=1`, `?mode=list` or `listOnly: true`, also when a template was supplied.

To match the map against a template, supply the template too: `?template=<url>&map=<url>`, or load the template with **Load template** first. If `?template=` cannot be loaded, the page falls back to the default template and does not load the map. A page opened directly without query parameters or a host window still shows the default International Patient Summary template with its sample suggestions.

The **Load mapping suggestions** dialog on the page is different: it attaches the map to the template currently shown, which may be the default IPS. It switches to a list only when the codes do not fit the template shown and no template was chosen explicitly.

If you supplied a template and the map does not match it, the page reports an error instead.

The tree is built from the `source_code` values. A slash-separated code such as `Vitals/Blood pressure/Systolic` gives a hierarchy. Any other code, such as `LAB-123`, is one item directly under the root. The label is `source_display` when there is one. The suggested concepts are listed under each item in the side list and drawn in the SNOMED CT graph. The tree starts turned once, as if **Rotate tree** had been pressed once (root at the left), and **Rotate tree** still works.

Loading a map with **Load mapping suggestions** that matches the template brings the template back, in the default orientation.
