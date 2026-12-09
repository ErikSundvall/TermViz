import assert from "node:assert/strict";
import { ELLIPSIS, buildMiddleCandidate, splitGraphemes, truncateMiddle } from "../src/middle-ellipsis.js";

const measureMono = (s) => splitGraphemes(s).length * 7;

// 1. Short / exact fit is not truncated.
{
  const exact = "beräknat förlossningsdatum";
  const res = truncateMiddle(exact, measureMono(exact), measureMono);
  assert.equal(res.truncated, false);
  assert.equal(res.text, exact);
}

// 2. Empty and single-character edge cases.
{
  const empty = truncateMiddle("", 140, measureMono);
  assert.equal(empty.truncated, false);
  assert.equal(empty.text, "");

  const single = truncateMiddle("A", 5, measureMono);
  assert.equal(single.truncated, true);
  assert.equal(single.text, ELLIPSIS);

  const zeroWidth = truncateMiddle("abcdef", 0, measureMono);
  assert.equal(zeroWidth.truncated, false);
  assert.equal(zeroWidth.text, "abcdef");
}

// 3. The 3 Swedish pregnancy/delivery expressions remain distinct under narrow width.
{
  const expr1 = "förlossningsdatum beräknat genom prenatal ultraljudsundersökning";
  const expr2 = "beräknat förlossningsdatum";
  const expr3 = "beräknat förlossningsdatum efter senaste menstruation";

  const results = [expr1, expr2, expr3].map((expr) => ({
    full: expr,
    ...truncateMiddle(expr, 140, measureMono),
  }));

  for (const r of results) {
    assert.equal(r.truncated, true, `Expected truncation for ${r.full}`);
    const idx = r.text.indexOf(ELLIPSIS);
    assert.ok(idx > 0 && idx < r.text.length - 1, `Expected middle ellipsis in "${r.text}"`);
    assert.ok(!r.text.includes(` ${ELLIPSIS}`), `Unexpected space before ellipsis in "${r.text}"`);
    assert.ok(!r.text.includes(`${ELLIPSIS} `), `Unexpected space after ellipsis in "${r.text}"`);
    assert.ok(measureMono(r.text) <= 140, `Expected width <= 140 for "${r.text}"`);
    const left = r.text.slice(0, idx);
    const right = r.text.slice(idx + 1);
    assert.ok(r.full.startsWith(left), `Expected "${r.full}" to start with "${left}"`);
    assert.ok(r.full.endsWith(right), `Expected "${r.full}" to end with "${right}"`);
  }

  assert.notEqual(results[1].text, results[2].text, "Expressions 2 and 3 must stay distinct");
  assert.notEqual(results[0].text, results[1].text);
  assert.notEqual(results[0].text, results[2].text);
}

// 4. Very narrow width and Swedish diacritics (precomposed & combining).
{
  const narrow = truncateMiddle("beräknat förlossningsdatum", 8, measureMono);
  assert.equal(narrow.truncated, true);
  assert.equal(narrow.text, ELLIPSIS);

  const diacritics = "Ångermanälvens övre flöde åäö";
  const res = truncateMiddle(diacritics, 91, measureMono);
  assert.equal(res.truncated, true);
  const idx = res.text.indexOf(ELLIPSIS);
  assert.ok(idx > 0 && idx < res.text.length - 1);
  assert.ok(res.text.startsWith("Ång"));
  assert.ok(res.text.endsWith("åäö"));

  const decomposed = "fo\u0308rlossningsdatum a\u030a\u0308";
  const units = splitGraphemes(decomposed);
  const cand = buildMiddleCandidate(units, 4);
  assert.equal(cand, `fo\u0308${ELLIPSIS}a\u030a\u0308`);
}

console.log("middle-ellipsis checks passed");
