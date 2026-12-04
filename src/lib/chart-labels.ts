// Which labels of a chart fit on one line without touching, and where each
// goes. Pure, so it can be tested without drawing anything.

/** Roughly how wide a short label of digits is drawn ("11/30", "142.5"), erring a little wide so labels never touch. */
export function labelWidth(text: string, fontSize: number): number {
  return Math.ceil(text.length * fontSize * 0.58) + 2;
}

export type LabelSlot = {
  /** Where the label's middle should sit, from the chart's left edge. */
  center: number;
  width: number;
};

export type PlacedLabel = { index: number; left: number; width: number };

/**
 * Places labels on one line. Each is centred on its slot, pulled in at the
 * chart's edges, and kept only when it clears every label already placed by
 * `pad`. `order` says which labels matter most: they are tried first, so the
 * ones dropped are the ones that matter least. Returned left to right.
 */
export function fitLabels(slots: LabelSlot[], total: number, order: number[], pad = 4): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const seen = new Set<number>();
  for (const index of order) {
    const slot = slots[index];
    if (!slot || seen.has(index) || !(slot.width > 0) || slot.width > total) continue;
    seen.add(index);
    const left = Math.min(Math.max(0, slot.center - slot.width / 2), total - slot.width);
    if (placed.some((p) => left < p.left + p.width + pad && p.left < left + slot.width + pad)) continue;
    placed.push({ index, left, width: slot.width });
  }
  return placed.sort((a, b) => a.left - b.left);
}

/**
 * Labels under the bars: every one when they all fit, otherwise every second,
 * third... counted back from the latest bar, so the latest always keeps its
 * label and the rest are evenly spaced whatever their widths.
 */
export function evenLabels(slots: LabelSlot[], total: number, pad = 4): PlacedLabel[] {
  const n = slots.length;
  for (let stride = 1; stride <= n; stride++) {
    const order: number[] = [];
    for (let i = n - 1; i >= 0; i -= stride) order.push(i);
    const placed = fitLabels(slots, total, order, pad);
    if (placed.length === order.length) return placed;
  }
  return [];
}

/** Newest first. */
export function newestFirst(count: number): number[] {
  return Array.from({ length: count }, (_, i) => count - 1 - i);
}

/** For the numbers over the bars: the latest, then the highest, then the first, then the rest newest first. */
export function valueOrder(values: number[]): number[] {
  if (!values.length) return [];
  let top = 0;
  for (let i = 1; i < values.length; i++) if (values[i] >= values[top]) top = i;
  return [values.length - 1, top, 0, ...newestFirst(values.length)];
}
