import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");

for (const name of [
  "termviz-test-1.html",
  "termviz-test-1-v2.html",
  "AAUtemplateConverter.html",
  "AAUtemplateConverter-v2.html",
  "LCP.html",
  "LCP-v2.html",
  "LCP2.html",
  "LCP2-v2.html",
  "least-common-parent.js",
  "termviz.js",
  "serverResponse.json",
]) {
  fs.copyFileSync(path.join(root, name), path.join(dist, name));
}
fs.mkdirSync(path.join(dist, "js"), { recursive: true });
fs.copyFileSync(path.join(root, "js", "d3.v2.min.js"), path.join(dist, "js", "d3.v2.min.js"));
fs.copyFileSync(
  path.join(root, "js", "nordic-snomed-compat.js"),
  path.join(dist, "js", "nordic-snomed-compat.js"),
);
fs.writeFileSync(path.join(dist, ".nojekyll"), "");
