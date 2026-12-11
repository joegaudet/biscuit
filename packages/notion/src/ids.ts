const DASHED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const PLAIN = /^[0-9a-f]{32}$/

/**
 * A Notion id in the dashed UUID form, in lower case. The API accepts and returns both forms.
 * Returns `undefined` for a text that is not an id.
 */
export function normalizeId(id: string): string | undefined {
  const text = id.trim().toLowerCase()
  if (DASHED.test(text)) return text
  if (!PLAIN.test(text)) return undefined
  return [
    text.slice(0, 8),
    text.slice(8, 12),
    text.slice(12, 16),
    text.slice(16, 20),
    text.slice(20),
  ].join('-')
}

/** The dashed form of an id, or the text as it is when it is not a UUID. */
export function dashed(id: string): string {
  return normalizeId(id) ?? id
}
