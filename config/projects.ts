export interface TeamProject {
  slug: string
  name: string
  keyPrefix: string
  description?: string
  color?: string
}

export interface ProjectsConfig {
  teams: Record<number, TeamProject[]>
}

declare module '@stacksjs/types' {
  interface ConfigNamespaces {
    projects: ProjectsConfig
  }
}

// Use the numeric IDs returned by /api/workspace. Each project owns one
// shared board. A slug is stable within its team, including after archival.
const projects: ProjectsConfig = {
  teams: {
    // 42: [
    //   { slug: 'website', name: 'Website', keyPrefix: 'WEB', color: '#0891b2' },
    //   { slug: 'mobile', name: 'Mobile', keyPrefix: 'APP', color: '#6366f1' },
    // ],
  },
}

export default projects

export function teamProjects(teamId: number): TeamProject[] {
  const entries = projects.teams[teamId] ?? []
  const slugs = new Set<string>()
  for (const project of entries) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project.slug) || /^member-\d+$/.test(project.slug)
      || project.slug.length > 120 || slugs.has(project.slug)
      || !project.name.trim() || project.name.length > 120
      || !/^[A-Z0-9]{1,8}$/.test(project.keyPrefix)
      || (project.color !== undefined && !/^#[\da-f]{6}$/i.test(project.color))
      || (project.description?.length ?? 0) > 500)
      throw new Error(`Invalid or duplicate project in config/projects.ts for team ${teamId}: ${project.slug}`)
    slugs.add(project.slug)
  }
  return entries
}
