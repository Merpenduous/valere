// What requests to Val have in common: names that are safe to send, and what
// went wrong when an answer does not come.

const MAX_NAME = 80;

/**
 * An exercise name in the characters the server accepts, or null when nothing
 * is left of it. Names can come from an imported file, so anything unusual is
 * taken out here instead of having the whole request refused there.
 */
export function sendableName(name: string | null | undefined): string | null {
  const clean = (name ?? '')
    .replace(/[^A-Za-z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F '’()/,.&+×°%-]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[^A-Za-z0-9\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]+/, '')
    .slice(0, MAX_NAME)
    .trim();
  return clean || null;
}

/** The code of a failed call, without Firebase's "functions/" in front. Null when there is none. */
export function callErrorCode(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code.replace(/^functions\//, '') : null;
}
