import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import { competitors } from '../../resources/data/competitors'
import { features } from '../../resources/data/features'
import { dynamicPages, footerGroups } from '../../resources/data/navigation'
import { screens } from '../../resources/data/screens'
import { jsonLdDocument } from '../../resources/data/structuredData'
import { useCases } from '../../resources/data/useCases'

const featureSlugs = new Set(features.map(item => item.slug))

describe('marketing content', () => {
  it('gives every page its own address', () => {
    expect(new Set(dynamicPages).size).toBe(dynamicPages.length)
    expect(dynamicPages.length).toBe(features.length + useCases.length + competitors.length)
    for (const page of dynamicPages)
      expect(page).toMatch(/^\/(?:features|use-cases|compare)\/[a-z0-9-]+$/)
  })

  it('links only to features and pages that exist', () => {
    for (const feature of features) {
      expect(feature.related).not.toContain(feature.slug)
      expect(feature.related.filter(slug => !featureSlugs.has(slug))).toEqual([])
    }
    for (const useCase of useCases)
      expect([...useCase.features, ...useCase.flow.map(step => step.feature)].filter(slug => !featureSlugs.has(slug))).toEqual([])

    const pages = new Set(['/features', '/use-cases', '/compare', ...dynamicPages])
    const internal = footerGroups.flatMap(group => group.links).filter(link => !link.external)
    expect(internal.filter(link => !pages.has(link.href))).toEqual([])
  })

  it('has a light and a dark image for every screen', () => {
    for (const name of Object.keys(screens)) {
      for (const theme of ['light', 'dark'])
        expect(existsSync(`public/images/product/${name}-${theme}.webp`)).toBe(true)
    }
    const used = [...features.map(item => item.screen), ...useCases.map(item => item.screen)].filter(name => name !== undefined)
    expect(used.filter(name => !(name in screens))).toEqual([])
  })

  it('keeps descriptions short enough for a search result', () => {
    for (const item of [...features, ...useCases, ...competitors])
      expect({ slug: item.slug, fits: item.summary.length <= 175 }).toEqual({ slug: item.slug, fits: true })
  })

  it('cites the other company for every comparison and says when to choose it', () => {
    for (const rival of competitors) {
      expect(rival.sources.length).toBeGreaterThan(0)
      expect(rival.sources.every(source => source.href.startsWith('https://'))).toBe(true)
      expect(rival.chooseThem.length).toBeGreaterThan(0)
    }
  })

  it('uses plain hyphens', () => {
    expect(JSON.stringify([features, useCases, competitors, screens, footerGroups])).not.toMatch(/[\u2013\u2014]/)
  })

  it('cannot close its script tag from inside structured data', () => {
    expect(jsonLdDocument([{ name: '</script>' }])).not.toContain('</script>')
  })
})

describe('brand icons', () => {
  /** Width, height and colour type of a PNG, from its header. */
  function png(path: string): { width: number, height: number, alpha: boolean } {
    const head = readFileSync(path).subarray(0, 26)
    return { width: head.readUInt32BE(16), height: head.readUInt32BE(20), alpha: head[25] === 4 || head[25] === 6 }
  }

  it('ships every icon the manifest names at the size it says', () => {
    const { icons } = JSON.parse(readFileSync('public/site.webmanifest', 'utf8')) as { icons: { src: string, sizes: string }[] }
    for (const icon of icons.filter(item => item.src.endsWith('.png'))) {
      const { width, height } = png(`public${icon.src}`)
      expect(`${width}x${height}`).toBe(icon.sizes)
    }
    expect(icons.every(icon => existsSync(`public${icon.src}`))).toBe(true)
  })

  it('keeps the app icon square and opaque, which the App Store requires', () => {
    expect(png('resources/desktop/icon.png')).toEqual({ width: 1024, height: 1024, alpha: false })
    expect(png('public/apple-touch-icon.png')).toEqual({ width: 180, height: 180, alpha: false })
  })

  it('gives the Mac app the website\'s mark and its light and dark colors', () => {
    const svg = readFileSync('public/favicon.svg', 'utf8')
    const website = (name: string) => [...svg.matchAll(new RegExp(`\\.${name} \\{ fill: #(\\w{6})`, 'g'))].map(match => match[1])
    const icon = JSON.parse(readFileSync('resources/desktop/AppIcon.icon/icon.json', 'utf8'))
    const fills = (item: { 'fill-specializations': { appearance?: string, value: { solid: string } }[] }) => item['fill-specializations']
      .filter(fill => fill.appearance !== 'tinted')
      .map(fill => fill.value.solid.replace('srgb:', '').split(',').slice(0, 3).map(part => Math.round(Number(part) * 255).toString(16).padStart(2, '0')).join(''))
    expect(fills(icon)).toEqual(website('tile'))
    expect(fills(icon.groups[0].layers[0])).toEqual(website('mark'))
    // The same two shapes, drawn on Apple's 1024 grid.
    const sizes = (text: string) => [...text.matchAll(/width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)"/g)].slice(-2).map(match => match.slice(1).map(Number))
    const mark = sizes(readFileSync('resources/desktop/AppIcon.icon/Assets/mark.svg', 'utf8'))
    expect(mark.map(shape => shape.map(side => Math.round(side / 17.92 * 10) / 10))).toEqual(sizes(svg))
  })

  it('draws the same mark in the component and in the files', () => {
    const shapes = (path: string) => [...readFileSync(path, 'utf8').matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)"/g)].map(match => match.slice(1).join(' ')).slice(-2)
    const mark = ['17.5 15 9 34 4.5', '29.5 15 18 20 6.5']
    for (const path of ['resources/components/BrandMark.stx', 'public/brand-mark.svg', 'public/favicon.svg', 'public/brand-glyph.svg'])
      expect({ path, shapes: shapes(path) }).toEqual({ path, shapes: mark })
  })
})
