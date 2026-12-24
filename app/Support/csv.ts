// Reading and writing the CSV files a board is imported from and exported to.
export function parseCsvRows(text: string): string[][] {
  const result: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      }
      else if (ch === '"') {
        inQuotes = false
      }
      else {
        field += ch
      }
    }
    else if (ch === '"') {
      inQuotes = true
    }
    else if (ch === ',') {
      row.push(field)
      field = ''
    }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n')
        i++
      row.push(field)
      if (row.some(cell => cell.trim() !== ''))
        result.push(row)
      row = []
      field = ''
    }
    else {
      field += ch
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    if (row.some(cell => cell.trim() !== ''))
      result.push(row)
  }
  return result
}

export function safeDownloadSlug(slug: unknown, fallback = 'board'): string {
  const cleaned = String(slug || '').toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return cleaned || fallback
}

export function csvCell(val: unknown): string {
  let str = String(val ?? '')
  if (/^[\s\t\r]*[=+\-@]/.test(str))
    str = `'${str}`
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str
}
