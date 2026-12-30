import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { rowKeeper } from '../../resources/shared/keep-rows'
import { projectIconHtml, projectMark } from '../../resources/shared/project-marks'

describe('project icons', () => {
  it('knows a project by its repository, whatever it is called', () => {
    const mark = projectMark({ name: 'BugHQ', github_repo_full_name: 'hqorgs/bughq' })
    expect(projectMark({ name: 'Renamed', github_repo_full_name: 'HQOrgs/BugHQ', color: '#ff0000' })).toBe(mark)
    expect(projectMark({ name: 'BugHQ', github_repo_full_name: 'someone/else' })).not.toBe(mark)
  })

  it('knows the collections by name, before and after their spelling was fixed', () => {
    expect(projectMark({ name: 'StacksJS Packages' })).toBe(projectMark({ name: 'Stacks.js Packages' }))
    expect(projectMark({ name: 'Zig Utils' })).toBe(projectMark({ name: 'zig-utils' }))
    expect(projectMark({ name: 'zig-utils' }).markup).not.toContain('<text')
  })

  it('gives any other project its first letter, readable on its own color', () => {
    const dark = projectMark({ name: 'mobile', color: '#1e3a8a' })
    expect(dark.markup).toContain('>M</text>')
    expect(dark.markup).toContain('fill="#ffffff"')
    expect(dark.tones.middle).toBe('#1e3a8a')
    expect(projectMark({ name: 'mobile', color: '#fde047' }).markup).toContain('fill="#15171c"')
    expect(projectMark({ name: '(Über)', color: null }).markup).toContain('>Ü</text>')
    expect(projectMark({ name: '<b>', color: 'tomato' }).markup).toContain('>B</text>')
    expect(projectMark({ name: '  ' }).markup).toContain('>#</text>')
    expect(projectMark({ name: 'mobile', color: '#1e3a8a' })).toBe(dark)
  })
})

describe('project icons on the web', () => {
  it('draws the website\'s own mark for ProjectsHQ, and nothing a name could break out of', () => {
    const mark = [...readFileSync('public/favicon.svg', 'utf8').matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)"/g)].slice(-2).map(match => match[0])
    const html = projectIconHtml({ name: 'ProjectsHQ', github_repo_full_name: 'hqorgs/projectshq' })
    expect(mark).toHaveLength(2)
    for (const shape of mark)
      expect(html).toContain(shape)
    expect(projectIconHtml({ name: '"><script>', color: '"><img>' })).not.toMatch(/<script|<img/)
  })
})

describe('kept rows', () => {
  it('hands back the same object until a row says something new', () => {
    const keep = rowKeeper<{ id: string, count: number, hint?: string }>()
    const [a, b] = keep([{ id: 'a', count: 1 }, { id: 'b', count: 2 }])
    const next = keep([{ id: 'b', count: 2 }, { id: 'a', count: 5 }])
    expect(next[0]).toBe(b!)
    expect(next[1]).not.toBe(a!)
    expect(next[1]).toEqual({ id: 'a', count: 5 })
    expect(keep([{ id: 'b', count: 2, hint: undefined }])[0]).not.toBe(b!)
  })
})
