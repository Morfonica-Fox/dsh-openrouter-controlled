/**
 * OpenRouter model catalog and per-model provider (endpoint) statistics.
 *
 * The LLM runtime needs `listModels`/`resolveModel` metadata before it will show
 * a route in the model selector, and the panel needs the endpoint list behind a
 * model. Both come from the same catalogue document, cached on disk so an
 * offline start still offers the models the last successful read found.
 *
 * @module dsh-openrouter/catalog
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createSiteReader, residencyFrom, siteOriginFor } from './site.js'
import { attributionUserAgent } from './user-agent.js'

/** Catalogue reads older than this are refreshed in the background. */
const CATALOG_TTL_MS = 10 * 60 * 1000
/** Endpoint statistics are shorter-lived than the model list. */
const ENDPOINTS_TTL_MS = 5 * 60 * 1000

/**
 * Models offered when neither the endpoint nor the cache can be read, so the
 * route still appears in the selector while the network is down.
 */
const SEED_MODELS = [
  { id: 'openai/gpt-4o-mini', name: 'OpenAI: GPT-4o mini', contextWindow: 128000 },
  { id: 'openai/gpt-4o', name: 'OpenAI: GPT-4o', contextWindow: 128000 },
  { id: 'anthropic/claude-3.5-sonnet', name: 'Anthropic: Claude 3.5 Sonnet', contextWindow: 200000 },
  { id: 'google/gemini-2.0-flash-001', name: 'Google: Gemini 2.0 Flash', contextWindow: 1000000 },
  { id: 'meta-llama/llama-3.3-70b-instruct', name: 'Meta: Llama 3.3 70B Instruct', contextWindow: 131072 },
  { id: 'deepseek/deepseek-chat', name: 'DeepSeek: DeepSeek V3', contextWindow: 163840 },
]

/** Fallbacks the harness declares when the endpoint gives nothing better. */
const FALLBACK_CONTEXT_WINDOW = 1_000_000
const FALLBACK_MAX_TOKENS = 64_000

/** Input modalities a model may declare. */
const MODALITIES = new Set(['text', 'image'])

/**
 * Normalize a configured base URL: no trailing slash, no `/chat/completions`.
 * @param {string} value - the configured base URL.
 * @returns the endpoint root.
 */
export function normalizeBaseUrl(value) {
  const text = String(value ?? '').trim().replace(/\/+$/, '')
  if (text === '') return ''
  return text.replace(/\/chat\/completions$/, '')
}

/** In-region hosts OpenRouter exposes; in-region routing is a host choice. */
export const REGION_BASE_URLS = {
  eu: 'https://eu.openrouter.ai/api/v1',
  us: 'https://us.openrouter.ai/api/v1',
}

/**
 * The endpoint root one request uses: an explicit base URL, else the in-region
 * host the panel selected, else the public endpoint.
 * @param {{ baseUrl?: string, region?: string }} state - the plugin state.
 * @param {string} fallback - the public endpoint.
 * @returns the endpoint root.
 */
/**
 * The regional host a request uses: the region picked in the filter bar of the
 * primary model's card (each model carries its own filter state now), or the
 * legacy root-level region for a model without its own filters.
 * @param {Record<string, any>} state - the stored document.
 * @returns `''`, `'eu'` or `'us'`.
 */
export function regionOf(state) {
  const models = Array.isArray(state?.routing?.models) ? state.routing.models : []
  const primary = typeof models[0] === 'string' ? models[0] : ''
  const entry = isRecord(state?.perModel) && primary !== '' && isRecord(state.perModel[primary]) ? state.perModel[primary] : null
  const filters = entry !== null && isRecord(entry.filters) ? entry.filters : null
  if (filters !== null) return filters.region === 'eu' || filters.region === 'us' ? filters.region : ''
  return state?.region === 'eu' || state?.region === 'us' ? state.region : ''
}

export function resolveBaseUrl(state, fallback) {
  const configured = normalizeBaseUrl(state?.baseUrl)
  if (configured !== '') return configured
  const region = regionOf(state)
  return region === '' ? fallback : REGION_BASE_URLS[region]
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value @returns {number | undefined} */
function positiveNumber(value) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number > 0 ? number : undefined
}

/**
 * Map one catalogue entry to the adapter's metadata plus what the panel shows.
 * @param {Record<string, unknown>} entry - one entry of the OpenRouter model list.
 */
export function toCatalogModel(entry) {
  const id = typeof entry.id === 'string' ? entry.id.trim() : ''
  if (id === '') return undefined
  const architecture = isRecord(entry.architecture) ? entry.architecture : {}
  const declared = Array.isArray(architecture.input_modalities) ? architecture.input_modalities : []
  const inputModalities = declared
    .map((value) => String(value))
    .filter((value) => MODALITIES.has(value))
    .filter((value, index, all) => all.indexOf(value) === index)
  const topProvider = isRecord(entry.top_provider) ? entry.top_provider : {}
  const reasoning = isRecord(entry.reasoning) ? entry.reasoning : {}
  const efforts = Array.isArray(reasoning.supported_efforts)
    ? reasoning.supported_efforts.map((value) => String(value)).filter((value) => value.trim() !== '')
    : []
  return {
    id,
    name: typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name.trim() : id,
    description: typeof entry.description === 'string' ? entry.description.slice(0, 240) : '',
    contextWindow: positiveNumber(entry.context_length) ?? positiveNumber(topProvider.context_length),
    maxCompletionTokens: positiveNumber(topProvider.max_completion_tokens),
    inputModalities: inputModalities.length > 0 ? inputModalities : ['text'],
    efforts,
    defaultEffort: typeof reasoning.default_effort === 'string' ? reasoning.default_effort : undefined,
    supportedParameters: Array.isArray(entry.supported_parameters)
      ? entry.supported_parameters.map((value) => String(value))
      : [],
  }
}

/**
 * The effort list the harness offers for one model, least effort first.
 * OpenRouter publishes its levels from easiest to hardest already.
 * @param {{ efforts: string[], defaultEffort?: string }} model - one catalogue entry.
 */
export function reasoningInfo(model) {
  if (model.efforts.length === 0) return undefined
  return {
    efforts: model.efforts.map((id) => ({ id, name: id })),
    defaultEffort: model.defaultEffort && model.efforts.includes(model.defaultEffort) ? model.defaultEffort : undefined,
  }
}

/** Canonical display order for reasoning effort levels, lowest first. */
export const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * The reasoning options the panel offers for one selected model.
 *
 * OpenRouter publishes each model's levels in `reasoning.supported_efforts`
 * (DeepSeek V4.1 Flash: `max, high, low, none`; Gemini: `max … minimal`), so the
 * list is read from the catalogue entry instead of being one hard-coded set.
 * `off` stays first: it means "send no reasoning field", which is different
 * from the explicit `none` level.
 * @param {{ efforts?: string[] } | undefined} entry - one catalogue entry.
 * @returns the option ids: `off` plus the levels this model declares.
 */
export function reasoningChoices(entry) {
  const efforts = Array.isArray(entry?.efforts) ? entry.efforts : []
  return ['off', ...EFFORT_ORDER.filter((level) => efforts.includes(level))]
}

/** Whether a catalogue entry declares the `verbosity` request parameter. */
export function supportsVerbosity(entry) {
  return Array.isArray(entry?.supportedParameters) && entry.supportedParameters.includes('verbosity')
}

/**
 * The effort to fall back to when the stored one is not declared by the model:
 * its own default effort when that is a declared level, otherwise `off`.
 * @param {{ efforts?: string[], defaultEffort?: string } | undefined} entry - one catalogue entry.
 */
export function fallbackEffort(entry) {
  const efforts = Array.isArray(entry?.efforts) ? entry.efforts : []
  return typeof entry?.defaultEffort === 'string' && efforts.includes(entry.defaultEffort) ? entry.defaultEffort : 'off'
}

/**
 * Classify one endpoint into the panel's buckets.
 *
 * `service_tier` carries the provider's service class; the region segment of
 * the endpoint tag (`google-vertex/eu`, `azure/us-east`, `.../global`) carries
 * the data-residency class. Both are reported, because one endpoint can be
 * both, for example a priority endpoint in the EU.
 * @param {Record<string, unknown>} endpoint - one endpoint of the endpoints reply.
 */
export function providerBucket(endpoint) {
  const tierText = String(endpoint.service_tier ?? '').trim().toLowerCase()
  const tag = String(endpoint.tag ?? '').trim().toLowerCase()
  const region = tag.includes('/') ? tag.slice(tag.indexOf('/') + 1) : tag
  // `service_tier` is the authoritative class: an endpoint tagged `fast`,
  // `turbo`, `highspeed` or `prime` is a priority endpoint, and `spot` is not a
  // tier at all. The panel prints `Standard` for the untiered class.
  let tier = 'standard'
  if (tierText === 'flex') tier = 'flex'
  else if (tierText === 'priority' || tierText === 'fast') tier = 'priority'
  else if (tierText === 'ultrafast') tier = 'ultrafast'
  let residency = ''
  if (/(^|[^a-z])(eu|eu-west-1|eu-west-2|eu-central-1|eu-north-1)([^a-z]|$)/.test(region)) {
    residency = 'eu'
  } else if (/(^|[^a-z])(us|us-east-1|us-east-2|us-east5|us-central1|us-west-1|us-west-2|us-west4)([^a-z]|$)/.test(region)) {
    residency = 'us'
  }
  return { tier, residency, region }
}

/** @param {unknown} value @returns {number | undefined} */
function metric(value) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : undefined
}

/**
 * One performance figure from an endpoint.
 *
 * Endpoint statistics are percentile objects (`{p50,p75,p90,p99}`) and are
 * `null` for an unauthenticated catalog read. The median answers "how does this
 * endpoint usually behave"; the tighter percentiles answer for the rest.
 * @param {unknown} value - a percentile object, a plain number, or null.
 */
function percentile(value) {
  if (isRecord(value)) {
    return metric(value.p50) ?? metric(value.p75) ?? metric(value.p90) ?? metric(value.p99)
  }
  return metric(value)
}

/**
 * The data-handling facts OpenRouter's own provider list shows.
 *
 * The public endpoints reply carries no policy block, so the values usually
 * come from the model page payload (`site.js`) as `byTag`/`byProvider` maps; an
 * endpoint that does carry `data_policy` (or `provider_info.dataPolicy`) wins.
 * Every field stays `null` when nothing is known, so the panel marks unknown
 * facts instead of assuming them.
 * @param {Record<string, unknown>} endpoint - one endpoint.
 * @param {{ byTag?: Map<string, any>, byProvider?: Map<string, any> }} [overrides] - page-derived policies.
 */
export function policyOf(endpoint, overrides = {}) {
  const providerInfo = isRecord(endpoint.provider_info) ? endpoint.provider_info : {}
  const tag = String(endpoint.tag ?? '')
  const provider = String(endpoint.provider_name ?? '')
  const pagePolicy = (overrides.byTag && overrides.byTag.get(tag))
    || (overrides.byProvider && overrides.byProvider.get(provider))
    || {}
  const policy = isRecord(endpoint.data_policy)
    ? endpoint.data_policy
    : isRecord(providerInfo.dataPolicy)
      ? providerInfo.dataPolicy
      : pagePolicy
  const read = (snake, camel) => {
    const value = policy[snake] !== undefined ? policy[snake] : policy[camel]
    return typeof value === 'boolean' ? value : null
  }
  const flag = (name) => (typeof endpoint[name] === 'boolean' ? endpoint[name] : null)
  const retainsPrompts = read('retains_prompts', 'retainsPrompts')
  const safetyRetention = read('safety_retention', 'safetyRetention')
  const training = read('training', 'training')
  const trainingOpenRouter = read('training_open_router', 'trainingOpenRouter')
  const canPublish = read('can_publish', 'canPublish')
  const requiresUserIDs = read('requires_user_ids', 'requiresUserIDs')
  const zdrTagged = /(^|[/])zdr([/]|$)/.test(tag.toLowerCase())
  const isProvisional = flag('is_provisional')
  const byokOnly = flag('is_byok_only')
  const privateEndpoint = flag('is_private')
  const deranked = flag('is_deranked')
  const disabled = flag('is_disabled')
  // Zero retention is either stated outright or implied by "keeps nothing".
  const zeroRetention = zdrTagged
    ? true
    : retainsPrompts === null && safetyRetention === null
      ? null
      : retainsPrompts === false && safetyRetention === false
  const mode = byokOnly === true ? 'byok' : disabled === true ? 'restricted' : 'public'
  return {
    trains: training,
    trainsOpenRouter: trainingOpenRouter,
    retainsPrompts,
    safetyRetention,
    canPublish,
    requiresUserIDs,
    zeroRetention,
    provisional: isProvisional,
    byokOnly,
    privateEndpoint,
    deranked,
    disabled,
    mode,
    source: isRecord(endpoint.data_policy) || isRecord(providerInfo.dataPolicy) ? 'endpoint' : Object.keys(pagePolicy).length > 0 ? 'page' : 'unknown',
  }
}

/**
 * Rank one model's endpoints: uptime dominates, then latency, then throughput.
 *
 * The score is relative to the endpoints of the same model, because absolute
 * latency means nothing across providers with different model sizes. The row
 * carries everything the provider table prints, including the prices per
 * million tokens after the endpoint's own discount. Latency stays in the unit
 * the endpoint reports, milliseconds.
 * @param {Array<Record<string, unknown>>} endpoints - the model's endpoints.
 * @param {{ byTag?: Map<string, any>, byProvider?: Map<string, any>, providers?: Array<Record<string, any>> }} [overrides] - page-derived policy and region facts.
 */
export function scoreEndpoints(endpoints, overrides = {}) {
  const rows = endpoints.map((endpoint) => {
    const bucket = providerBucket(endpoint)
    const policy = policyOf(endpoint, overrides)
    const pricing = isRecord(endpoint.pricing) ? endpoint.pricing : {}
    const discount = metric(pricing.discount)
    const factor = 1 - Math.min(1, Math.max(0, discount ?? 0))
    /** Per-token price → US dollars per million tokens, discount applied. */
    const perMtok = (value) => {
      const price = metric(value)
      return price === undefined ? undefined : price * 1e6 * factor
    }
    const status = endpoint.status === undefined || endpoint.status === null ? null : Number(endpoint.status)
    const tag = String(endpoint.tag ?? '')
    const residency = bucket.residency !== ''
      ? bucket.residency
      : residencyFrom('', tag, overrides.providers ?? [])
    return {
      tag,
      provider: String(endpoint.provider_name ?? endpoint.tag ?? 'unknown'),
      model: String(endpoint.model_id ?? ''),
      quantization: String(endpoint.quantization ?? ''),
      serviceTier: endpoint.service_tier === null || endpoint.service_tier === undefined ? '' : String(endpoint.service_tier),
      contextWindow: metric(endpoint.context_length),
      maxCompletionTokens: metric(endpoint.max_completion_tokens),
      // Uptime is a percentage of minutes; latency and throughput are percentile
      // objects that are null unless the catalog read was authenticated.
      uptime: metric(endpoint.uptime_last_30m) ?? metric(endpoint.uptime_last_1d),
      latency: percentile(endpoint.latency_last_30m),
      throughput: percentile(endpoint.throughput_last_30m),
      promptPrice: perMtok(pricing.prompt),
      completionPrice: perMtok(pricing.completion),
      cacheReadPrice: perMtok(pricing.input_cache_read),
      audioCachePrice: perMtok(pricing.input_audio_cache ?? pricing.audio),
      discount,
      status,
      available: status === null ? null : status === 0,
      ...policy,
      policy,
      supportedParameters: Array.isArray(endpoint.supported_parameters)
        ? endpoint.supported_parameters.map((value) => String(value))
        : [],
      ...bucket,
      // The tag names a region when it has one; the provider directory answers
      // otherwise, so the EU/US filter can reach providers whose tag is global.
      residency,
      score: 0,
    }
  })
  const rank = (values) => {
    const present = values.filter((value) => value !== undefined)
    if (present.length === 0) return () => 0.5
    const min = Math.min(...present)
    const max = Math.max(...present)
    if (max === min) return (value) => (value === undefined ? 0.5 : 1)
    return (value) => (value === undefined ? 0.5 : (value - min) / (max - min))
  }
  const uptimeScore = rank(rows.map((row) => (row.uptime === undefined ? undefined : row.uptime / 100)))
  const latencyScore = rank(rows.map((row) => row.latency))
  const throughputScore = rank(rows.map((row) => row.throughput))
  for (const row of rows) {
    const uptime = uptimeScore(row.uptime === undefined ? undefined : row.uptime / 100) * 50
    const latency = (1 - latencyScore(row.latency)) * 25
    const throughput = throughputScore(row.throughput) * 25
    row.score = Math.round(uptime + latency + throughput)
  }
  rows.sort((left, right) => right.score - left.score)
  return rows
}

/**
 * The catalog reader: one lazily refreshed model list per base URL.
 * @param {{ config: object, logger?: object }} options - the plugin's deployment facts.
 */
export function createCatalog({ config, logger }) {
  const site = createSiteReader({ logger })
  /** @type {{ baseUrl: string, at: number, models: any[], source: string, error?: string } | null} */
  let current = null
  /** @type {Map<string, { at: number, rows: any[] }>} */
  const endpoints = new Map()
  let loading = null

  const headers = (apiKey) => {
    /** @type {Record<string, string>} */
    const out = { 'user-agent': attributionUserAgent(), accept: 'application/json' }
    if (apiKey) out.authorization = `Bearer ${apiKey}`
    if (config.appName) out['x-title'] = config.appName
    if (config.appUrl) out['http-referer'] = config.appUrl
    return out
  }

  const readCache = async () => {
    try {
      const raw = JSON.parse(await readFile(config.catalogFile, 'utf8'))
      if (!isRecord(raw) || !Array.isArray(raw.models)) return null
      const models = raw.models.map((entry) => (isRecord(entry) ? toCatalogModel(entry.raw ?? entry) : undefined)).filter(Boolean)
      if (models.length === 0) return null
      return { baseUrl: String(raw.baseUrl ?? ''), at: Number(raw.at) || 0, models, source: 'cache' }
    } catch {
      return null
    }
  }

  const writeCache = async (payload) => {
    try {
      await mkdir(dirname(config.catalogFile), { recursive: true })
      await writeFile(config.catalogFile, `${JSON.stringify(payload)}\n`, 'utf8')
    } catch (error) {
      logger?.warn?.('dsh-openrouter: could not cache the model catalog:', error?.message ?? error)
    }
  }

  const seed = () => ({
    baseUrl: '',
    at: 0,
    source: 'seed',
    models: SEED_MODELS.map((entry) => ({
      id: entry.id,
      name: entry.name,
      description: '',
      contextWindow: entry.contextWindow,
      maxCompletionTokens: undefined,
      inputModalities: ['text', 'image'],
      efforts: [],
      defaultEffort: undefined,
      supportedParameters: [],
    })),
  })

  const fetchCatalog = async (baseUrl, apiKey, signal) => {
    const response = await fetch(`${baseUrl}/models`, { headers: headers(apiKey), signal })
    if (!response.ok) throw new Error(`GET ${baseUrl}/models → HTTP ${response.status}`)
    const payload = await response.json()
    const list = isRecord(payload) && Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : []
    const models = list.map((entry) => (isRecord(entry) ? toCatalogModel(entry) : undefined)).filter(Boolean)
    if (models.length === 0) throw new Error('the model list was empty')
    return models
  }

  /**
   * Read the catalogue, refreshing it when stale.
   *
   * `allowNetwork: false` keeps a plugin that has no credential from contacting
   * the endpoint merely because a model selector asked what this route offers:
   * the on-disk cache answers, and the built-in list answers when there is none.
   * @param {{ baseUrl: string, apiKey?: string, force?: boolean, allowNetwork?: boolean, signal?: AbortSignal }} request - read options.
   */
  const models = async ({ baseUrl, apiKey, force = false, allowNetwork = true, signal }) => {
    if (!allowNetwork) {
      if (current !== null && current.baseUrl === baseUrl && current.models.length > 0) return current
      const cached = await readCache()
      if (cached !== null && cached.models.length > 0) {
        current = { ...cached, baseUrl }
        return current
      }
      current = { ...seed(), baseUrl, error: 'network access is off for this plugin (catalogNetwork: false) or no credential is stored' }
      return current
    }
    const stale = current === null || current.baseUrl !== baseUrl || force || Date.now() - current.at > CATALOG_TTL_MS
    if (!stale) return current
    if (loading !== null) return loading
    loading = (async () => {
      try {
        const list = await fetchCatalog(baseUrl, apiKey, signal)
        current = { baseUrl, at: Date.now(), models: list, source: 'live' }
        await writeCache({ baseUrl, at: current.at, models: list.map((model) => ({ raw: null, ...model })) })
        return current
      } catch (error) {
        const cached = await readCache()
        if (cached !== null && cached.models.length > 0) {
          current = { ...cached, baseUrl, error: error?.message ?? String(error) }
          return current
        }
        if (current !== null && current.models.length > 0) {
          current = { ...current, error: error?.message ?? String(error) }
          return current
        }
        current = { ...seed(), baseUrl, error: error?.message ?? String(error) }
        return current
      } finally {
        loading = null
      }
    })()
    return loading
  }

  /**
   * Read one model's endpoints, with their panel-facing score rows.
   *
   * The REST reply carries prices and statistics; the data-handling policy and
   * the provider region come from the model page payload (`site.js`) and the
   * provider directory, merged in here so the panel receives one complete row.
   * @param {{ baseUrl: string, apiKey?: string, model: string, force?: boolean, allowNetwork?: boolean, signal?: AbortSignal }} request - read options.
   */
  const endpointsOf = async ({ baseUrl, apiKey, model, force = false, allowNetwork = true, signal }) => {
    const key = `${baseUrl}|${model}`
    const hit = endpoints.get(key)
    if (!force && hit !== undefined && Date.now() - hit.at < ENDPOINTS_TTL_MS) return { rows: hit.rows, source: 'cache' }
    if (!allowNetwork) {
      if (hit !== undefined) return { rows: hit.rows, source: 'cache' }
      return { rows: [], source: 'offline', error: 'network access is off for this plugin (catalogNetwork: false)' }
    }
    const path = model.split('/').map(encodeURIComponent).join('/')
    const response = await fetch(`${baseUrl}/models/${path}/endpoints`, { headers: headers(apiKey), signal })
    if (!response.ok) throw new Error(`GET ${baseUrl}/models/${model}/endpoints → HTTP ${response.status}`)
    const payload = await response.json()
    const data = isRecord(payload) && isRecord(payload.data) ? payload.data : payload
    const list = isRecord(data) && Array.isArray(data.endpoints) ? data.endpoints : []
    const origin = siteOriginFor(baseUrl)
    const [pagePolicies, providers] = origin === ''
      ? [{ byTag: new Map(), byProvider: new Map() }, []]
      : await Promise.all([
        site.policiesFor({ origin, model, signal }),
        site.providersFor({ origin, baseUrl, apiKey, signal }),
      ])
    const rows = scoreEndpoints(list.filter((entry) => isRecord(entry)), {
      byTag: pagePolicies.byTag,
      byProvider: pagePolicies.byProvider,
      providers,
    })
    endpoints.set(key, { at: Date.now(), rows })
    return { rows, source: 'live' }
  }

  /** Drop every cached read, so the next request starts from the endpoint. */
  const invalidate = () => {
    current = null
    endpoints.clear()
    site.clear()
  }

  return { models, endpointsOf, invalidate }
}

/** Re-exported for callers that only need the seeds. */
export { SEED_MODELS, FALLBACK_CONTEXT_WINDOW, FALLBACK_MAX_TOKENS }
