// Daily allowances. Each is a small count on a document only Cloud Functions
// can touch, so one stuck button (or one very keen person) can't run up the bill.

/**
 * The document to write after one more use of `field` on `day`, or null when
 * the day's allowance is used up. A new day starts every count again.
 */
export function nextUse(data: Record<string, unknown> | undefined, field: string, day: string, limit: number): Record<string, unknown> | null {
  const today = data?.day === day ? data : {};
  const used = today[field];
  const count = typeof used === 'number' && Number.isFinite(used) && used > 0 ? used : 0;
  if (count >= limit) return null;
  const { updatedAt: _old, ...counts } = today;
  return { ...counts, day, [field]: count + 1 };
}
