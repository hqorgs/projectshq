/**
 * The small icon beside a project's name. A project we know is drawn as its own app
 * icon, cut down to what still reads at 12 points: the same plate, the same mark.
 * Any other project gets its first letter on a plate in the project's color.
 */

/** A plate from its lit top edge to its deep corner. */
export interface MarkTones {
  top: string
  middle: string
  bottom: string
  edge: string
}

export interface ProjectMark {
  viewBox: string
  /** The shapes inside the `<svg>`. */
  markup: string
  tones: MarkTones
}

export interface MarkedProject {
  name: string
  color?: string | null
  github_repo_full_name?: string | null
}

const STACKS_S = 'M19.32 4.7 L22.55 1.47 C23.1 0.93 22.71 0 21.94 0 L12.4 0 C12.4 0 7.28 0 3.91 4.06 C3.79 4.19 3.68 4.33 3.56 4.47 C3.42 4.63 3.18 4.93 2.9 5.34 C0.98 8.2 0.62 11.82 1.81 15.05 C2.36 16.5 3.23 18.24 4.56 19.4 L6.07 17.87 C7.04 16.89 7.23 15.42 6.61 14.2 C6.22 13.43 5.92 12.37 5.97 10.99 C6.02 9.61 6.47 8.22 7.35 7.14 C8.28 5.98 9.87 4.83 12.52 4.86 L19.32 4.7Z M4.69 19.3 L1.45 22.53 C0.91 23.07 1.29 24 2.06 24 L11.61 24 C11.61 24 16.73 24 20.1 19.94 C20.21 19.81 20.32 19.67 20.44 19.53 C20.58 19.37 20.82 19.07 21.1 18.66 C23.03 15.8 23.39 12.18 22.19 8.95 C21.65 7.5 20.78 5.76 19.44 4.6 L17.93 6.13 C16.97 7.11 16.77 8.58 17.39 9.8 C17.78 10.57 18.09 11.63 18.04 13.01 C17.99 14.39 17.54 15.77 16.66 16.86 C15.73 18.02 14.14 19.17 11.49 19.14 L4.69 19.3Z'
const ZIG_Z = 'M12 13h25L20 30h16v6H10l17-17H12z'
const HOME_CUBE = '<path d="M11 22 21.5 16 32 34 11 46Z" fill="#f43f1c"/><path d="M11 46 32 34 32 58Z" fill="#a91b1b"/><path d="M32 34 53 22 53 46 32 58Z" fill="#fb8b2c"/><path d="M39 7 45 10.5 45 18 39 21.5 33 18 33 10.5Z" fill="#ff6a3d"/>'
const HQ_LETTERS = '<path d="M128 140V312M128 262a50 50 0 0 1 100 0V312M388 262V384" fill="none" stroke="#f6f5f1" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/><circle cx="338" cy="262" r="50" fill="none" stroke="#f6f5f1" stroke-width="40"/>'

const INK: MarkTones = { top: '#3a3d45', middle: '#1b1d22', bottom: '#0c0d10', edge: '#060709' }
const PAPER: MarkTones = { top: '#ffffff', middle: '#f4f5f7', bottom: '#e3e6ec', edge: '#7d8797' }
const AMBER: MarkTones = { top: '#ffc46b', middle: '#f7a541', bottom: '#dd8420', edge: '#7a430a' }

const marks = {
  projectshq: {
    viewBox: '16 13.5 33 37',
    markup: '<rect x="17.5" y="15" width="9" height="34" rx="4.5" fill="#121317"/><rect x="29.5" y="15" width="18" height="20" rx="6.5" fill="#121317"/>',
    tones: PAPER,
  },
  bughq: {
    viewBox: '10 8 42 47',
    markup: '<path d="M38.1 16 C38.3 12.2 38.8 9.4 40.1 9.2 C41.4 9 41.8 12 40.6 16.3 C42 16.8 43.3 17.7 44.3 18.7 C47.8 16 50.7 15.2 51.1 16.5 C51.4 17.9 48.9 19.3 45.4 21 C46.9 23.8 47.1 27 45.8 30 C48.4 35.2 47.9 41.7 44.2 47 C39.5 54 30.2 55.7 23 51 C22.4 50.6 22.3 49.9 22.7 49.3 L33 33.9 C33.6 33.2 33.4 32.4 32.7 31.9 C32.1 31.5 31.2 31.6 30.7 32.4 L20.4 47.7 C20 48.3 19.2 48.5 18.7 48.1 C11.6 43.2 9.7 33.9 14.4 26.9 C18 21.5 23.8 18.7 29.6 19.1 C31.9 16.7 35 15.7 38.1 16Z" fill="#fff1f3"/><circle cx="26.4" cy="27.4" r="3.6" fill="#7a2621"/><circle cx="19.6" cy="35.7" r="3.8" fill="#7a2621"/><circle cx="35.7" cy="42.9" r="3.7" fill="#7a2621"/>',
    tones: { top: '#ef8287', middle: '#d0484f', bottom: '#8c2a28', edge: '#4d1412' },
  },
  analyticshq: {
    viewBox: '0 0 24 24',
    markup: '<rect x="1.5" y="15" width="4.4" height="8" rx="1.2" fill="#b9d3ff"/><rect x="7.4" y="11.5" width="4.4" height="11.5" rx="1.2" fill="#cfe1ff"/><rect x="13.3" y="13.5" width="4.4" height="9.5" rx="1.2" fill="#b9d3ff"/><rect x="19.2" y="7" width="4.4" height="16" rx="1.2" fill="#ffffff"/><path d="M2 9.5 8.6 4.6 14 7.6 21 2" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    tones: { top: '#6ba6ff', middle: '#3b6ff0', bottom: '#24399f', edge: '#141f5c' },
  },
  statushq: {
    viewBox: '4 6 56 56',
    markup: '<path d="M7 34h9l6-15 9 29 6-21 4.5 10H57" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>',
    tones: { top: '#5fcf98', middle: '#2f9d6c', bottom: '#19603f', edge: '#0b3623' },
  },
  commshq: {
    viewBox: '0 0 24 24',
    markup: '<rect x="1" y="4" width="22" height="16.5" rx="3" fill="#ffffff"/><path d="M3 6.8 12 14 21 6.8" fill="none" stroke="#1f7f74" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
    tones: { top: '#6fd0c2', middle: '#2f9a8c', bottom: '#175c53', edge: '#0a332e' },
  },
  loghq: {
    viewBox: '9 8 46 50',
    markup: '<path d="M14 30a18 18 0 0 1 36 0H14Z" fill="#fff6e3"/><rect x="9.5" y="34" width="45" height="5.5" rx="2.7" fill="#f9ead1"/><rect x="18.5" y="43" width="27" height="5.5" rx="2.7" fill="#dcdfe2"/><rect x="25" y="52" width="14" height="5" rx="2.5" fill="#b3bece"/>',
    tones: { top: '#71809b', middle: '#3f4d66', bottom: '#1c2639', edge: '#0d1320' },
  },
  support: {
    viewBox: '0 0 24 24',
    markup: '<path d="M4.2 2.5V21.5M4.2 14.5a5 5 0 0 1 10 0V21.5" fill="none" stroke="#ffffff" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="20.2" cy="4.2" r="2.8" fill="#8ffbe4"/>',
    tones: { top: '#3fae97', middle: '#1b7564', bottom: '#0b453b', edge: '#052620' },
  },
  mapshq: {
    viewBox: '13 6 44 44',
    markup: '<path d="M35 7c-9.4 0-17 7.6-17 17 0 4.9 2.1 9.4 5.6 12.5L35 48l11.4-11.5c3.5-3.1 5.6-7.6 5.6-12.5C52 14.6 44.4 7 35 7z" fill="#ffffff"/><circle cx="35" cy="24" r="6.8" fill="#0d7377"/>',
    tones: { top: '#2fa3a6', middle: '#0d7377', bottom: '#08484b', edge: '#042a2c' },
  },
  hqorgs: { viewBox: '100 96 316 316', markup: HQ_LETTERS, tones: INK },
  stacks: {
    viewBox: '0 0 24 24',
    markup: `<path d="${STACKS_S}" fill="#f4f5f7"/>`,
    tones: { top: '#2f6fdd', middle: '#0a47b0', bottom: '#00296b', edge: '#00153a' },
  },
  // The packages share the framework's mark, blue on white, as their own sites do.
  stacksPackage: { viewBox: '0 0 24 24', markup: `<path d="${STACKS_S}" fill="#0a0abc"/>`, tones: PAPER },
  dtsx: {
    viewBox: '0 0 24 24',
    markup: '<path d="M4.5 3.5 19.5 20.5M19.5 3.5 4.5 20.5" fill="none" stroke="#ffffff" stroke-width="5" stroke-linecap="square"/>',
    tones: { top: '#6f97ff', middle: '#2e62f6', bottom: '#1b3fb4', edge: '#0e2268' },
  },
  home: { viewBox: '9 5 46 54', markup: HOME_CUBE, tones: { top: '#3d3733', middle: '#1f1c1a', bottom: '#131211', edge: '#080707' } },
  homeEcosystem: { viewBox: '9 5 46 54', markup: HOME_CUBE, tones: PAPER },
  homeOs: {
    viewBox: '12 12 40 40',
    markup: '<path d="M32 13 13 29v22h13V38.5h12V51h13V29Z" fill="#ffffff"/>',
    tones: { top: '#8390e0', middle: '#5c6bc0', bottom: '#3b478f', edge: '#20285a' },
  },
  zigJs: { viewBox: '9 10 30 29', markup: `<path d="${ZIG_Z}" fill="#171a17"/>`, tones: AMBER },
  zigUtils: { viewBox: '9 10 30 29', markup: `<path d="${ZIG_Z}" fill="#f7a541"/>`, tones: INK },
  // One way in, two ways out.
  zigRouting: {
    viewBox: '0 0 24 24',
    markup: '<path d="M2.5 12H9L15 5H20.5M9 12 15 19H20.5" fill="none" stroke="#171a17" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="3.5" cy="12" r="3" fill="#171a17"/><circle cx="20.5" cy="5" r="3" fill="#171a17"/><circle cx="20.5" cy="19" r="3" fill="#171a17"/>',
    tones: AMBER,
  },
  craft: {
    viewBox: '0 0 24 24',
    markup: '<path d="M12 1 21.5 6.5 12 12 2.5 6.5Z" fill="#ffffff"/><path d="M2.5 8.5 11 13.4V23L2.5 18Z" fill="#c9e9ff"/><path d="M21.5 8.5 13 13.4V23L21.5 18Z" fill="#8fd0fb"/>',
    tones: { top: '#4db7f2', middle: '#0284c7', bottom: '#075985', edge: '#04304a' },
  },
  pantry: {
    viewBox: '3 2 27 28',
    markup: '<path d="M5.5 26V6.6C5.5 5.16 6.66 4 8.1 4H20.4C24.38 4 27.6 7.22 27.6 11.2V12.6C27.6 16.58 24.38 19.8 20.4 19.8H11" fill="none" stroke="#6ecbfb" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/><rect x="10.6" y="8.8" width="5" height="6.8" rx="1.5" fill="#7dd3fc"/><rect x="17.6" y="10.6" width="4.8" height="5" rx="1.5" fill="#3d86b5"/><rect x="11" y="24.4" width="15.2" height="3.4" rx="1.7" fill="#3d86b5"/>',
    tones: { top: '#343d4d', middle: '#181e28', bottom: '#0d1016', edge: '#05070a' },
  },
  den: {
    viewBox: '0 0 24 24',
    markup: '<path d="M1 21C2.5 9 6 3 12 3S21.5 9 23 21Z" fill="#2e1810"/><path d="M4.5 19.5a7.5 5.8 0 0 1 15 0Z" fill="#ff8c2e"/><path d="M12.5 19.5a3.5 3.5 0 0 1 7 0Z" fill="#fff0d4"/><path d="M15 14.5 17 11.5 18.8 15Z" fill="#ff8c2e"/>',
    tones: { top: '#ff9a4a', middle: '#f25c19', bottom: '#b8390d', edge: '#5e1a04' },
  },
} satisfies Record<string, ProjectMark>

const REPOSITORY_MARKS: Readonly<Record<string, ProjectMark>> = {
  'hqorgs/projectshq': marks.projectshq,
  'hqorgs/bughq': marks.bughq,
  'hqorgs/analyticshq': marks.analyticshq,
  'hqorgs/statushq': marks.statushq,
  'hqorgs/commshq': marks.commshq,
  'hqorgs/loghq': marks.loghq,
  'hqorgs/hq.support': marks.support,
  'hqorgs/mapshq': marks.mapshq,
  'hqorgs/hqorgs.com': marks.hqorgs,
  'stacksjs/stacks': marks.stacks,
  'stacksjs/dtsx': marks.dtsx,
  'home-lang/home': marks.home,
  'home-lang/home-os': marks.homeOs,
  'zig-utils/zig-js': marks.zigJs,
  'zig-utils/zig-routing': marks.zigRouting,
  'craft-native/craft': marks.craft,
  'pantry-pm/pantry': marks.pantry,
  'pickier/pickier': marks.stacksPackage,
  'den-shell/den': marks.den,
}

/** Projects that gather a whole organization have no repository of their own to go by. */
const COLLECTION_MARKS: Readonly<Record<string, ProjectMark>> = {
  hqsdksintegrations: marks.hqorgs,
  stacksjspackages: marks.stacksPackage,
  homeecosystem: marks.homeEcosystem,
  zigutils: marks.zigUtils,
}

const FALLBACK_COLOR = '#64748b'

function channels(color: string | null | undefined): [number, number, number] {
  const hex = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(color ?? '').trim())
  return hex ? hex.slice(1).map(part => Number.parseInt(part, 16)) as [number, number, number] : channels(FALLBACK_COLOR)
}

function mix(from: readonly number[], to: number, amount: number): string {
  return `#${from.map(channel => Math.round(channel + (to - channel) * amount).toString(16).padStart(2, '0')).join('')}`
}

function luminance(color: readonly number[]): number {
  const [red, green, blue] = color.map((channel) => {
    const part = channel / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function letterMark(name: string, color: string | null | undefined): ProjectMark {
  const plate = channels(color)
  const letter = [...name.trim()].find(char => /[\p{L}\p{N}]/u.test(char))?.toUpperCase() ?? '#'
  // The better of black and white on this color, by contrast.
  const light = 1.05 / (luminance(plate) + 0.05) >= (luminance(plate) + 0.05) / 0.05
  return {
    viewBox: '0 0 24 24',
    markup: `<text x="12" y="19.5" text-anchor="middle" font-size="21" font-weight="700" fill="${light ? '#ffffff' : '#15171c'}">${letter}</text>`,
    tones: { top: mix(plate, 255, 0.24), middle: mix(plate, 0, 0), bottom: mix(plate, 0, 0.24), edge: mix(plate, 0, 0.62) },
  }
}

const letterMarks = new Map<string, ProjectMark>()

/** A project's icon. The same project gives the same object, so a row that has not changed is not drawn again. */
export function projectMark(project: MarkedProject): ProjectMark {
  const repository = project.github_repo_full_name?.toLowerCase()
  const known = repository
    ? REPOSITORY_MARKS[repository]
    : COLLECTION_MARKS[project.name.toLowerCase().replace(/[^a-z\d]/g, '')]
  if (known)
    return known
  const key = `${project.color}|${project.name.trim().slice(0, 4)}`
  let mark = letterMarks.get(key)
  if (!mark)
    letterMarks.set(key, mark = letterMark(project.name, project.color))
  return mark
}

const drawnIcons = new Map<ProjectMark, string>()

/** A project's icon for a web page: its mark on the plate the Mac app draws. */
export function projectIconHtml(project: MarkedProject): string {
  const mark = projectMark(project)
  let html = drawnIcons.get(mark)
  if (!html) {
    const { top, middle, bottom, edge } = mark.tones
    html = `<span class="phq-project-icon" style="background: linear-gradient(${top}, ${middle} 45%, ${bottom}); --edge: ${edge}"><svg viewBox="${mark.viewBox}" aria-hidden="true">${mark.markup}</svg></span>`
    drawnIcons.set(mark, html)
  }
  return html
}
