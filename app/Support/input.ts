// Limits and clean-up shared by every endpoint that stores text a person typed.
export const MAX_TEXT_FIELD = 65_536
export const MAX_JSON_FIELD = 16_384

export function sanitizeLabelList(raw: unknown): Array<{ name: string, color: string }> {
  if (!Array.isArray(raw))
    return []
  const seen = new Set<string>()
  const out: Array<{ name: string, color: string }> = []
  for (const item of raw) {
    if (out.length >= 20)
      break
    const name = typeof item === 'string' ? item.trim().slice(0, 80) : String(item?.name || '').trim().slice(0, 80)
    if (!name || seen.has(name.toLowerCase()))
      continue
    seen.add(name.toLowerCase())
    const rawColor = typeof item === 'string' ? '' : String(item?.color || '').trim()
    const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : '#4a52d6'
    out.push({ name, color })
  }
  return out
}
