import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");

for (const name of [
  "termviz-test-1.html",
  "AAUtemplateConverter.html",
  "LCP.html",
  "LCP2.html",
  "least-common-parent.js",
  "termviz.js",
  "serverResponse.json",
]) {
  fs.copyFileSync(path.join(root, name), path.join(dist, name));
}
fs.mkdirSync(path.join(dist, "js"), { recursive: true });
fs.copyFileSync(path.join(root, "js", "d3.v2.min.js"), path.join(dist, "js", "d3.v2.min.js"));
fs.writeFileSync(path.join(dist, ".nojekyll"), "");
