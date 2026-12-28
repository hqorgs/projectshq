import { existsSync } from 'node:fs'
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
