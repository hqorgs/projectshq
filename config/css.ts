import type { CssOptions } from '@stacksjs/ts-css/engine'

interface Palette {
  bg: string
  panel: string
  panel2: string
  border: string
  border2: string
  text: string
  text2: string
  text3: string
  accent: string
  accentInk: string
  accentSoft: string
  ok: string
  warn: string
  danger: string
}

const light: Palette = {
  bg: '#faf9fc',
  panel: '#ffffff',
  panel2: '#f3f1f8',
  border: 'rgba(35, 40, 79, 0.11)',
  border2: 'rgba(35, 40, 79, 0.07)',
  text: '#161936',
  text2: '#4b4c6b',
  text3: '#736f8c',
  accent: '#403D6E',
  accentInk: '#ffffff',
  accentSoft: 'rgba(64, 61, 110, 0.11)',
  ok: '#16a34a',
  warn: '#d97706',
  danger: '#D7585E',
}

const dark: Palette = {
  bg: '#0f1123',
  panel: '#171a33',
  panel2: '#1f2342',
  border: 'rgba(219, 162, 158, 0.15)',
  border2: 'rgba(130, 104, 151, 0.14)',
  text: '#f7f4f9',
  text2: '#c9c1d6',
  text3: '#8f88a8',
  accent: '#826897',
  accentInk: '#ffffff',
  accentSoft: 'rgba(130, 104, 151, 0.22)',
  ok: '#4ade80',
  warn: '#F4C99E',
  danger: '#DBA29E',
}

function vars(p: Palette): string {
  return [
    `--bg: ${p.bg}`,
    `--panel: ${p.panel}`,
    `--panel-2: ${p.panel2}`,
    `--border: ${p.border}`,
    `--border-2: ${p.border2}`,
    `--text: ${p.text}`,
    `--text-2: ${p.text2}`,
    `--text-3: ${p.text3}`,
    `--accent: ${p.accent}`,
    `--accent-ink: ${p.accentInk}`,
    `--accent-soft: ${p.accentSoft}`,
    `--indigo-deep: #23284F`,
    `--indigo-mid: #403D6E`,
    `--indigo-plum: #826897`,
    `--indigo-rose: #DBA29E`,
    `--indigo-peach: #F4C99E`,
    `--gradient-indigo-hour: linear-gradient(135deg, #23284F 0%, #403D6E 25%, #826897 50%, #DBA29E 75%, #F4C99E 100%)`,
    `--gradient-indigo-hour-deep: linear-gradient(160deg, #23284F 0%, #403D6E 45%, #826897 100%)`,
    `--ok: ${p.ok}`,
    `--warn: ${p.warn}`,
    `--danger: ${p.danger}`,
  ].join('; ')
}

const themeCss = [
  `:root { ${vars(light)}; --sans: 'Space Grotesk', ui-sans-serif, system-ui, -apple-system, sans-serif; --mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; }`,
  `@media (prefers-color-scheme: dark) { :root { ${vars(dark)}; } }`,
  `:root[data-theme="dark"] { ${vars(dark)}; }`,
  `:root[data-theme="light"] { ${vars(light)}; }`,
  `body { background: var(--bg); color: var(--text); font-family: var(--sans); -webkit-font-smoothing: antialiased; }`,
  `.mono { font-family: var(--mono); font-variant-numeric: tabular-nums; }`,
  `.panel { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; }`,
  `.panel-subtle { background: var(--panel-2); border: 1px solid var(--border-2); border-radius: 12px; }`,
  `.pill { border-radius: 9999px; transition: border-color .15s ease, background-color .15s ease, color .15s ease; }`,
  `.text-ink { color: var(--text); }`,
  `.text-muted { color: var(--text-2); }`,
  `.text-subtle { color: var(--text-3); }`,
  `.border-line { border-color: var(--border); }`,
  `.bg-canvas { background: var(--bg); }`,
  `.bg-surface { background: var(--panel); }`,
  `.bg-recessed { background: var(--panel-2); }`,
  `.bg-indigo-hour { background: var(--gradient-indigo-hour); }`,
  `.bg-indigo-hour-deep { background: var(--gradient-indigo-hour-deep); }`,
  `.text-indigo-hour { background: linear-gradient(120deg, #403D6E 0%, #826897 52%, #DBA29E 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }`,
  `:root[data-theme="dark"] .text-indigo-hour { background: linear-gradient(120deg, #9d82b5 0%, #DBA29E 55%, #F4C99E 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }`,
  `.btn-primary { background: linear-gradient(135deg, #23284F 0%, #403D6E 55%, #826897 100%); color: var(--accent-ink); border: 1px solid rgba(130, 104, 151, 0.55); border-radius: 10px; font-weight: 600; transition: opacity .15s ease, transform .1s ease, box-shadow .15s ease; }`,
  `.btn-primary:hover { opacity: 0.94; box-shadow: 0 8px 22px -10px rgba(64, 61, 110, 0.55); }`,
  `.btn-primary:active { transform: translateY(1px); }`,
  `.btn-ghost { background: transparent; color: var(--text-2); border: 1px solid var(--border); border-radius: 10px; font-weight: 500; transition: border-color .15s ease, color .15s ease, background-color .15s ease; }`,
  `.btn-ghost:hover { color: var(--text); background: var(--panel-2); border-color: color-mix(in srgb, var(--indigo-plum) 40%, var(--border)); }`,
  `.phq-sidebar { background: linear-gradient(160deg, #23284F 0%, #2d315c 52%, #403D6E 100%); color: #ffffff; }`,
  `.phq-sidebar-overview { background: linear-gradient(160deg, #23284F 0%, #2d315c 52%, #403D6E 100%); }`,
  `.phq-sidebar-board { background: linear-gradient(160deg, #23284F 0%, #403D6E 54%, #6b5687 100%); }`,
  `.phq-sidebar-list { background: linear-gradient(160deg, #23284F 0%, #383766 54%, #5a4c7d 100%); }`,
  `.phq-sidebar-sprints { background: linear-gradient(160deg, #23284F 0%, #4d4476 54%, #826897 100%); }`,
  `.phq-sidebar-roadmap { background: linear-gradient(160deg, #23284F 0%, #454072 54%, #755d8e 100%); }`,
  `.phq-sidebar-github { background: linear-gradient(160deg, #1b1f40 0%, #23284F 54%, #403D6E 100%); }`,
  `.phq-card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; transition: border-color .15s ease, box-shadow .15s ease, transform .12s ease; }`,
  `.phq-card:hover { border-color: color-mix(in srgb, var(--indigo-plum) 48%, var(--border)); box-shadow: 0 8px 24px -14px rgba(35, 40, 79, 0.32); }`,
  `.phq-col-drop { border-color: var(--accent) !important; background: color-mix(in srgb, var(--accent) 8%, var(--panel-2)) !important; }`,
  `.phq-input { background: var(--panel); color: var(--text); border: 1px solid var(--border); border-radius: 10px; outline: none; transition: border-color .15s ease, box-shadow .15s ease; }`,
  `.phq-input::placeholder { color: var(--text-3); opacity: 1; }`,
  `.phq-input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }`,
  `@media (forced-colors: active) { .phq-input:focus { outline: 2px solid Highlight; } }`,
  `.phq-scroll::-webkit-scrollbar { height: 7px; width: 7px; }`,
  `.phq-scroll::-webkit-scrollbar-thumb { background: var(--border); border-radius: 9999px; }`,
].join('\n')

export default {
  content: [
    './resources/views/**/*.{stx,html}',
    './resources/**/*.{stx,html}',
    './storage/framework/defaults/resources/views/**/*.{stx,html}',
    './storage/framework/defaults/resources/components/**/*.{stx,html}',
    './node_modules/@stacksjs/error-handling/dist/views/**/*.{stx,html}',
  ],
  minify: false,
  preflights: [
    {
      getCSS: () => themeCss,
    },
  ],
  safelist: [
    'i-hugeicons-kanban',
    'i-hugeicons-git-branch',
    'i-hugeicons-github',
    'i-hugeicons-sparkles',
    'i-hugeicons-list-view',
    'i-hugeicons-timer-02',
    'i-hugeicons-calendar-03',
    'i-hugeicons-settings-02',
    'i-hugeicons-sun-03',
    'i-hugeicons-moon-02',
    'i-hugeicons-search-01',
    'i-hugeicons-plus-sign',
    'i-hugeicons-bug-01',
    'i-hugeicons-flag-02',
    'i-hugeicons-checkmark-circle-02',
    'i-hugeicons-refresh',
    'i-hugeicons-arrow-up-right-01',
    'i-hugeicons-logout-01',
    'i-hugeicons-menu-01',
    'i-hugeicons-cancel-01',
    'i-hugeicons-delete-02',
    'i-hugeicons-comment-01',
    'i-hugeicons-check-list',
    'i-hugeicons-layers-01',
    'i-hugeicons-folder-02',
    'i-hugeicons-arrow-right-01',
    'i-hugeicons-arrow-left-01',
    'i-hugeicons-clock-01',
    'i-hugeicons-link-01',
    'i-hugeicons-lock-key',
    'i-hugeicons-globe-02',
    'i-hugeicons-database-01',
  ],
} satisfies CssOptions
