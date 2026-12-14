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
  bg: '#fbfbfd',
  panel: '#ffffff',
  panel2: '#f4f6fa',
  border: 'rgba(15, 23, 42, 0.09)',
  border2: 'rgba(15, 23, 42, 0.06)',
  text: '#0b0f19',
  text2: '#4b5565',
  text3: '#667085',
  accent: '#2563eb',
  accentInk: '#ffffff',
  accentSoft: 'rgba(37, 99, 235, 0.10)',
  ok: '#16a34a',
  warn: '#d97706',
  danger: '#e11d48',
}

const dark: Palette = {
  bg: '#090b11',
  panel: '#10131c',
  panel2: '#151925',
  border: 'rgba(148, 163, 184, 0.13)',
  border2: 'rgba(148, 163, 184, 0.08)',
  text: '#f3f5f9',
  text2: '#b3bccb',
  text3: '#7b879a',
  accent: '#3b82f6',
  accentInk: '#ffffff',
  accentSoft: 'rgba(59, 130, 246, 0.16)',
  ok: '#4ade80',
  warn: '#fbbf24',
  danger: '#fb7185',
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
  `.btn-primary { background: var(--accent); color: var(--accent-ink); border: 1px solid var(--accent); border-radius: 10px; font-weight: 600; transition: opacity .15s ease, transform .1s ease; }`,
  `.btn-primary:hover { opacity: 0.92; }`,
  `.btn-primary:active { transform: translateY(1px); }`,
  `.btn-ghost { background: transparent; color: var(--text-2); border: 1px solid var(--border); border-radius: 10px; font-weight: 500; transition: border-color .15s ease, color .15s ease, background-color .15s ease; }`,
  `.btn-ghost:hover { color: var(--text); background: var(--panel-2); }`,
  `.phq-sidebar { background: linear-gradient(160deg, #1d4ed8 0%, #172554 52%, #0b1120 100%); color: #ffffff; }`,
  `.phq-sidebar-overview { background: linear-gradient(160deg, #1d4ed8 0%, #1e3a8a 52%, #0f172a 100%); }`,
  `.phq-sidebar-board { background: linear-gradient(160deg, #c2410c 0%, #7c2d12 52%, #290e05 100%); }`,
  `.phq-sidebar-list { background: linear-gradient(160deg, #6d28d9 0%, #4c1d95 52%, #1e0b40 100%); }`,
  `.phq-sidebar-sprints { background: linear-gradient(160deg, #4338ca 0%, #312e81 52%, #16143b 100%); }`,
  `.phq-sidebar-roadmap { background: linear-gradient(160deg, #047857 0%, #065f46 52%, #022c22 100%); }`,
  `.phq-sidebar-github { background: linear-gradient(160deg, #0f766e 0%, #115e59 52%, #042f2e 100%); }`,
  `.phq-card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; transition: border-color .15s ease, box-shadow .15s ease, transform .12s ease; }`,
  `.phq-card:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); box-shadow: 0 6px 20px -12px rgba(15, 23, 42, 0.25); }`,
  `.phq-col-drop { border-color: var(--accent) !important; background: color-mix(in srgb, var(--accent) 6%, var(--panel-2)) !important; }`,
  `.phq-input { background: var(--panel); color: var(--text); border: 1px solid var(--border); border-radius: 10px; outline: none; transition: border-color .15s ease; }`,
  `.phq-input:focus { border-color: var(--accent); }`,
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
