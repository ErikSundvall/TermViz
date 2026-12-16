import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";

const ORIGINAL_2013_PAGES = new Set([
  "/termviz-test-1.html",
  "/termviz-test-1-v2.html",
  "/AAUtemplateConverter.html",
  "/AAUtemplateConverter-v2.html",
  "/LCP.html",
  "/LCP-v2.html",
  "/LCP2.html",
  "/LCP2-v2.html",
]);

function serveOriginal2013Pages() {
  return {
    name: "serve-original-2013-pages",
    configureServer(server) {
      const root = path.resolve(import.meta.dirname);
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" || !req.url) return next();
        const urlPath = req.url.split("?")[0].replace(/^\/TermViz(?=\/)/, "");
        if (!ORIGINAL_2013_PAGES.has(urlPath)) return next();
        const filePath = path.join(root, urlPath.slice(1));
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(fs.readFileSync(filePath));
      });
    },
  };
}

export default defineConfig({
  plugins: [serveOriginal2013Pages()],
  // Dev stays at /. The GitHub Pages build sets TERMVIZ_BASE=/TermViz/.
  base: process.env.TERMVIZ_BASE || "/",
  server: {
    host: "0.0.0.0",
    port: 44731,
    strictPort: true,
  },
  preview: {
    host: "0.0.0.0",
    port: 44731,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      input: {
        index: "index.html",
        mapper: "termviz-mapper-test.html",
        sample: "termviz-test-1-d3v7.html",
      },
    },
  },
});
