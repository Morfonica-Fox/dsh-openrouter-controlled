/**
 * The facts the public REST API does not publish.
 *
 * `/api/v1/models/{id}/endpoints` returns prices, latency, throughput and the
 * service tier, but no data-handling policy, no provisional/BYOK flags and no
 * provider region — those only exist in the data OpenRouter's own model page
 * renders. That page is a Next.js app whose React Server Component payload
 * carries the complete endpoint objects, so one `RSC: 1` request per opened
 * model recovers them. `/api/v1/providers` supplies the region fallback.
 *
 * Everything here is best effort: a failure yields empty maps and the panel
 * keeps showing "unknown" instead of inventing a policy.
 *
 * @module dsh-openrouter/site
 */

import { attributionUserAgent } from './user-agent.js'

/** Model-page payloads are reused for this long. */
const PAGE_TTL_MS = 10 * 60 * 1000
/** A failed page read is retried after this long. */
const PAGE_FAILURE_TTL_MS = 2 * 60 * 1000
/** Provider directory rarely changes. */
const PROVIDERS_TTL_MS = 60 * 60 * 1000

/** Site that serves the model pages. */
export const SITE_ORIGIN = 'https://openrouter.ai'

/** @param {unknown} value @returns {value is Record<string, any>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * The site origin to read pages from: the configured endpoint when it is
 * OpenRouter itself, otherwise nothing (a relay has no model pages).
 * @param {string} baseUrl - the resolved API endpoint root.
 * @returns the origin, or an empty string.
 */
export function siteOriginFor(baseUrl) {
  try {
    const url = new URL(baseUrl)
    return url.hostname.endsWith('openrouter.ai') ? url.origin : ''
  } catch {
    return ''
  }
}

/**
 * Read a `{key:boolean}` block of the flight payload.
 * @param {string} text - the braces' contents.
 */
function policyFrom(text) {
  const pick = (key) => {
    const match = new RegExp(`"${key}"\\s*:\\s*(true|false)`).exec(text)
    return match === null ? null : match[1] === 'true'
  }
  const requiresUserIDs = pick('requiresUserIDs')
  return {
    trains: pick('training'),
    trainsOpenRouter: pick('trainingOpenRouter'),
    retainsPrompts: pick('retainsPrompts'),
    safetyRetention: pick('safetyRetention'),
    canPublish: pick('canPublish'),
    requiresUserIDs,
  }
}

/**
 * Pair every policy block in the flight payload with the endpoint it belongs to.
 *
 * The payload embeds the endpoint objects in order, so the nearest preceding
 * `tag` (or, failing that, `provider_name`) names the owner. Both the
 * endpoint-level `data_policy` and the provider block's `dataPolicy` are read;
 * they agree, and whichever appears first wins.
 * @param {string} text - the decoded flight payload.
 */
export function parsePolicies(text) {
  const anchors = []
  const anchorRe = /"(tag|provider_name)"\s*:\s*"([^"]+)"/g
  let match
  while ((match = anchorRe.exec(text)) !== null) {
    anchors.push({ index: match.index, kind: match[1], name: match[2] })
  }
  const byTag = new Map()
  const byProvider = new Map()
  const policyRe = /"data_?[Pp]olicy"\s*:\s*\{([^{}]*)\}/g
  while ((match = policyRe.exec(text)) !== null) {
    const policy = policyFrom(match[1])
    let owner = null
    for (let index = anchors.length - 1; index >= 0; index -= 1) {
      const candidate = anchors[index]
      if (candidate.index < match.index) {
        owner = candidate
        break
      }
    }
    if (owner === null) continue
    if (owner.kind === 'tag') byTag.set(owner.name, policy)
    else byProvider.set(owner.name, policy)
  }
  return { byTag, byProvider }
}

/**
 * One reader for the site-only facts, with per-model caches.
 * @param {{ logger?: any }} options - diagnostics sink.
 */
export function createSiteReader({ logger } = {}) {
  /** @type {Map<string, { at: number, byTag: Map<string, any>, byProvider: Map<string, any>, failed: boolean }>} */
  const pages = new Map()
  /** @type {Map<string, { at: number, rows: any[] }>} */
  const providersByOrigin = new Map()

  const headers = () => ({
    'user-agent': attributionUserAgent(),
    accept: 'text/x-component',
    rsc: '1',
  })

  /**
   * The policy maps for one model, cached.
   * @param {{ origin: string, model: string, signal?: AbortSignal }} request - read options.
   */
  const policiesFor = async ({ origin, model, signal }) => {
    if (origin === '' || model === '') return { byTag: new Map(), byProvider: new Map() }
    const key = `${origin}|${model}`
    const cached = pages.get(key)
    if (cached !== undefined) {
      const ttl = cached.failed ? PAGE_FAILURE_TTL_MS : PAGE_TTL_MS
      if (Date.now() - cached.at < ttl) return cached
    }
    try {
      const response = await fetch(`${origin}/${model.split('/').map(encodeURIComponent).join('/')}`, {
        headers: headers(),
        signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const text = await response.text()
      const parsed = parsePolicies(text)
      const entry = { at: Date.now(), ...parsed, failed: false }
      pages.set(key, entry)
      return entry
    } catch (error) {
      logger?.warn?.(`dsh-openrouter: could not read the model page for ${model}:`, error?.message ?? error)
      const entry = { at: Date.now(), byTag: new Map(), byProvider: new Map(), failed: true }
      pages.set(key, entry)
      return entry
    }
  }

  /**
   * Provider directory rows (region fallback), cached per origin.
   * @param {{ origin: string, baseUrl: string, apiKey?: string, signal?: AbortSignal }} request - read options.
   */
  const providersFor = async ({ origin, baseUrl, apiKey, signal }) => {
    if (origin === '') return []
    const cached = providersByOrigin.get(origin)
    if (cached !== undefined && Date.now() - cached.at < PROVIDERS_TTL_MS) return cached.rows
    try {
      const response = await fetch(`${baseUrl}/providers`, {
        headers: {
          'user-agent': attributionUserAgent(),
          accept: 'application/json',
          ...(apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` }),
        },
        signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.json()
      const rows = isRecord(payload) && Array.isArray(payload.data) ? payload.data : []
      providersByOrigin.set(origin, { at: Date.now(), rows })
      return rows
    } catch (error) {
      logger?.warn?.('dsh-openrouter: could not read the provider directory:', error?.message ?? error)
      providersByOrigin.set(origin, { at: Date.now(), rows: [] })
      return []
    }
  }

  /** Drop every cached read. */
  const clear = () => {
    pages.clear()
    providersByOrigin.clear()
  }

  return { policiesFor, providersFor, clear }
}

/**
 * The region one endpoint serves, from the provider directory when the tag does
 * not name one: `datacenters` first, then `headquarters`.
 * @param {string} residency - the tag-derived residency ('' when none).
 * @param {string} tag - the endpoint tag.
 * @param {Array<Record<string, any>>} providers - the directory rows.
 */
export function residencyFrom(residency, tag, providers) {
  if (residency !== '') return residency
  const slug = tag.split('/')[0]
  const row = providers.find((entry) => isRecord(entry) && entry.slug === slug)
  if (row === undefined) return ''
  const zones = Array.isArray(row.datacenters) ? row.datacenters.map((value) => String(value).toLowerCase()) : []
  const headquarters = String(row.headquarters ?? '').toLowerCase()
  const all = zones.concat(headquarters === '' ? [] : [headquarters])
  if (all.some((zone) => /^eu/.test(zone))) return 'eu'
  if (all.some((zone) => /^us/.test(zone))) return 'us'
  return ''
}
