// Most text follows AppKit's label and secondaryLabel colors. These pairs are
// for matte neutral surfaces, 1px hairlines, and restrained semantic accents.
export function desktopAppearance(dark: boolean) {
  const color = (light: string, night: string) => dark ? night : light
  const line = color('#0f172a16', '#ffffff14')
  const lineSubtle = color('#0f172a0e', '#ffffff0c')
  const card = color('#ffffff', '#17181d')
  const accent = color('#5e6ad2', '#6e7bf2')
  const selection = color('#5e6ad214', '#6e7bf222')
  const selectionBorder = color('#5e6ad258', '#6e7bf266')
  const surface = (backgroundColor: string, borderColor = line) => ({ backgroundColor, borderColor, borderWidth: 1 })
  const panel = surface(color('#ffffff', '#16171b'))
  const row = surface(color('#f8f9fb', '#1a1b20'), lineSubtle)
  return {
    canvas: `background-color: ${color('#f3f4f6', '#0b0c0e')}`,
    workspace: { backgroundColor: color('#ffffff', '#111215'), borderColor: line, borderWidth: 1 },
    toolbar: { backgroundColor: color('#ffffff', '#111215'), borderColor: line },
    inspector: { backgroundColor: color('#f9fafb', '#131418') },
    summary: `background-color: ${color('#ffffff', '#16171b')}; border-color: ${line}`,
    panel,
    authCard: {
      ...surface(color('#ffffff', '#14151a'), color('#0f172a18', '#ffffff1a')),
      shadowColor: color('#0f172a', '#000000'),
      shadowOffset: { width: 0, height: 14 },
      shadowOpacity: dark ? 0.52 : 0.10,
      shadowRadius: 28,
    },
    authIconFrame: {
      shadowColor: color('#5e6ad2', '#000000'),
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: dark ? 0.45 : 0.20,
      shadowRadius: 14,
    },
    authInput: {
      backgroundColor: color('#f8f9fc', '#1c1e26'),
    },
    primaryCta: {
      backgroundColor: '#5e6ad2',
      borderColor: color('#4f5bc2', '#7c88eb44'),
      borderWidth: 1,
      color: '#ffffff',
      shadowColor: '#5e6ad2',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: dark ? 0.34 : 0.22,
      shadowRadius: 10,
    },
    statusDotOnline: { backgroundColor: color('#16a34a', '#22c55e') },
    statusDotCustom: { backgroundColor: accent },
    mutedHint: { color: color('#666b7a', '#7c8294') },
    form: dark ? panel : surface('#f7f8fa'),
    row,
    line: { borderColor: line },
    lineSubtle: { borderColor: lineSubtle },
    track: { backgroundColor: color('#0f172a12', '#ffffff14') },
    column: { backgroundColor: color('#f6f7f9', '#141519') },
    dropColumn: { backgroundColor: color('#5e6ad20c', '#6e7bf214'), borderColor: selectionBorder, borderWidth: 1 },
    count: { backgroundColor: color('#0f172a0d', '#ffffff10') },
    metadata: { color: color('#666b7a', '#8f95a5') },
    chip: surface(color('#ffffff', '#191a1f'), line),
    popover: {
      ...surface(color('#ffffff', '#17181e'), color('#0f172a1c', '#ffffff1a')),
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: dark ? 0.45 : 0.14,
      shadowRadius: 18,
    },
    boardCard: {
      ...surface(card, line),
      shadowColor: color('#0f172a', '#000000'),
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: dark ? 0.0 : 0.04,
      shadowRadius: 1,
    },
    card: surface(card, line),
    item: row,
    selected: surface(selection, selectionBorder),
    plain: { backgroundColor: '#00000000', borderColor: '#00000000' },
    link: { color: accent },
    danger: { color: color('#dc2626', '#f87171') },
    warning: { color: color('#d97706', '#f59e0b') },
    success: { color: color('#16a34a', '#4ade80') },
    accent: { color: accent },
    pink: { color: color('#be185d', '#f472b6') },
    error: surface(color('#fef2f2', '#2c1619'), color('#fecaca', '#7f1d1d')),
    priorities: {
      urgent: { label: 'Urgent', bg: color('#fee2e2', '#3a1a1f'), fg: color('#dc2626', '#f87171'), icon: 'exclamationmark.square.fill' },
      high: { label: 'High', bg: color('#ffedd5', '#342416'), fg: color('#d97706', '#fb923c'), icon: 'chart.bar.fill' },
      medium: { label: 'Medium', bg: color('#f3f4f6', '#22242c'), fg: color('#555866', '#a1a6b3'), icon: 'chart.bar.fill' },
      low: { label: 'Low', bg: color('#f3f4f6', '#1c1d23'), fg: color('#878b99', '#686d7b'), icon: 'minus' },
    },
  }
}
