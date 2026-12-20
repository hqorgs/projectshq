// Most text follows AppKit's label and secondaryLabel colors. These pairs are
// for painted layers and status colors that need contrast on both surfaces.
export function desktopAppearance(dark: boolean) {
  const color = (light: string, night: string) => dark ? night : light
  const line = color('#17234618', '#ffffff16')
  const card = color('#ffffff', '#303136')
  const hover = color('#edf3ff', '#393d49')
  const pressed = color('#dce9fd', '#384869')
  const accent = color('#2855b5', '#96baff')
  const selection = color('#e2edff', '#2c3f60')
  const surface = (backgroundColor: string, borderColor = line) => ({ backgroundColor, borderColor, borderWidth: 1 })
  const actions = {
    transitionDuration: 100,
    hoverStyle: { backgroundColor: hover, borderColor: color('#b7cbee', '#596174') },
    pressStyle: { backgroundColor: pressed, borderColor: accent },
  }
  const panel = surface(color('#ffffff', '#292a2e'))
  const row = surface(color('#f6f7fa', '#34353b'))
  return {
    canvas: dark
      ? 'gradient-direction: to-br; gradient-from: #202127; gradient-via: #242730; gradient-to: #292f40'
      : 'gradient-direction: to-br; gradient-from: #f1f3f8; gradient-via: #e7ebf3; gradient-to: #dce3f1',
    workspace: { backgroundColor: color('#f7f8fa', '#1e1f22') },
    toolbar: { backgroundColor: color('#ffffff', '#242529'), borderColor: line },
    inspector: { backgroundColor: color('#f1f3f7', '#242529') },
    summary: dark
      ? 'gradient-direction: to-br; gradient-from: #2a3042; gradient-to: #2a2b38; border-color: #ffffff17'
      : 'gradient-direction: to-br; gradient-from: #ffffff; gradient-to: #edf1ff; border-color: #dbe1f1',
    panel,
    form: dark ? panel : surface('#ebeff6'),
    row,
    line: { borderColor: line },
    track: { backgroundColor: color('#17234614', '#ffffff1c') },
    column: { backgroundColor: color('#edf0f5', '#25262b') },
    count: { backgroundColor: color('#dfe4ec', '#393b42') },
    metadata: { color: color('#556174', '#b5b9c5') },
    boardCard: {
      ...surface(card, color('#2635541a', '#ffffff19')),
      ...actions,
      shadowColor: color('#263554', '#000000'),
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: dark ? 0.15 : 0.07,
      shadowRadius: 2,
    },
    card: { ...surface(card), ...actions },
    item: { ...row, ...actions },
    selected: { ...surface(selection, accent), transitionDuration: 100, hoverStyle: { backgroundColor: pressed } },
    plain: { ...actions, backgroundColor: '#00000000', borderColor: '#00000000' },
    link: { color: accent },
    danger: { color: color('#b12039', '#ff989b') },
    warning: { color: color('#905304', '#ffd291') },
    success: { color: color('#047054', '#70dfbd') },
    accent: { color: color('#5042aa', '#bbbbff') },
    pink: { color: color('#9e356b', '#f9a4cb') },
    error: surface(color('#fff0f1', '#44262c'), color('#f3c1cb', '#83414c')),
    priorities: {
      urgent: { label: 'Urgent', bg: color('#ffe4e6', '#562931'), fg: color('#ae1735', '#ffadb3') },
      high: { label: 'High', bg: color('#ffedd7', '#543820'), fg: color('#914000', '#ffc48a') },
      medium: { label: 'Medium', bg: color('#eeeaff', '#403555'), fg: color('#5a4194', '#d4c0fc') },
      low: { label: 'Low', bg: color('#e7ebf0', '#41454e'), fg: color('#445367', '#dce1ec') },
    },
  }
}
