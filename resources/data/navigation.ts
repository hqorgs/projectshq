/** Links the marketing header and footer share. The menus themselves come from the feature, use case and competitor lists. */
import { competitors } from './competitors'
import { features } from './features'
import { useCases } from './useCases'

export const repositoryUrl = 'https://github.com/hqorgs/projectshq'
export const releasesUrl = `${repositoryUrl}/releases`

export interface NavLink {
  label: string
  href: string
  external?: boolean
}

const feature = (slug: string): NavLink => {
  const found = features.find(item => item.slug === slug)!
  return { label: found.name, href: `/features/${slug}` }
}

export const footerGroups: Array<{ label: string, links: NavLink[] }> = [
  {
    label: 'Product',
    links: [...['boards', 'cycles', 'roadmap', 'triage', 'github-sync', 'pull-requests', 'mac-app'].map(feature), { label: 'All features', href: '/features' }],
  },
  {
    label: 'Use cases',
    links: useCases.map(item => ({ label: item.name, href: `/use-cases/${item.slug}` })),
  },
  {
    label: 'Compare',
    links: [...competitors.map(item => ({ label: `ProjectsHQ and ${item.name}`, href: `/compare/${item.slug}` })), { label: 'All comparisons', href: '/compare' }],
  },
  {
    label: 'Developers',
    links: [
      feature('api-and-webhooks'),
      feature('deployments'),
      feature('self-hosting'),
      feature('import-export'),
      { label: 'Source on GitHub', href: repositoryUrl, external: true },
      { label: 'Releases', href: releasesUrl, external: true },
      { label: 'Report a problem', href: `${repositoryUrl}/issues`, external: true },
    ],
  },
]

/** The addresses of the pages drawn from data, for the sitemap. */
export const dynamicPages: string[] = [
  ...features.map(item => `/features/${item.slug}`),
  ...useCases.map(item => `/use-cases/${item.slug}`),
  ...competitors.map(item => `/compare/${item.slug}`),
]
