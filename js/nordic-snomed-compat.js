/**
 * Compatibility helper for v2 versions of the 2013 TermViz HTML apps.
 * Queries HL7 Nordic Ontoserver (FHIR R4 CodeSystem/$lookup) in place of the
 * retired Aalborg University PHP endpoint, returning { nodes, links } matching
 * serverResponse.json plus clean BFS common-parent / LCP calculation.
 */
(function () {
  var DEFAULT_SERVER = "https://tx-nordics.fhir.org/fhir/r4";
  var SNOMED_SYSTEM = "http://snomed.info/sct";
  var SWEDISH_EDITION = "http://snomed.info/sct/45991000052106";
  var SNOMED_ROOT = "138875005";
  var CACHE_KEY = "termviz.legacyv2.snomed.v1";

  var memoryCache = {};

  function normalizeLang(lang) {
    return String(lang || "en").toLowerCase().indexOf("sv") === 0 ? "sv" : "en";
  }

  function normalizeServer(serverUrl) {
    var trimmed = String(serverUrl || DEFAULT_SERVER).replace(/^\s+|\s+$/g, "");
    return (trimmed || DEFAULT_SERVER).replace(/\/+$/, "");
  }

  function parseConceptIds(input) {
    var raw = Array.isArray(input) ? input.join(",") : String(input || "");
    var parts = raw.split(/[\s,;]+/);
    var out = [];
    var seen = {};
    for (var i = 0; i < parts.length; i += 1) {
      var token = parts[i].replace(/^\s+|\s+$/g, "");
      if (!token || !/^\d+$/.test(token) || seen[token]) continue;
      seen[token] = true;
      out.push(token);
    }
    return out;
  }

  function loadDiskCache() {
    try {
      if (typeof localStorage === "undefined") return;
      var saved = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
      if (saved && typeof saved === "object") {
        for (var k in saved) {
          if (Object.prototype.hasOwnProperty.call(saved, k)) {
            memoryCache[k] = saved[k];
          }
        }
      }
    } catch (e) {
      /* ignore broken storage */
    }
  }

  function saveDiskCache() {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(CACHE_KEY, JSON.stringify(memoryCache));
    } catch (e) {
      /* ignore quota / private mode */
    }
  }

  loadDiskCache();

  function paramValue(p) {
    if (p.valueString !== undefined) return p.valueString;
    if (p.valueCode !== undefined) return p.valueCode;
    if (p.valueBoolean !== undefined) return p.valueBoolean;
    return null;
  }

  function parseLookup(body, fallbackCode) {
    var params = (body && body.parameter) || [];
    var display = "";
    var parents = [];
    var parentSeen = {};
    var inactive = false;
    for (var i = 0; i < params.length; i += 1) {
      var p = params[i];
      if (p.name === "display") {
        display = String(paramValue(p) || "");
      } else if (p.name === "property" && p.part) {
        var code = "";
        var val = null;
        for (var j = 0; j < p.part.length; j += 1) {
          var part = p.part[j];
          if (part.name === "code") code = paramValue(part);
          if (part.name === "valueCode" || part.name === "valueBoolean" || part.name === "valueString" || part.name === "value") {
            val = paramValue(part);
          }
        }
        if (code === "parent" && val) {
          var pid = String(val);
          if (!parentSeen[pid]) {
            parentSeen[pid] = true;
            parents.push(pid);
          }
        } else if (code === "inactive") {
          inactive = val === true;
        }
      }
    }
    return {
      code: String(fallbackCode),
      display: display || String(fallbackCode),
      parents: parents,
      inactive: inactive
    };
  }

  function buildLookupUrl(baseUrl, code, lang, version) {
    var url = new URL(baseUrl + "/CodeSystem/$lookup");
    url.searchParams.set("system", SNOMED_SYSTEM);
    if (version) url.searchParams.set("version", version);
    url.searchParams.set("code", String(code));
    url.searchParams.append("property", "parent");
    url.searchParams.append("property", "inactive");
    url.searchParams.set("displayLanguage", lang);
    url.searchParams.set("_format", "json");
    return url.toString();
  }

  function lookupConcept(code, opts) {
    opts = opts || {};
    var keyCode = String(code);
    var lang = normalizeLang(opts.lang);
    var baseUrl = normalizeServer(opts.serverUrl);
    var cacheKey = baseUrl + "|" + lang + "|" + keyCode;
    if (memoryCache[cacheKey]) {
      return Promise.resolve(memoryCache[cacheKey]);
    }
    var headers = { Accept: "application/fhir+json", "Accept-Language": lang };
    var primaryVersion = lang === "sv" ? SWEDISH_EDITION : "";
    return fetch(buildLookupUrl(baseUrl, keyCode, lang, primaryVersion), { headers: headers })
      .then(function (response) {
        if (response.status === 404 && primaryVersion) {
          return fetch(buildLookupUrl(baseUrl, keyCode, lang, ""), { headers: headers });
        }
        return response;
      })
      .then(function (response) {
        if (!response.ok) {
          return {
            code: keyCode,
            display: keyCode,
            parents: [],
            inactive: false,
            error: "HTTP " + response.status
          };
        }
        return response.json().then(function (body) {
          var parsed = parseLookup(body, keyCode);
          memoryCache[cacheKey] = parsed;
          saveDiskCache();
          return parsed;
        });
      })
      .catch(function (err) {
        return {
          code: keyCode,
          display: keyCode,
          parents: [],
          inactive: false,
          error: err && err.message ? err.message : String(err)
        };
      });
  }

  function fetchSnomedGraph(input, opts) {
    opts = opts || {};
    var seeds = parseConceptIds(input);
    var lang = normalizeLang(opts.lang);
    var baseUrl = normalizeServer(opts.serverUrl);
    if (!seeds.length) {
      return Promise.reject(new Error("Enter one or more numeric SNOMED CT concept IDs (comma-separated)."));
    }

    var pending = seeds.slice();
    var queued = {};
    for (var i = 0; i < seeds.length; i += 1) queued[seeds[i]] = true;
    var seedSet = {};
    for (var s = 0; s < seeds.length; s += 1) seedSet[seeds[s]] = true;

    var records = {};
    var seen = {};
    var missing = [];

    function nextBatch() {
      if (!pending.length) {
        var nodes = [];
        var links = [];
        var linkSeen = {};
        for (var code in records) {
          if (!Object.prototype.hasOwnProperty.call(records, code)) continue;
          var rec = records[code];
          nodes.push({ id: rec.code, term: rec.display || rec.code, group: "1" });
        }
        for (var srcCode in records) {
          if (!Object.prototype.hasOwnProperty.call(records, srcCode)) continue;
          var sourceRec = records[srcCode];
          for (var p = 0; p < sourceRec.parents.length; p += 1) {
            var parentId = String(sourceRec.parents[p]);
            if (!records[parentId] || parentId === sourceRec.code) continue;
            var edgeKey = sourceRec.code + "->" + parentId;
            if (linkSeen[edgeKey]) continue;
            linkSeen[edgeKey] = true;
            links.push({ source: sourceRec.code, target: parentId, linkName: "1" });
          }
        }
        if (!nodes.length) {
          return Promise.reject(new Error("Could not resolve any concepts from " + baseUrl));
        }
        return Promise.resolve({
          nodes: nodes,
          links: links,
          missing: missing,
          serverUrl: baseUrl,
          lang: lang
        });
      }

      var batch = [];
      while (pending.length && batch.length < 6) {
        var id = pending.shift();
        if (!seen[id]) {
          seen[id] = true;
          batch.push(id);
        }
      }
      if (!batch.length) return nextBatch();

      if (typeof opts.onProgress === "function") {
        opts.onProgress({ fetched: Object.keys(seen).length, queued: pending.length });
      }

      return Promise.all(
        batch.map(function (id) {
          return lookupConcept(id, { serverUrl: baseUrl, lang: lang });
        })
      ).then(function (results) {
        for (var k = 0; k < results.length; k += 1) {
          var rec = results[k];
          if (rec.error) {
            if (seedSet[rec.code]) missing.push(rec.code);
            continue;
          }
          records[rec.code] = rec;
          if (rec.code === SNOMED_ROOT) continue;
          for (var m = 0; m < rec.parents.length; m += 1) {
            var pid = String(rec.parents[m]);
            if (!seen[pid] && !queued[pid]) {
              queued[pid] = true;
              pending.push(pid);
            }
          }
        }
        return nextBatch();
      });
    }

    return nextBatch();
  }

  function endpointId(val) {
    if (val && typeof val === "object") return String(val.id || "").replace(/^\s+|\s+$/g, "");
    return String(val || "").replace(/^\s+|\s+$/g, "");
  }

  function ancestorSteps(start, parentsOf) {
    var steps = [];
    var seen = {};
    seen[String(start)] = true;
    var queue = [{ id: String(start), dist: 0 }];
    while (queue.length) {
      var cur = queue.shift();
      if (cur.id === SNOMED_ROOT) continue;
      var parents = parentsOf[cur.id] || [];
      for (var i = 0; i < parents.length; i += 1) {
        var pid = String(parents[i]);
        if (seen[pid]) continue;
        seen[pid] = true;
        var dist = cur.dist + 1;
        steps.push({ target: pid, dist: dist });
        queue.push({ id: pid, dist: dist });
      }
    }
    return steps;
  }

  function computeLcpAnalysis(links, focusIds) {
    var parentsOf = {};
    var linkList = links || [];
    for (var i = 0; i < linkList.length; i += 1) {
      var child = endpointId(linkList[i].source);
      var parent = endpointId(linkList[i].target);
      if (!child || !parent || child === parent) continue;
      if (!parentsOf[child]) parentsOf[child] = [];
      if (parentsOf[child].indexOf(parent) === -1) parentsOf[child].push(parent);
    }

    var focus = parseConceptIds(focusIds);
    var paths = [];
    for (var f = 0; f < focus.length; f += 1) {
      paths.push({ id: focus[f], parents: ancestorSteps(focus[f], parentsOf) });
    }

    var commonMap = {};
    for (var p = 0; p < paths.length; p += 1) {
      var path = paths[p];
      for (var s = 0; s < path.parents.length; s += 1) {
        var step = path.parents[s];
        if (!commonMap[step.target]) {
          commonMap[step.target] = { id: step.target, dist: step.dist, ic: [] };
        } else if (step.dist < commonMap[step.target].dist) {
          commonMap[step.target].dist = step.dist;
        }
        if (commonMap[step.target].ic.indexOf(path.id) === -1) {
          commonMap[step.target].ic.push(path.id);
        }
      }
    }

    var commonParents = [];
    for (var cid in commonMap) {
      if (!Object.prototype.hasOwnProperty.call(commonMap, cid)) continue;
      if (commonMap[cid].ic.length >= 2) commonParents.push(commonMap[cid]);
    }
    commonParents.sort(function (a, b) {
      return a.dist - b.dist || a.id.localeCompare(b.id);
    });

    var closestBySet = {};
    for (var c = 0; c < commonParents.length; c += 1) {
      var entry = commonParents[c];
      var setKey = entry.ic.slice().sort().join("|");
      var existing = closestBySet[setKey];
      if (!existing || entry.dist < existing.dist) {
        closestBySet[setKey] = { dist: entry.dist, items: [entry] };
      } else if (entry.dist === existing.dist) {
        existing.items.push(entry);
      }
    }

    var leastCommonParents = [];
    for (var sk in closestBySet) {
      if (!Object.prototype.hasOwnProperty.call(closestBySet, sk)) continue;
      var group = closestBySet[sk].items;
      for (var g = 0; g < group.length; g += 1) {
        leastCommonParents.push({
          cp: group[g].id,
          ic: group[g].ic.slice(),
          dist: group[g].dist
        });
      }
    }
    leastCommonParents.sort(function (a, b) {
      return a.dist - b.dist || a.cp.localeCompare(b.cp);
    });

    return {
      paths: paths,
      commonParents: commonParents,
      leastCommonParents: leastCommonParents
    };
  }

  function decorateLcpNodes(links, nodes, focusIds) {
    var analysis = computeLcpAnalysis(links, focusIds);
    var cpMap = {};
    var lcpMap = {};
    for (var i = 0; i < analysis.commonParents.length; i += 1) {
      cpMap[analysis.commonParents[i].id] = analysis.commonParents[i];
    }
    for (var j = 0; j < analysis.leastCommonParents.length; j += 1) {
      lcpMap[analysis.leastCommonParents[j].cp] = analysis.leastCommonParents[j];
    }
    var list = nodes || [];
    for (var k = 0; k < list.length; k += 1) {
      var n = list[k];
      var id = endpointId(n.id);
      var cpEntry = cpMap[id];
      var lcpEntry = lcpMap[id];
      n.cp = Boolean(cpEntry);
      n.cp_dist = cpEntry ? cpEntry.dist : null;
      n.lcp = Boolean(lcpEntry);
      n.lcp_ic = lcpEntry ? lcpEntry.ic.slice() : null;
    }
    return analysis;
  }

  window.TermVizNordic = {
    DEFAULT_SERVER: DEFAULT_SERVER,
    SWEDISH_EDITION: SWEDISH_EDITION,
    SNOMED_ROOT: SNOMED_ROOT,
    parseConceptIds: parseConceptIds,
    fetchSnomedGraph: fetchSnomedGraph,
    computeLcpAnalysis: computeLcpAnalysis,
    decorateLcpNodes: decorateLcpNodes
  };
})();
