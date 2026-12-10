// Headless-Chrome check of the ?map=, ?template= and postMessage hand-over.
// Needs a running dev server (default http://localhost:45001, override with APP)
// and playwright-core (set PLAYWRIGHT_CORE to its folder if it is not installed here).
import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const APP = process.env.APP || "http://localhost:45001";
const SHOT = process.env.SHOT || "";

const ONE_ROW = [
  "source_code,source_display,target_code,target_display,relationship_type",
  "openEHR-EHR-CLUSTER.medication.v1/items[at0071],Form,736542009,Pharmaceutical dose form (dose form),TARGET_EQUIVALENT",
  "",
].join("\n");

const HEADER = "source_code,source_display,target_code,target_display,relationship_type";
// A plain list: local codes, no information model.
const LIST_FLAT = [HEADER,
  "LAB-123,Systolic blood pressure,271649006,Systolic blood pressure (observable entity),TARGET_EQUIVALENT",
  "LAB-124,Diastolic blood pressure,271650006,Diastolic blood pressure (observable entity),TARGET_EQUIVALENT",
  "LAB-124,Diastolic blood pressure,364090009,Blood pressure (observable entity),TARGET_BROADER",
  ""].join("\n");
// A list with a slash hierarchy that is not openEHR.
const LIST_HIER = [HEADER,
  "Vitals/Blood pressure/Systolic,Systolic,271649006,Systolic blood pressure (observable entity),TARGET_EQUIVALENT",
  "Vitals/Blood pressure/Diastolic,Diastolic,271650006,Diastolic blood pressure (observable entity),TARGET_EQUIVALENT",
  "Vitals/Body temperature,Body temperature,386725007,Body temperature (observable entity),TARGET_EQUIVALENT",
  ""].join("\n");
// openEHR paths, but not in the default IPS template.
const NO_MATCH = [HEADER,
  "openEHR-EHR-OBSERVATION.not_in_ips.v1/data[at0001]/events[at0002]/data[at0003]/items[at0004],Pulse,78564009,Pulse rate (observable entity),TARGET_EQUIVALENT",
  ""].join("\n");

// Other origins: 45002 allows CORS and hosts the map, the host page and the iframe host; 45003 does not allow CORS.
function serve(port, cors) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const headers = { "content-type": "text/plain" };
      if (cors) headers["access-control-allow-origin"] = "*";
      if (req.url.startsWith("/one.csv")) { res.writeHead(200, headers); res.end(ONE_ROW); return; }
      if (req.url.startsWith("/list.csv")) { res.writeHead(200, headers); res.end(LIST_FLAT); return; }
      if (req.url.startsWith("/hier.csv")) { res.writeHead(200, headers); res.end(LIST_HIER); return; }
      if (req.url.startsWith("/nomatch.csv")) { res.writeHead(200, headers); res.end(NO_MATCH); return; }
      if (req.url.startsWith("/bad.csv")) { res.writeHead(200, headers); res.end("<html>not a map</html>"); return; }
      if (req.url.startsWith("/host.html")) { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html><title>host</title>"); return; }
      res.writeHead(404, headers); res.end("nope");
    });
    server.listen(port, () => resolve(server));
  });
}

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
}

const suggestionCount = (page) => page.evaluate(() => {
  const text = document.querySelector("#stats")?.textContent || "";
  return Number(/(\d+)\s*(?:mapping suggestion|mappningsförslag)/.exec(text)?.[1] ?? -1);
});

const cors = await serve(45002, true);
const noCors = await serve(45003, false);
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });

async function open(url, lang = "en") {
  const target = new URL(url);
  if (lang && !target.searchParams.has("lang")) target.searchParams.set("lang", lang);
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(target.toString());
  return { page, errors };
}
const settle = (page) => page.waitForFunction(() => /\d+\s*mapping suggestion/.test(document.querySelector("#stats")?.textContent || ""), null, { timeout: 30000 });
const settleSv = (page) => page.waitForFunction(() => /\d+\s*mappningsförslag/.test(document.querySelector("#stats")?.textContent || ""), null, { timeout: 30000 });

try {
  // Baseline: the default map.
  {
    const { page } = await open(`${APP}/termviz-mapper-test.html`);
    await settle(page);
    const n = await suggestionCount(page);
    check("baseline: default map loads", n > 1, `suggestions=${n}`);
    const baseTpl = await page.locator("#templateNow").innerText().catch(() => "");
    check("baseline: page without query shows IPS (not a list)", /International/.test(baseTpl) && !/Mapping suggestion list/.test(baseTpl), baseTpl);
    const href = await page.locator("#handoffDocs").getAttribute("href").catch(() => null);
    check("header link to the developer guide", /mapper-handoff\.md$/.test(href || "") && /Connecting from another application/.test(await page.locator("#handoffDocs").innerText()), href);
    const doc = await page.evaluate(async (h) => (await fetch(h)).ok, href);
    check("developer guide is served", doc === true);
    await page.close();
  }

  // 1. ?map= with the bundled map (same origin, relative path), no template: Erik's case.
  // The codes are IPS openEHR paths, yet without ?template= the map is shown as a list, rotated once.
  {
    const { page, errors } = await open(`${APP}/termviz-mapper-test.html?map=${encodeURIComponent("/maps/ips-snap2snomed.csv")}`);
    await settle(page);
    await page.waitForFunction(() => !document.querySelector("#handoff")?.textContent.includes("Loading"), null, { timeout: 30000 });
    await page.waitForFunction(() => /Mapping suggestion list/.test(document.querySelector("#templateNow")?.textContent || ""), null, { timeout: 30000 }).catch(() => {});
    const n = await suggestionCount(page);
    const msg = await page.locator("#handoff").innerText().catch(() => "");
    const tpl = await page.locator("#templateNow").innerText().catch(() => "");
    const label = (await page.locator("#treeSide").getAttribute("aria-label")) || "";
    check("?map= bundled ips-snap2snomed.csv, no template: loads", n > 1 && !/could not/.test(msg), `suggestions=${n} note="${msg}"`);
    check("?map= bundled ips-snap2snomed.csv, no template: shown as 'Mapping suggestion list'", /Mapping suggestion list/.test(tpl) && !/International/.test(tpl), tpl);
    check("?map= bundled ips-snap2snomed.csv, no template: root at the left", /Root is at the left/.test(label), label);
    check("?map= no page errors", errors.length === 0, errors.join("|"));
    if (SHOT) await page.screenshot({ path: SHOT });
    await page.close();
  }

  // 1a. ?template= (IPS) + the same CSV still matches the template
  {
    const url = `${APP}/termviz-mapper-test.html?template=${encodeURIComponent("/models/International_Patient_Summary.opt")}&map=${encodeURIComponent("/maps/ips-snap2snomed.csv")}`;
    const { page, errors } = await open(url);
    await settle(page);
    await page.waitForFunction(() => !document.querySelector("#handoff")?.textContent.includes("Loading"), null, { timeout: 30000 });
    const n = await suggestionCount(page);
    const tpl = await page.locator("#templateNow").innerText().catch(() => "");
    const label = (await page.locator("#treeSide").getAttribute("aria-label")) || "";
    check("?template= + bundled ips CSV: still shows IPS", n > 1 && /International/.test(tpl) && /Root is at the bottom/.test(label) && errors.length === 0, `suggestions=${n} ${tpl} / ${label}`);
    await page.close();
  }

  // 1a2. Manual "Load mapping suggestions" on the normally opened page attaches to IPS (no list)
  {
    const { page, errors } = await open(`${APP}/termviz-mapper-test.html`);
    await settle(page);
    await page.locator("#loadMap").click();
    await page.locator("#mapUrl").fill(`${APP}/maps/ips-snap2snomed.csv`);
    await page.locator("#mapGo").click();
    await page.waitForFunction(() => !document.querySelector("#mapDialog")?.open, null, { timeout: 45000 }).catch(() => {});
    const tpl = await page.locator("#templateNow").innerText().catch(() => "");
    const label = (await page.locator("#treeSide").getAttribute("aria-label")) || "";
    check("manual Load mapping suggestions on default IPS: stays on IPS", /International/.test(tpl) && /Root is at the bottom/.test(label) && errors.length === 0, `${tpl} / ${label}`);
    await page.close();
  }

  // 1b. ?map= absolute cross-origin URL with CORS -> exactly one suggestion
  {
    const { page } = await open(`${APP}/termviz-mapper-test.html?map=${encodeURIComponent("http://localhost:45002/one.csv")}`);
    await page.waitForFunction(() => /\b1 mapping suggestion\b/.test(document.querySelector("#stats")?.textContent || ""), null, { timeout: 30000 }).catch(() => {});
    const n = await suggestionCount(page);
    check("?map= cross-origin URL with CORS", n === 1, `suggestions=${n}`);
    await page.close();
  }

  // 1c. ?map= error cases
  for (const [name, map, expect] of [
    ["?map= server without CORS shows error", "http://localhost:45003/one.csv", /CORS/],
    ["?map= HTTP 404 shows error", "http://localhost:45002/missing.csv", /404/],
    ["?map= not a map shows error", "http://localhost:45002/bad.csv", /Not a valid Snap2SNOMED map/],
    ["?map= non-http scheme shows error", "javascript:alert(1)", /Only http/],
  ]) {
    const { page } = await open(`${APP}/termviz-mapper-test.html?map=${encodeURIComponent(map)}`);
    await page.waitForFunction(() => document.querySelector("#handoff") && !document.querySelector("#handoff").hidden && /could not be loaded/.test(document.querySelector("#handoff").textContent), null, { timeout: 30000 }).catch(() => {});
    const msg = await page.locator("#handoff").innerText().catch(() => "");
    check(name, expect.test(msg), `"${msg}"`);
    await page.close();
  }

  // 1d. ?template= with a bad URL falls back to IPS and shows an error
  {
    const { page } = await open(`${APP}/termviz-mapper-test.html?template=${encodeURIComponent("http://localhost:45002/bad.csv")}`);
    await page.waitForFunction(() => /could not be loaded/.test(document.querySelector("#handoff")?.textContent || ""), null, { timeout: 30000 }).catch(() => {});
    const msg = await page.locator("#handoff").innerText().catch(() => "");
    await settle(page);
    check("?template= bad URL shows error, IPS still loads", /\?template=/.test(msg) && (await suggestionCount(page)) > 1, `"${msg}"`);
    await page.close();
  }

  // 1e. ?template= (valid OPT) together with ?map=
  {
    const url = `${APP}/termviz-mapper-test.html?template=${encodeURIComponent("/models/International_Patient_Summary.opt")}&map=${encodeURIComponent("http://localhost:45002/one.csv")}`;
    const { page, errors } = await open(url);
    await page.waitForFunction(() => /\b1 mapping suggestion\b/.test(document.querySelector("#stats")?.textContent || ""), null, { timeout: 45000 }).catch(() => {});
    const n = await suggestionCount(page);
    const msg = await page.locator("#handoff").innerText().catch(() => "");
    check("?template= + ?map= together", n === 1 && !/could not/.test(msg) && errors.length === 0, `suggestions=${n} note="${msg}" errors=${errors.join("|")}`);
    await page.close();
  }

  // 1f. List-only input: no template, no openEHR paths
  const treeInfo = (page) => page.evaluate(() => ({
    label: document.querySelector("#treeSide")?.getAttribute("aria-label") || "",
    template: document.querySelector("#templateNow")?.textContent || "",
    tree: document.querySelector("#treeSvg")?.textContent || "",
    graph: document.querySelector("#snomedPane")?.textContent || "",
    nodes: document.querySelectorAll("#treeSvg .tpl-node").length,
    guesses: document.querySelectorAll("article.guess").length,
  }));
  const listReady = (page) => page.waitForFunction(() => /Mapping suggestion list/.test(document.querySelector("#templateNow")?.textContent || "") && document.querySelectorAll("article.guess").length > 0, null, { timeout: 45000 }).catch(() => {});
  {
    const { page, errors } = await open(`${APP}/termviz-mapper-test.html?map=${encodeURIComponent("http://localhost:45002/list.csv")}`);
    await listReady(page);
    const info = await treeInfo(page);
    check("list via ?map=: template bar names the list", /Mapping suggestion list \(2 sources\)/.test(info.template), info.template);
    check("list via ?map=: lower tree shows the sources", /Systolic blood pressure/.test(info.tree) && /Diastolic blood pressure/.test(info.tree) && info.nodes === 3, `nodes=${info.nodes}`);
    check("list via ?map=: starts rotated once (root at the left)", /Root is at the left/.test(info.label), info.label);
    check("list via ?map=: SNOMED graph shows the targets", /Systolic blood pressure/.test(info.graph) && /Blood pressure/.test(info.graph));
    check("list via ?map=: review rows for each suggestion", info.guesses === 3, `guesses=${info.guesses}`);
    // review still works: Dismiss one suggestion
    await page.locator("article.guess").first().getByText("Dismiss", { exact: true }).click();
    await page.waitForTimeout(300);
    check("list via ?map=: Dismiss works on a list item", (await page.locator("article.guess.is-dismissed").count()) >= 1);
    await page.locator("#treeSide").click();
    check("list: Rotate tree still works afterwards (left -> top)", /Root is at the top/.test((await treeInfo(page)).label));
    check("list: no page errors", errors.length === 0, errors.join("|"));
    if (SHOT) await page.screenshot({ path: SHOT.replace(/[^/]+$/, "list-tree.png"), clip: undefined }).catch(() => {});
    await page.close();
  }
  {
    // screenshot with the initial orientation
    const { page } = await open(`${APP}/termviz-mapper-test.html?map=${encodeURIComponent("http://localhost:45002/hier.csv")}`);
    await listReady(page);
    const info = await treeInfo(page);
    check("hierarchical list: slash hierarchy becomes the tree", info.nodes === 6 && /Blood pressure/.test(info.tree) && /Vitals/.test(info.tree) && /Root is at the left/.test(info.label), `nodes=${info.nodes} ${info.label}`);
    if (SHOT) await page.screenshot({ path: SHOT.replace(/[^/]+$/, "list-tree.png") });
    await page.close();
  }
  {
    const { page } = await open(`${APP}/termviz-mapper-test.html?map=${encodeURIComponent("http://localhost:45002/nomatch.csv")}`);
    await listReady(page);
    const info = await treeInfo(page);
    check("openEHR paths that match nothing in IPS: shown as a list", /Mapping suggestion list/.test(info.template) && /Root is at the left/.test(info.label), `${info.template} / ${info.label}`);
    await page.close();
  }
  {
    const { page } = await open(`${APP}/termviz-mapper-test.html?list=1&map=${encodeURIComponent("http://localhost:45002/one.csv")}`);
    await listReady(page);
    const info = await treeInfo(page);
    check("?list=1 forces a list even for an IPS path", /Mapping suggestion list/.test(info.template) && /Root is at the left/.test(info.label), info.template);
    await page.close();
  }
  {
    const url = `${APP}/termviz-mapper-test.html?template=${encodeURIComponent("/models/International_Patient_Summary.opt")}&map=${encodeURIComponent("http://localhost:45002/list.csv")}`;
    const { page } = await open(url);
    await page.waitForFunction(() => /could not be loaded/.test(document.querySelector("#handoff")?.textContent || ""), null, { timeout: 45000 }).catch(() => {});
    const msg = await page.locator("#handoff").innerText().catch(() => "");
    const info = await treeInfo(page);
    check("template supplied + non-matching list: error, not a list", /None of the source paths/.test(msg) && /International/.test(info.template) && /Root is at the bottom/.test(info.label), `"${msg}" ${info.label}`);
    await page.close();
  }
  {
    const { page } = await open(`${APP}/termviz-mapper-test.html`);
    await settle(page);
    check("template mode starts with the default orientation (root at the bottom)", /Root is at the bottom/.test((await treeInfo(page)).label));
    await page.close();
  }

  // 2. postMessage from a host page on another origin (popup-like: page opened in an iframe)
  {
    const host = await browser.newPage();
    await host.goto("http://localhost:45002/host.html");
    await host.evaluate((app) => {
      window.inbox = [];
      window.addEventListener("message", (e) => window.inbox.push({ origin: e.origin, data: e.data }));
      const frame = document.createElement("iframe");
      frame.id = "tv";
      frame.style.cssText = "width:1400px;height:800px";
      frame.src = `${app}/termviz-mapper-test.html?lang=en`;
      document.body.append(frame);
    }, APP);
    const wait = (type, from = 0) => host.waitForFunction(([t, f]) => window.inbox.slice(f).some((m) => m.data?.type === t), [type, from], { timeout: 45000 });
    const send = (msg) => host.evaluate((m) => document.querySelector("#tv").contentWindow.postMessage(m, "*"), msg);
    const last = (type) => host.evaluate((t) => [...window.inbox].reverse().find((m) => m.data?.type === t), type);

    await wait("termviz:ready");
    const ready = await last("termviz:ready");
    check("iframe: termviz:ready posted to parent", ready?.origin === new URL(APP).origin, JSON.stringify(ready));

    // sent immediately, possibly before the model is ready: must be queued
    let from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", csv: ONE_ROW, id: 7 });
    await wait("termviz:map-loaded", from);
    const loaded = (await last("termviz:map-loaded")).data;
    check("postMessage csv -> map-loaded reply", loaded.attached === 1 && loaded.mode === "list" && Array.isArray(loaded.missing) && typeof loaded.skipped === "number" && loaded.id === 7, JSON.stringify(loaded));
    const inner = host.frames().find((f) => f.url().includes("termviz-mapper-test"));
    const n = await inner.evaluate(() => Number(/(\d+)\s*mapping suggestion/.exec(document.querySelector("#stats").textContent)?.[1]));
    check("postMessage csv applied in the page", n === 1, `suggestions=${n}`);

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", url: "http://localhost:45002/one.csv" });
    await wait("termviz:map-loaded", from);
    check("postMessage url -> map-loaded reply", (await last("termviz:map-loaded")).data.attached === 1);

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", csv: "this,is,not\na map" });
    await wait("termviz:map-error", from);
    const bad = (await last("termviz:map-error")).data;
    check("postMessage bad csv -> map-error reply", /Not a valid Snap2SNOMED map/.test(bad.message), bad.message);

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", url: "http://localhost:45003/one.csv" });
    await wait("termviz:map-error", from);
    check("postMessage url without CORS -> map-error reply", /CORS/.test((await last("termviz:map-error")).data.message));

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", url: "file:///etc/passwd" });
    await wait("termviz:map-error", from);
    check("postMessage non-http url -> map-error reply", /Only http/.test((await last("termviz:map-error")).data.message));

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", csv: LIST_FLAT });
    await wait("termviz:map-loaded", from);
    const listReply = (await last("termviz:map-loaded")).data;
    const listInfo = await inner.evaluate(() => ({
      label: document.querySelector("#treeSide")?.getAttribute("aria-label") || "",
      template: document.querySelector("#templateNow")?.textContent || "",
      nodes: document.querySelectorAll("#treeSvg .tpl-node").length,
    }));
    check("postMessage list csv -> shown as list, rotated once", listReply.mode === "list" && listReply.attached === 2 && /Mapping suggestion list/.test(listInfo.template) && /Root is at the left/.test(listInfo.label) && listInfo.nodes === 3, JSON.stringify({ listReply, listInfo }));

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", csv: ONE_ROW });
    await wait("termviz:map-loaded", from);
    const backInfo = await inner.evaluate(() => ({
      label: document.querySelector("#treeSide")?.getAttribute("aria-label") || "",
      template: document.querySelector("#templateNow")?.textContent || "",
    }));
    check("postMessage IPS-path map, no template -> shown as a list, rotated once", (await last("termviz:map-loaded")).data.mode === "list" && /Mapping suggestion list/.test(backInfo.template) && /Root is at the left/.test(backInfo.label), JSON.stringify(backInfo));

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "termviz:load-map", csv: ONE_ROW, listOnly: true });
    await wait("termviz:map-loaded", from);
    const forced = (await last("termviz:map-loaded")).data;
    check("postMessage listOnly:true forces a list", forced.mode === "list", JSON.stringify(forced));

    from = await host.evaluate(() => window.inbox.length);
    await send({ type: "something-else", csv: ONE_ROW });
    await send({ type: "termviz:load-map", csv: ONE_ROW, id: "after" });
    await wait("termviz:map-loaded", from);
    const after = await host.evaluate((f) => window.inbox.slice(f).map((m) => m.data?.type), from);
    check("unknown message type ignored (no reply)", after.length === 1 && after[0] === "termviz:map-loaded", JSON.stringify(after));
    await host.close();
  }

  // 2b. postMessage into a page opened with ?template=: matched against that template
  {
    const host = await browser.newPage();
    await host.goto("http://localhost:45002/host.html");
    await host.evaluate((app) => {
      window.inbox = [];
      window.addEventListener("message", (e) => window.inbox.push({ origin: e.origin, data: e.data }));
      const frame = document.createElement("iframe");
      frame.id = "tv";
      frame.style.cssText = "width:1400px;height:800px";
      frame.src = `${app}/termviz-mapper-test.html?lang=en&template=${encodeURIComponent("/models/International_Patient_Summary.opt")}`;
      document.body.append(frame);
    }, APP);
    await host.waitForFunction(() => window.inbox.some((m) => m.data?.type === "termviz:ready"), null, { timeout: 45000 });
    await host.evaluate((csv) => document.querySelector("#tv").contentWindow.postMessage({ type: "termviz:load-map", csv }, "*"), ONE_ROW);
    await host.waitForFunction(() => window.inbox.some((m) => m.data?.type === "termviz:map-loaded"), null, { timeout: 60000 });
    const reply = await host.evaluate(() => window.inbox.find((m) => m.data?.type === "termviz:map-loaded").data);
    const inner = host.frames().find((f) => f.url().includes("termviz-mapper-test"));
    const tpl = await inner.evaluate(() => document.querySelector("#templateNow")?.textContent || "");
    check("postMessage into a page opened with ?template= -> template mode, IPS", reply.mode === "template" && /International/.test(tpl), JSON.stringify({ reply, tpl }));
    await host.close();
  }

  // 3. Message queued before the model is ready (opened in a popup by a host)
  {
    const host = await browser.newPage();
    await host.goto("http://localhost:45002/host.html");
    const reply = await host.evaluate((app) => new Promise((resolve) => {
      const popup = window.open(`${app}/termviz-mapper-test.html?lang=en`);
      // Do not wait for termviz:ready: send straight away, repeatedly, until the first reply.
      window.addEventListener("message", (e) => { if (/map-/.test(e.data?.type || "")) resolve(e.data); });
      let sent = false;
      window.addEventListener("message", (e) => {
        if (e.data?.type === "termviz:ready" && !sent) {
          sent = true;
          popup.postMessage({ type: "termviz:load-map", csv: "x" }, "*"); // queued before model is ready
        }
      });
    }), APP);
    check("popup: ready then early message gets a reply", reply.type === "termviz:map-error" || reply.type === "termviz:map-loaded", JSON.stringify(reply));
    await host.close();
  }

  // 4. Default Swedish UI and live Svenska <-> English toggle
  {
    const { page, errors } = await open(`${APP}/termviz-mapper-test.html`, null);
    await settleSv(page);
    await page.waitForFunction(() => /läkemedelsprodukt/i.test(document.querySelector("#snomedSvg")?.textContent || ""), null, { timeout: 30000 });
    const svInfo = await page.evaluate(() => {
      const svBtn = document.querySelector('.lang-tog[data-lang="sv"]');
      return {
        lang: document.documentElement.lang,
        loadBtn: document.querySelector("#loadTemplate")?.textContent?.trim() || "",
        tplLabel: document.querySelector('[data-i18n="templateHeading"]')?.textContent?.trim() || "",
        tpl: document.querySelector("#templateNow")?.textContent || "",
        svActive: (svBtn?.classList.contains("is-on") && svBtn?.getAttribute("aria-pressed") === "true") || false,
        svgText: document.querySelector("#snomedSvg")?.textContent || "",
      };
    });
    check(
      "default Swedish UI and bundled Swedish SNOMED labels",
      svInfo.lang === "sv"
        && /Läs in mall/.test(svInfo.loadBtn)
        && svInfo.tplLabel === "Mall"
        && /International Patient Summary/.test(svInfo.tpl)
        && svInfo.svActive
        && /Snomed\s*CT-begrepp/i.test(svInfo.svgText)
        && /läkemedelsprodukt/i.test(svInfo.svgText)
        && /hjärtfrekvens i vila/i.test(svInfo.svgText)
        && errors.length === 0,
      JSON.stringify({ lang: svInfo.lang, loadBtn: svInfo.loadBtn, tplLabel: svInfo.tplLabel, tpl: svInfo.tpl, svActive: svInfo.svActive, errors }),
    );

    await page.click('.lang-tog[data-lang="en"]');
    await settle(page);
    await page.waitForFunction(() => /Medicinal product/i.test(document.querySelector("#snomedSvg")?.textContent || ""), null, { timeout: 30000 });
    const enInfo = await page.evaluate(() => {
      const enBtn = document.querySelector('.lang-tog[data-lang="en"]');
      return {
        lang: document.documentElement.lang,
        loadBtn: document.querySelector("#loadTemplate")?.textContent?.trim() || "",
        enActive: (enBtn?.classList.contains("is-on") && enBtn?.getAttribute("aria-pressed") === "true") || false,
        svgText: document.querySelector("#snomedSvg")?.textContent || "",
      };
    });
    check(
      "live toggle to English updates UI and SNOMED graph labels",
      enInfo.lang === "en" && /Load template/.test(enInfo.loadBtn) && enInfo.enActive && /Medicinal product/i.test(enInfo.svgText) && /SNOMED\s*CT\s*Concept/i.test(enInfo.svgText),
      JSON.stringify({ lang: enInfo.lang, loadBtn: enInfo.loadBtn, enActive: enInfo.enActive }),
    );

    await page.click('.lang-tog[data-lang="sv"]');
    await settleSv(page);
    await page.waitForFunction(() => /läkemedelsprodukt/i.test(document.querySelector("#snomedSvg")?.textContent || ""), null, { timeout: 30000 });
    check("live toggle back to Swedish restores Swedish graph labels", await page.evaluate(() => document.documentElement.lang === "sv"));
    await page.close();
  }

  // 5. Hosted MAPLE depression popup: live Ontoserver Swedish lookup, single-node pane hiding, and dynamic 2-node restore
  {
    const MAPLE_DEP = [
      HEADER,
      "F32-P,Depressiv episod,871840004,Depressive episode,TARGET_EQUIVALENT",
      "F32-P,Depressiv episod,35489007,Depressive disorder,TARGET_EQUIVALENT",
      "F32-P,Depressiv episod,370143000,Major depressive disorder,TARGET_NARROWER",
      "F32-P,Depressiv episod,394924000,Depressive symptoms,TARGET_BROADER",
      "",
    ].join("\n");

    const host = await browser.newPage();
    await host.goto("http://localhost:45002/host.html");
    const [popup] = await Promise.all([
      host.waitForEvent("popup"),
      host.evaluate((app) => {
        window.inbox = [];
        window.addEventListener("message", (e) => window.inbox.push({ origin: e.origin, data: e.data }));
        window._tvPopup = window.open(`${app}/termviz-mapper-test.html`);
      }, APP),
    ]);
    await popup.setViewportSize({ width: 1500, height: 900 });
    await host.waitForFunction(() => window.inbox.some((m) => m.data?.type === "termviz:ready"), null, { timeout: 45000 });

    let from = await host.evaluate(() => window.inbox.length);
    await host.evaluate((csv) => window._tvPopup.postMessage({ type: "termviz:load-map", csv, listOnly: true }, "*"), MAPLE_DEP);
    await host.waitForFunction((f) => window.inbox.slice(f).some((m) => m.data?.type === "termviz:map-loaded"), from, { timeout: 45000 });

    await popup.waitForFunction(() => {
      const svg = document.querySelector("#snomedSvg")?.textContent || "";
      return /depressiv episod/i.test(svg) && /depression/i.test(svg) && /kliniskt fynd/i.test(svg);
    }, null, { timeout: 60000 });

    const svPopupInfo = await popup.evaluate(() => {
      const bench = document.querySelector("#bench");
      const paneTree = document.querySelector(".pane-tree");
      const splitter = document.querySelector("#splitter");
      const snomedPane = document.querySelector("#snomedPane");
      return {
        lang: document.documentElement.lang,
        treeHidden: bench?.classList.contains("is-tree-hidden") || false,
        paneTreeHeight: paneTree?.offsetHeight ?? -1,
        splitterHeight: splitter?.offsetHeight ?? -1,
        snomedRatio: snomedPane ? snomedPane.getBoundingClientRect().height / window.innerHeight : 0,
        svgText: document.querySelector("#snomedSvg")?.textContent || "",
        paneText: snomedPane?.textContent || "",
      };
    });
    check(
      "hosted 1-node MAPLE popup hides bottom pane and renders live Swedish SNOMED terms",
      svPopupInfo.lang === "sv"
        && svPopupInfo.treeHidden
        && svPopupInfo.paneTreeHeight === 0
        && svPopupInfo.splitterHeight === 0
        && svPopupInfo.snomedRatio > 0.85
        && /depressiv episod/i.test(svPopupInfo.svgText)
        && /depression/i.test(svPopupInfo.svgText)
        && /egentlig depression/i.test(svPopupInfo.svgText)
        && /symtom på\s*depression/i.test(svPopupInfo.svgText)
        && /kliniskt fynd/i.test(svPopupInfo.svgText),
      JSON.stringify({
        treeHidden: svPopupInfo.treeHidden,
        paneTreeHeight: svPopupInfo.paneTreeHeight,
        splitterHeight: svPopupInfo.splitterHeight,
        snomedRatio: Number(svPopupInfo.snomedRatio.toFixed(3)),
      }),
    );

    await popup.click('.lang-tog[data-lang="en"]');
    await popup.waitForFunction(() => {
      const svg = document.querySelector("#snomedSvg")?.textContent || "";
      return /Depressive episode/i.test(svg) && /Depressive disorder/i.test(svg);
    }, null, { timeout: 60000 });
    check(
      "hosted popup toggle to English switches live Ontoserver terms to English",
      await popup.evaluate(() => document.documentElement.lang === "en" && /Depressive episode/i.test(document.querySelector("#snomedSvg")?.textContent || "")),
    );

    from = await host.evaluate(() => window.inbox.length);
    await host.evaluate((csv) => window._tvPopup.postMessage({ type: "termviz:load-map", csv }, "*"), LIST_FLAT);
    await host.waitForFunction((f) => window.inbox.slice(f).some((m) => m.data?.type === "termviz:map-loaded"), from, { timeout: 45000 });
    await popup.waitForFunction(() => !document.querySelector("#bench")?.classList.contains("is-tree-hidden"), null, { timeout: 15000 });
    const multiInfo = await popup.evaluate(() => ({
      treeHidden: document.querySelector("#bench")?.classList.contains("is-tree-hidden") ?? true,
      paneTreeHeight: document.querySelector(".pane-tree")?.offsetHeight ?? 0,
      splitterHeight: document.querySelector("#splitter")?.offsetHeight ?? 0,
    }));
    check(
      "hosted popup shows bottom pane again when switching to 2-source list",
      !multiInfo.treeHidden && multiInfo.paneTreeHeight > 50 && multiInfo.splitterHeight > 0,
      JSON.stringify(multiInfo),
    );

    from = await host.evaluate(() => window.inbox.length);
    await host.evaluate((csv) => window._tvPopup.postMessage({ type: "termviz:load-map", csv }, "*"), ONE_ROW);
    await host.waitForFunction((f) => window.inbox.slice(f).some((m) => m.data?.type === "termviz:map-loaded"), from, { timeout: 45000 });
    await popup.waitForFunction(() => document.querySelector("#bench")?.classList.contains("is-tree-hidden"), null, { timeout: 15000 });
    check(
      "hosted popup hides bottom pane again when switching back to 1-source row",
      await popup.evaluate(() => (document.querySelector("#bench")?.classList.contains("is-tree-hidden") || false) && (document.querySelector(".pane-tree")?.offsetHeight ?? -1) === 0),
    );

    await popup.close();
    await host.close();
  }

  // 6. Standalone tab with 1-node map keeps bottom pane visible
  {
    const { page, errors } = await open(`${APP}/termviz-mapper-test.html?map=${encodeURIComponent("http://localhost:45002/one.csv")}`, null);
    await page.waitForFunction(() => /Mappningsförslagslista \(1 källa\)/.test(document.querySelector("#templateNow")?.textContent || ""), null, { timeout: 45000 });
    const info = await page.evaluate(() => ({
      tpl: document.querySelector("#templateNow")?.textContent || "",
      treeHidden: document.querySelector("#bench")?.classList.contains("is-tree-hidden") ?? true,
      paneTreeHeight: document.querySelector(".pane-tree")?.offsetHeight ?? 0,
      nodes: document.querySelectorAll("#treeSvg .tpl-node").length,
    }));
    check(
      "standalone tab with 1-node map keeps bottom pane visible",
      !info.treeHidden && info.paneTreeHeight > 50 && info.nodes >= 1 && info.nodes <= 3 && errors.length === 0,
      JSON.stringify({ ...info, errors }),
    );
    await page.close();
  }

  // 7. Draggable sidebar width handle and middle ellipsis on long expression names
  {
    const EDD_MAP = [
      HEADER,
      "EDD-US,Beräknad förlossning enligt ultraljud,738070007,förlossningsdatum beräknat genom prenatal ultraljudsundersökning,TARGET_INEXACT",
      "EDD-US,Beräknad förlossning enligt ultraljud,161714006,beräknat förlossningsdatum,TARGET_INEXACT",
      "EDD-US,Beräknad förlossning enligt ultraljud,289206005,beräknat förlossningsdatum efter senaste menstruation,TARGET_INEXACT",
      "",
    ].join("\n");

    const host = await browser.newPage();
    await host.goto("http://localhost:45002/host.html");
    const [popup] = await Promise.all([
      host.waitForEvent("popup"),
      host.evaluate((app) => {
        window.inbox = [];
        window.addEventListener("message", (e) => window.inbox.push({ origin: e.origin, data: e.data }));
        window._tvPopup = window.open(`${app}/termviz-mapper-test.html`);
      }, APP),
    ]);
    await popup.setViewportSize({ width: 1200, height: 800 });
    await host.waitForFunction(() => window.inbox.some((m) => m.data?.type === "termviz:ready"), null, { timeout: 45000 });

    const from = await host.evaluate(() => window.inbox.length);
    await host.evaluate((csv) => window._tvPopup.postMessage({ type: "termviz:load-map", csv, listOnly: true }, "*"), EDD_MAP);
    await host.waitForFunction((f) => window.inbox.slice(f).some((m) => m.data?.type === "termviz:map-loaded"), from, { timeout: 45000 });

    await popup.waitForFunction(() => {
      const terms = [...document.querySelectorAll('#detail a.term[data-mid-fitted="1"]')];
      if (terms.length !== 3) return false;
      const fulls = terms.map((el) => el.dataset.fullText || "");
      return fulls.some((t) => /ultraljud/i.test(t)) && fulls.some((t) => /menstruation/i.test(t));
    }, null, { timeout: 60000 });
    await popup.waitForTimeout(250);

    if (SHOT) {
      await popup.screenshot({ path: SHOT });
    }

    const initialInfo = await popup.evaluate(() => {
      const splitter = document.querySelector("#shelfSplitter");
      const grip = document.querySelector(".shelf-splitter-grip");
      const shelf = document.querySelector("#detailShelf");
      const terms = [...document.querySelectorAll("#detail a.term")].map((el) => ({
        text: el.textContent || "",
        full: el.dataset.fullText || "",
        title: el.getAttribute("title") || "",
        truncated: el.dataset.midTruncated === "1",
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        code: el.closest(".guess")?.dataset.code || "",
      }));
      const sBox = splitter?.getBoundingClientRect();
      const gBox = grip?.getBoundingClientRect();
      const lcpShadow = document.querySelector("#snomedSvg .is-lcp .force-label.shadow");
      const lcpInk = document.querySelector("#snomedSvg .is-lcp .force-label.ink");
      const shadowStyle = lcpShadow ? getComputedStyle(lcpShadow) : null;
      const inkStyle = lcpInk ? getComputedStyle(lcpInk) : null;
      const shadowBox = lcpShadow?.getBoundingClientRect();
      const inkBox = lcpInk?.getBoundingClientRect();
      return {
        splitterVisible: Boolean(sBox && sBox.width > 0 && sBox.height > 100),
        gripVisible: Boolean(gBox && gBox.width >= 10 && gBox.height >= 30),
        splitterCenterX: sBox ? sBox.left + sBox.width / 2 : 0,
        splitterCenterY: sBox ? sBox.top + sBox.height / 2 : 0,
        shelfWidth: Math.round(shelf?.getBoundingClientRect().width || 0),
        terms,
        lcp: lcpShadow && lcpInk
          ? {
              shadowFont: `${shadowStyle.fontSize}/${shadowStyle.fontWeight}`,
              inkFont: `${inkStyle.fontSize}/${inkStyle.fontWeight}`,
              dx: Math.abs((shadowBox.left + shadowBox.width / 2) - (inkBox.left + inkBox.width / 2)),
              dy: Math.abs((shadowBox.top + shadowBox.height / 2) - (inkBox.top + inkBox.height / 2)),
              dw: Math.abs(shadowBox.width - inkBox.width),
            }
          : null,
      };
    });

    const truncatedRows = initialInfo.terms.filter((t) => t.truncated);
    const middleEllipsisOk =
      truncatedRows.length >= 2 &&
      new Set(initialInfo.terms.map((t) => t.text)).size === 3 &&
      truncatedRows.every((t) => {
        const idx = t.text.indexOf("…");
        return (
          idx > 2 &&
          idx < t.text.length - 3 &&
          t.text.startsWith(t.full.slice(0, 4)) &&
          t.text.endsWith(t.full.slice(-4)) &&
          t.scrollWidth <= t.clientWidth + 1 &&
          t.title === t.full
        );
      });
    check(
      "middle ellipsis puts ellipsis in the middle and keeps similar terms distinct",
      middleEllipsisOk,
      JSON.stringify(initialInfo.terms.map((t) => ({ code: t.code, text: t.text, truncated: t.truncated }))),
    );
    check(
      "vertical sidebar splitter handle is visible",
      initialInfo.splitterVisible && initialInfo.gripVisible,
      JSON.stringify({ shelfWidth: initialInfo.shelfWidth, splitterVisible: initialInfo.splitterVisible, gripVisible: initialInfo.gripVisible }),
    );
    check(
      "bold LCP label shadow halo matches ink font and aligns centered",
      Boolean(
        initialInfo.lcp &&
          initialInfo.lcp.shadowFont === "13px/700" &&
          initialInfo.lcp.inkFont === "13px/700" &&
          initialInfo.lcp.dx <= 1 &&
          initialInfo.lcp.dy <= 1,
      ),
      JSON.stringify(initialInfo.lcp),
    );

    await popup.mouse.move(initialInfo.splitterCenterX, initialInfo.splitterCenterY);
    await popup.mouse.down();
    await popup.mouse.move(initialInfo.splitterCenterX - 260, initialInfo.splitterCenterY, { steps: 10 });
    await popup.mouse.up();

    const widenedInfo = await popup.evaluate(() => {
      const shelf = document.querySelector("#detailShelf");
      const term289 = document.querySelector('.guess[data-code="289206005"] a.term');
      return {
        shelfWidth: Math.round(shelf?.getBoundingClientRect().width || 0),
        stored: localStorage.getItem("termviz.mapper.shelfWidth.v1"),
        term289Text: term289?.textContent || "",
        term289Full: term289?.dataset.fullText || "",
        term289Truncated: term289?.dataset.midTruncated === "1",
      };
    });
    check(
      "dragging sidebar splitter left widens sidebar, persists width, and untruncates long term",
      widenedInfo.shelfWidth >= initialInfo.shelfWidth + 200 &&
        Number(widenedInfo.stored) === widenedInfo.shelfWidth &&
        !widenedInfo.term289Truncated &&
        widenedInfo.term289Text === widenedInfo.term289Full &&
        !widenedInfo.term289Text.includes("…"),
      JSON.stringify({ w0: initialInfo.shelfWidth, ...widenedInfo }),
    );

    await popup.click("#shelfToggle");
    await popup.waitForFunction(() => document.querySelector(".snomed-body")?.classList.contains("is-shelf-hidden"), null, { timeout: 5000 });
    const hiddenSplitter = await popup.evaluate(() => {
      const s = document.querySelector("#shelfSplitter");
      const st = s ? getComputedStyle(s) : null;
      return { opacity: st?.opacity, pointerEvents: st?.pointerEvents };
    });
    await popup.click("#shelfToggle");
    await popup.waitForFunction(
      (targetW) => {
        const body = document.querySelector(".snomed-body");
        const w = document.querySelector("#detailShelf")?.getBoundingClientRect().width || 0;
        return body && !body.classList.contains("is-shelf-hidden") && Math.abs(w - targetW) <= 5;
      },
      widenedInfo.shelfWidth,
      { timeout: 5000 },
    );
    const restoredWidth = await popup.evaluate(() => Math.round(document.querySelector("#detailShelf")?.getBoundingClientRect().width || 0));
    check(
      "collapsing and expanding sidebar hides splitter cleanly and preserves resized width",
      hiddenSplitter.pointerEvents === "none" && hiddenSplitter.opacity === "0" && Math.abs(restoredWidth - widenedInfo.shelfWidth) <= 5,
      JSON.stringify({ hiddenSplitter, restoredWidth, expected: widenedInfo.shelfWidth }),
    );

    const splitterBox2 = await popup.locator("#shelfSplitter").boundingBox();
    await popup.mouse.dblclick(splitterBox2.x + splitterBox2.width / 2, splitterBox2.y + splitterBox2.height / 2);
    await popup.waitForFunction(
      (targetW) => Math.abs((document.querySelector("#detailShelf")?.getBoundingClientRect().width || 0) - targetW) <= 5,
      initialInfo.shelfWidth,
      { timeout: 5000 },
    );
    const resetInfo = await popup.evaluate(() => ({
      shelfWidth: Math.round(document.querySelector("#detailShelf")?.getBoundingClientRect().width || 0),
      stored: localStorage.getItem("termviz.mapper.shelfWidth.v1"),
    }));
    check(
      "double-clicking sidebar splitter resets width and clears localStorage",
      Math.abs(resetInfo.shelfWidth - initialInfo.shelfWidth) <= 5 && resetInfo.stored === null,
      JSON.stringify({ w0: initialInfo.shelfWidth, ...resetInfo }),
    );

    await popup.close();
    await host.close();
  }

  // 8. Landing page sections, D3 7 sample graph, and preserved 2013 D3 v2 page
  {
    const { page, errors } = await open(`${APP}/`, null);
    await page.waitForSelector(".landing-legacy");
    const landing = await page.evaluate(() => {
      const hrefs = [...document.querySelectorAll(".cards a")].map((a) => a.getAttribute("href"));
      const headings = [...document.querySelectorAll(".landing-section h2")].map((h) => h.textContent?.trim() || "");
      return { hrefs, headings };
    });
    const expectedHrefs = [
      "termviz-mapper-test.html",
      "termviz-test-1-d3v7.html",
      "termviz-test-1.html",
      "AAUtemplateConverter.html",
      "LCP.html",
      "LCP2.html",
    ];
    check(
      "landing page separates 2026 additions from Original 2013 TermViz links",
      landing.headings.some((h) => /2026/.test(h)) &&
        landing.headings.some((h) => /Original 2013 TermViz/.test(h)) &&
        expectedHrefs.every((suffix) => landing.hrefs.some((h) => h?.endsWith(suffix))) &&
        errors.length === 0,
      JSON.stringify({ ...landing, errors }),
    );
    if (SHOT) {
      await page.screenshot({ path: "/tmp/termviz-landing.png", fullPage: true });
    }
    await page.close();

    const d3v7 = await open(`${APP}/termviz-test-1-d3v7.html`, null);
    await d3v7.page.waitForFunction(() => document.querySelectorAll("#forceSvg circle").length > 0, null, { timeout: 20000 });
    const d3v7Info = await d3v7.page.evaluate(() => ({
      circles: document.querySelectorAll("#forceSvg circle").length,
      linksToOriginal: Boolean(document.querySelector('a[href$="termviz-test-1.html"]')),
    }));
    check(
      "D3 7 sample graph loads at termviz-test-1-d3v7.html and links to untouched 2013 page",
      d3v7Info.circles > 0 && d3v7Info.linksToOriginal && d3v7.errors.length === 0,
      JSON.stringify({ ...d3v7Info, errors: d3v7.errors }),
    );
    await d3v7.page.close();

    const orig = await open(`${APP}/termviz-test-1.html`, null);
    await orig.page.waitForFunction(() => document.querySelectorAll("#mainVis circle").length > 0, null, { timeout: 20000 });
    const origInfo = await orig.page.evaluate(() => ({
      title: document.title,
      nodes: document.querySelectorAll("#mainVis circle").length,
    }));
    check(
      "untouched 2013 D3 v2 page renders at termviz-test-1.html",
      origInfo.title === "TermViz.js Test1" && origInfo.nodes > 0 && orig.errors.length === 0,
      JSON.stringify({ ...origInfo, errors: orig.errors }),
    );
    await orig.page.close();
  }
} finally {
  await browser.close();
  cors.close();
  noCors.close();
}
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
