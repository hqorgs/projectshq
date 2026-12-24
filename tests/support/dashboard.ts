import { resolve } from 'node:path'
import { renderTemplateString } from '@stacksjs/stx'
import ui from '../../config/ui'

const resources = resolve(import.meta.dir, '../..', ui.root)

/**
 * Render the real dashboard for a signed-in user. Only the server's auth gate
 * and the layout are left out, so a test needs no session, remote fonts or APIs.
 */
export async function renderDashboard(): Promise<string> {
  const path = resolve(resources, 'views/dashboard.stx')
  const template = (await Bun.file(path).text())
    .replace(/^[\s\S]*?<script client>/, '<script server>const authenticated = true; defineClientPayload({ authenticated })</script>\n<script client>')
    .replace('@endsection', '')
  const html = await renderTemplateString(template, path, {
    options: { partialsDir: resolve(resources, ui.partialsDir), componentsDir: resolve(resources, ui.componentsDir) },
  })
  // stx writes a failed include into the page instead of throwing.
  if (html.includes('include error:'))
    throw new Error(html.match(/[^\n]*include error:[^\n]*/)?.[0])
  return html
}
