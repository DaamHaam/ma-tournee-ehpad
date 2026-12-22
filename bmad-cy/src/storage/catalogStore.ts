import { useSyncExternalStore } from 'react'
import seed from '../domain/catalogSeed.json'
import { latestCatalog, parsePublished, registerCatalog, subscribeCatalogs, type PublishedCatalog } from '../domain/catalog'
import { db } from './database'

// Catalogue des bilans : version embarquée, versions déjà reçues (réglages `catalog.<numéro>`), puis la dernière version publiée
// sur Convex, lue sans compte à chaque ouverture, en arrière-plan : `catalog:latest` (numéro seul), puis `catalog:published`
// seulement si elle est plus récente.
// Rien n’est jamais envoyé à Convex : la requête ne porte aucune donnée de l’appareil.
export const CATALOG_URL = 'https://keen-pig-304.eu-west-1.convex.cloud'
export const CATALOG_SETTING = 'catalog.'

const embedded = parsePublished(seed)
if (!embedded) throw new Error('Catalogue embarqué illisible')
registerCatalog(embedded)

export async function loadStoredCatalogs(): Promise<void> {
  for (const item of await db.settings.where('key').startsWith(CATALOG_SETTING).toArray()) {
    try { const published = parsePublished(JSON.parse(item.value)); if (published) registerCatalog(published) } catch { /* version abîmée : ignorée */ }
  }
}

// Dernière version publiée ; gardée seulement si elle est plus récente que la version actuelle et bien formée.
// Hors ligne ou en cas d’erreur, l’application continue avec ce qu’elle a.
export async function refreshCatalog(fetcher: typeof fetch = fetch, url = CATALOG_URL): Promise<PublishedCatalog | null> {
  const ask = (path: string) => fetcher(`${url}/api/query`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, args: {}, format: 'json' }) })
  try {
    // D’abord le numéro de la dernière version (quelques octets, organisateur v0.12.0) : la version complète (~200 Ko)
    // n’est téléchargée que si elle est plus récente. Sans réponse lisible (ancien organisateur), on lit la version.
    try {
      const head = await ask('catalog:latest')
      if (head.ok) {
        const info = await head.json() as { status?: string; value?: { number?: unknown } | null }
        const number = info.status === 'success' ? info.value?.number : undefined
        if (typeof number === 'number' && number <= latestCatalog().number) return null
      }
    } catch { /* numéro indisponible : lecture de la version complète */ }
    const response = await ask('catalog:published')
    if (!response.ok) return null
    const body = await response.json() as { status?: string; value?: unknown }
    const published = body.status === 'success' ? parsePublished(body.value) : null
    if (!published || published.number <= latestCatalog().number) return null
    await db.settings.put({ key: `${CATALOG_SETTING}${published.number}`, value: JSON.stringify(published) })
    registerCatalog(published)
    return published
  } catch { return null }
}

export function useLatestCatalog(): PublishedCatalog { return useSyncExternalStore(subscribeCatalogs, latestCatalog) }
