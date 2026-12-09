export const ELLIPSIS = "\u2026";

const GRAPHEME_SEGMENTER =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

export function splitGraphemes(text) {
  const value = String(text ?? "");
  if (!value) return [];
  if (GRAPHEME_SEGMENTER) {
    return Array.from(GRAPHEME_SEGMENTER.segment(value), (part) => part.segment);
  }
  return Array.from(value);
}

export function buildMiddleCandidate(units, keptCount) {
  if (keptCount <= 0 || !units.length) return ELLIPSIS;
  const clamped = Math.min(units.length, Math.floor(keptCount));
  const leftCount = Math.ceil(clamped / 2);
  const rightCount = clamped - leftCount;
  const left = units.slice(0, leftCount).join("").trimEnd();
  const right = rightCount > 0 ? units.slice(units.length - rightCount).join("").trimStart() : "";
  return `${left}${ELLIPSIS}${right}`;
}

export function truncateMiddle(text, maxWidth, measureWidth) {
  const full = String(text ?? "");
  if (!full || !Number.isFinite(maxWidth) || maxWidth <= 0) {
    return { text: full, truncated: false, keptCount: full.length };
  }
  if (measureWidth(full) <= maxWidth) {
    return { text: full, truncated: false, keptCount: full.length };
  }
  const units = splitGraphemes(full);
  if (units.length <= 1 || measureWidth(ELLIPSIS) > maxWidth) {
    return { text: ELLIPSIS, truncated: true, keptCount: 0 };
  }
  let lo = 0;
  let hi = units.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = buildMiddleCandidate(units, mid);
    if (measureWidth(candidate) <= maxWidth) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { text: buildMiddleCandidate(units, best), truncated: true, keptCount: best };
}
