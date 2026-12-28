import { resolve } from 'node:path'
import { renderTemplateString } from '@stacksjs/stx'
import { resolveThemeIds, themeCards, themeMetaColors, themeStyleTag } from '../../app/Support/web-theme'
import ui from '../../config/ui'

const resources = resolve(import.meta.dir, '../..', ui.root)

/**
 * Render the real dashboard for a signed-in user. Only the server's auth gate
 * and the layout are left out, so a test needs no session, remote fonts or APIs.
 */
export async function renderDashboard(cookies?: Record<string, string | undefined>): Promise<string> {
  const path = resolve(resources, 'views/dashboard.stx')
  const initialThemeIds = resolveThemeIds(cookies)
  const initialThemeMeta = themeMetaColors(cookies)
  const lightThemeCards = themeCards('light', initialThemeIds.light)
  const darkThemeCards = themeCards('dark', initialThemeIds.dark)
  const themeStyle = themeStyleTag(cookies)
  const template = (await Bun.file(path).text())
    .replace(
      /^[\s\S]*?<script client>/,
      `<script server>
const authenticated = true
const themeStyle = ${JSON.stringify(themeStyle)}
const initialThemeIds = ${JSON.stringify(initialThemeIds)}
const initialThemeMeta = ${JSON.stringify(initialThemeMeta)}
const lightThemeCards = ${JSON.stringify(lightThemeCards)}
const darkThemeCards = ${JSON.stringify(darkThemeCards)}
defineClientPayload({ authenticated, initialThemeIds, initialThemeMeta, lightThemeCards, darkThemeCards })
</script>\n<script client>`,
    )
    .replace('@endsection', '')
  const html = await renderTemplateString(template, path, {
    options: { partialsDir: resolve(resources, ui.partialsDir), componentsDir: resolve(resources, ui.componentsDir) },
  })
  // stx writes a failed include into the page instead of throwing.
  if (html.includes('include error:'))
    throw new Error(html.match(/[^\n]*include error:[^\n]*/)?.[0])
  return html
}
