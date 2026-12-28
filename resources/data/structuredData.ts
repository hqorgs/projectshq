/** JSON-LD for search engines. Pages put what they show into `structuredData`; resources/partials/head.stx writes it. */
export type StructuredData = Record<string, unknown>

export function breadcrumbs(siteUrl: string, trail: ReadonlyArray<readonly [name: string, path: string]>): StructuredData {
  return {
    '@type': 'BreadcrumbList',
    'itemListElement': trail.map(([name, path], index) => ({ '@type': 'ListItem', 'position': index + 1, name, 'item': `${siteUrl}${path}` })),
  }
}

export function softwareApplication(siteUrl: string, description: string): StructuredData {
  return {
    '@type': 'SoftwareApplication',
    'name': 'ProjectsHQ',
    description,
    'url': `${siteUrl}/`,
    'applicationCategory': 'BusinessApplication',
    'operatingSystem': 'Web, macOS',
    'offers': { '@type': 'Offer', 'price': '0', 'priceCurrency': 'USD' },
  }
}

/** One JSON-LD document, safe inside a `<script>`: `<` cannot close it. */
export function jsonLdDocument(items: StructuredData[]): string {
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': items }).replace(/</g, '\\u003c')
}
