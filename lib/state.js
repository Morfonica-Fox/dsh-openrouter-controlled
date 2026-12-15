/**
 * Durable UI state for the OpenRouter panel.
 *
 * One JSON document, written atomically, read from memory after the first
 * load. The API key is deliberately absent from this file: it belongs to the
 * credential seam (`config.js` names the reference).
 *
 * @module dsh-openrouter/state
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Bumped when a field changes meaning. */
export const STATE_VERSION = 1

/**
 * Sampling knobs the panel edits, with the value each one starts from.
 * Ranges follow the official parameter reference; `max_tokens` is the output cap
 * and shares its budget with reasoning tokens on most providers.
 */
export const SAMPLING_FIELDS = [
  { key: 'max_tokens', start: 0, step: 1, min: 1, max: 2000000 },
  { key: 'temperature', start: 1, step: 0.05, min: 0, max: 2 },
  { key: 'top_p', start: 1, step: 0.01, min: 0, max: 1 },
  { key: 'top_k', start: 0, step: 1, min: 0, max: 1000 },
  { key: 'min_p', start: 0, step: 0.01, min: 0, max: 1 },
  { key: 'top_a', start: 0, step: 0.01, min: 0, max: 1 },
  { key: 'frequency_penalty', start: 0, step: 0.05, min: -2, max: 2 },
  { key: 'presence_penalty', start: 0, step: 0.05, min: -2, max: 2 },
  { key: 'repetition_penalty', start: 1, step: 0.01, min: 0, max: 2 },
  { key: 'seed', start: 0, step: 1, min: 0, max: Number.MAX_SAFE_INTEGER },
  { key: 'top_logprobs', start: 0, step: 1, min: 0, max: 20 },
]

/** `verbosity` is an enum, not a number, so it travels beside the numbers. */
export const VERBOSITY_VALUES = ['low', 'medium', 'high', 'xhigh', 'max']

/** Reasoning levels the panel may fix for the route; `off` sends nothing. */
export const REASONING_VALUES = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** The ids the route advertises: the panel decides the real level. */
export const CONFIGURED_EFFORT = 'configured'

/** Every filter ticked: nothing is hidden and nothing is narrowed. */
export function defaultFilters() {
  return {
    retention: { retains: true, zero: true },
    trains: { yes: true, no: true },
    byok: { yes: true, no: true },
    provisional: { yes: true, no: true },
  }
}

/** Normalize the persisted provider filters. */
export function normalizeFilters(raw) {
  const base = defaultFilters()
  if (!isRecord(raw)) return base
  const group = (name, keys) => {
    const source = isRecord(raw[name]) ? raw[name] : {}
    const out = {}
    for (const key of keys) {
      const value = typeof source[key] === 'boolean' ? source[key] : base[name][key]
      out[key] = value
    }
    return out
  }
  return {
    retention: group('retention', ['retains', 'zero']),
    trains: group('trains', ['yes', 'no']),
    byok: group('byok', ['yes', 'no']),
    provisional: group('provisional', ['yes', 'no']),
  }
}

/** Routing strategy values the panel offers. */
export const ROUTING_STRATEGIES = ['auto', 'price', 'throughput', 'latency', 'order']

/** Service tiers OpenRouter accepts, `auto` meaning "send nothing". */
export const SERVICE_TIERS = ['auto', 'default', 'flex', 'priority', 'ultrafast']

/** In-region hosts OpenRouter exposes (`https://eu.openrouter.ai`). */
export const REGIONS = ['none', 'eu', 'us']

/**
 * The state a fresh installation starts from.
 * @returns a new state object.
 */
/** A fresh sampling configuration: every knob off, values at their starter. */
export function defaultSampling() {
  /** @type {Record<string, { enabled: boolean, value: number }>} */
  const sampling = {}
  for (const field of SAMPLING_FIELDS) sampling[field.key] = { enabled: false, value: field.start }
  sampling.verbosity = { enabled: false, value: 'medium' }
  return sampling
}

/**
 * Normalize one sampling object (the legacy root-level one or a per-model one).
 * @param {unknown} raw - whatever was stored.
 */
export function normalizeSampling(raw) {
  const sampling = defaultSampling()
  const source = isRecord(raw) ? raw : {}
  for (const field of SAMPLING_FIELDS) {
    const entry = isRecord(source[field.key]) ? source[field.key] : {}
    sampling[field.key] = {
      enabled: entry.enabled === true,
      value: finiteNumber(entry.value, field.start),
    }
  }
  const verbosity = isRecord(source.verbosity) ? source.verbosity : {}
  sampling.verbosity = {
    enabled: verbosity.enabled === true,
    value: VERBOSITY_VALUES.includes(String(verbosity.value)) ? String(verbosity.value) : 'medium',
  }
  return sampling
}

export function defaultState() {
  const sampling = defaultSampling()
  return {
    version: STATE_VERSION,
    baseUrl: '',
    serviceTier: 'auto',
    region: 'none',
    reasoning: 'off',
    filters: defaultFilters(),
    routing: {
      strategy: 'auto',
      order: [],
      only: [],
      ignore: [],
      allowFallbacks: true,
      dataCollection: 'allow',
      requireParameters: false,
      models: [],
    },
    perModel: {},
    sampling,
    extraBodyText: '',
    updatedAt: '',
  }
}

/**
 * The filter bar's full state for one model: the region residency choice plus
 * the four policy groups. `region` rides along because the region radio both
 * hides endpoints and picks the regional host of a request.
 * @param {unknown} raw - whatever was stored.
 */
export function normalizeViewFilters(raw) {
  const source = isRecord(raw) ? raw : {}
  const groups = normalizeFilters(source)
  const region = REGIONS.includes(String(source.region)) ? String(source.region) : 'none'
  return { region, ...groups }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value @returns {string[]} */
export function stringList(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const text = entry.trim()
    if (text === '' || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

/** @param {unknown} value @param {number} fallback @returns {number} */
function finiteNumber(value, fallback) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? number : fallback
}

/**
 * Coerce a stored document into the current shape, keeping unknown keys out.
 * @param {unknown} raw - whatever was on disk.
 * @returns normalized state.
 */
export function normalizeState(raw) {
  const base = defaultState()
  if (!isRecord(raw)) return base
  const routing = isRecord(raw.routing) ? raw.routing : {}
  const strategy = ROUTING_STRATEGIES.includes(String(routing.strategy))
    ? String(routing.strategy)
    : base.routing.strategy
  const state = {
    version: STATE_VERSION,
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '',
    serviceTier: SERVICE_TIERS.includes(String(raw.serviceTier)) ? String(raw.serviceTier) : 'auto',
    region: REGIONS.includes(String(raw.region)) ? String(raw.region) : 'none',
    reasoning: REASONING_VALUES.includes(String(raw.reasoning)) ? String(raw.reasoning) : 'off',
    filters: normalizeFilters(raw.filters),
    routing: {
      strategy,
      order: stringList(routing.order),
      only: stringList(routing.only),
      ignore: stringList(routing.ignore),
      allowFallbacks: routing.allowFallbacks !== false,
      dataCollection: routing.dataCollection === 'deny' ? 'deny' : 'allow',
      requireParameters: routing.requireParameters === true,
      models: stringList(routing.models),
    },
    perModel: {},
    sampling: base.sampling,
    extraBodyText: typeof raw.extraBodyText === 'string' ? raw.extraBodyText : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  }
  if (isRecord(raw.perModel)) {
    for (const [model, entry] of Object.entries(raw.perModel)) {
      if (!isRecord(entry)) continue
      const only = stringList(entry.only)
      const ignore = stringList(entry.ignore)
      const order = stringList(entry.order)
      // `allowed` is either absent (every provider allowed) or a list, which may
      // be empty (nothing allowed) — those two cases must stay distinguishable.
      const hasAllowed = Object.prototype.hasOwnProperty.call(entry, 'allowed') && Array.isArray(entry.allowed)
      const allowed = hasAllowed ? stringList(entry.allowed) : undefined
      // Per-model configuration (sampling parameters, reasoning level, the view
      // filters that also narrow the allow-list). Absent means "inherit the
      // legacy root-level value", which is how a document written before these
      // moved per model keeps working.
      const reasoning = REASONING_VALUES.includes(String(entry.reasoning)) ? String(entry.reasoning) : undefined
      const sampling = isRecord(entry.sampling) ? normalizeSampling(entry.sampling) : undefined
      const filters = isRecord(entry.filters) ? normalizeViewFilters(entry.filters) : undefined
      const empty = only.length === 0 && ignore.length === 0 && order.length === 0 && allowed === undefined
        && reasoning === undefined && sampling === undefined && filters === undefined
      if (empty) continue
      state.perModel[model] = {
        ...(allowed === undefined ? {} : { allowed }),
        order,
        ...(reasoning === undefined ? {} : { reasoning }),
        ...(sampling === undefined ? {} : { sampling }),
        ...(filters === undefined ? {} : { filters }),
        // Legacy request-level lists from earlier versions: kept so the panel can
        // migrate the selection, never sent to the provider.
        ...(ignore.length === 0 ? {} : { ignore }),
        ...(only.length === 0 ? {} : { only }),
      }
    }
  }
  state.sampling = normalizeSampling(raw.sampling)
  return state
}

/**
 * Merge a partial patch into the current state. Arrays inside the patch replace
 * their stored value; `perModel` merges one entry at a time and a `null` entry
 * removes it. A `null` routing list clears it.
 * @param {ReturnType<typeof defaultState>} current - the stored state.
 * @param {unknown} patch - the incoming partial document.
 * @returns the merged, normalized state.
 */
export function mergeState(current, patch) {
  if (!isRecord(patch)) return current
  /** @type {Record<string, unknown>} */
  const next = JSON.parse(JSON.stringify(current))
  if (typeof patch.baseUrl === 'string') next.baseUrl = patch.baseUrl.trim()
  if (typeof patch.serviceTier === 'string') next.serviceTier = patch.serviceTier
  if (typeof patch.region === 'string') next.region = patch.region
  if (typeof patch.reasoning === 'string') next.reasoning = patch.reasoning
  if (isRecord(patch.filters)) next.filters = normalizeFilters(patch.filters)
  if (typeof patch.extraBodyText === 'string') next.extraBodyText = patch.extraBodyText
  if (isRecord(patch.routing)) {
    for (const [key, value] of Object.entries(patch.routing)) {
      if (key === 'strategy' || key === 'dataCollection') {
        if (typeof value === 'string') next.routing[key] = value
        continue
      }
      if (key === 'allowFallbacks' || key === 'requireParameters') {
        if (typeof value === 'boolean') next.routing[key] = value
        continue
      }
      if (key === 'order' || key === 'only' || key === 'ignore' || key === 'models') {
        next.routing[key] = stringList(value)
      }
    }
  }
  if (isRecord(patch.perModel)) {
    if (patch.perModelReplace === true) next.perModel = {}
    for (const [model, entry] of Object.entries(patch.perModel)) {
      if (entry === null) {
        delete next.perModel[model]
        continue
      }
      if (!isRecord(entry)) continue
      const order = stringList(entry.order)
      const allowedPresent = Object.prototype.hasOwnProperty.call(entry, 'allowed') && entry.allowed !== null
      const allowed = allowedPresent ? stringList(entry.allowed) : undefined
      const legacyOnly = stringList(entry.only)
      const legacyIgnore = stringList(entry.ignore)
      const reasoning = REASONING_VALUES.includes(String(entry.reasoning)) ? String(entry.reasoning) : undefined
      const sampling = isRecord(entry.sampling) ? normalizeSampling(entry.sampling) : undefined
      const filters = isRecord(entry.filters) ? normalizeViewFilters(entry.filters) : undefined
      const empty = allowed === undefined && order.length === 0 && legacyOnly.length === 0 && legacyIgnore.length === 0
        && reasoning === undefined && sampling === undefined && filters === undefined
      if (empty) {
        delete next.perModel[model]
      } else {
        // Saving the panel's own document drops the legacy lists: the allow-list
        // replaces them, so a stale deny list can no longer influence anything.
        next.perModel[model] = {
          ...(allowed === undefined ? {} : { allowed }),
          order,
          ...(reasoning === undefined ? {} : { reasoning }),
          ...(sampling === undefined ? {} : { sampling }),
          ...(filters === undefined ? {} : { filters }),
        }
      }
    }
  }
  if (isRecord(patch.sampling)) {
    for (const field of SAMPLING_FIELDS) {
      const entry = patch.sampling[field.key]
      if (!isRecord(entry)) continue
      const stored = isRecord(next.sampling[field.key]) ? next.sampling[field.key] : { enabled: false, value: field.start }
      next.sampling[field.key] = {
        enabled: typeof entry.enabled === 'boolean' ? entry.enabled : stored.enabled,
        value: entry.value === undefined ? stored.value : finiteNumber(entry.value, stored.value),
      }
    }
    const verbosity = patch.sampling.verbosity
    if (isRecord(verbosity)) {
      const stored = isRecord(next.sampling.verbosity) ? next.sampling.verbosity : { enabled: false, value: 'medium' }
      next.sampling.verbosity = {
        enabled: typeof verbosity.enabled === 'boolean' ? verbosity.enabled : stored.enabled,
        value: VERBOSITY_VALUES.includes(String(verbosity.value)) ? String(verbosity.value) : stored.value,
      }
    }
  }
  next.updatedAt = new Date().toISOString()
  return normalizeState(next)
}

/**
 * Deep-merge forced request-body JSON over a built request body.
 * Objects merge recursively; every other value (arrays included) replaces.
 * @param {unknown} target - the body under construction.
 * @param {unknown} source - the forced JSON.
 * @returns the merged value.
 */
export function deepMerge(target, source) {
  if (!isRecord(target) || !isRecord(source)) return source === undefined ? target : source
  /** @type {Record<string, unknown>} */
  const out = { ...target }
  for (const [key, value] of Object.entries(source)) {
    const existing = out[key]
    out[key] = isRecord(existing) && isRecord(value) ? deepMerge(existing, value) : value
  }
  return out
}

/**
 * Parse the forced-JSON editor text.
 * @param {string} text - what the user typed.
 * @returns {{ ok: true, value: Record<string, unknown> } | { ok: false, error: string }}
 */
export function parseExtraBody(text) {
  const trimmed = String(text ?? '').trim()
  if (trimmed === '') return { ok: true, value: {} }
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch (error) {
    return { ok: false, error: `invalid JSON: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (!isRecord(parsed)) return { ok: false, error: 'the request body must be a JSON object' }
  return { ok: true, value: parsed }
}

/**
 * One state document on disk.
 * @param {{ file: string, logger?: { warn: (...args: unknown[]) => void } }} options - where it lives.
 */
export function createStateStore({ file, logger }) {
  /** @type {ReturnType<typeof defaultState> | null} */
  let cached = null
  let writes = Promise.resolve()

  const read = async () => {
    if (cached !== null) return cached
    try {
      cached = normalizeState(JSON.parse(await readFile(file, 'utf8')))
    } catch (error) {
      if (error?.code !== 'ENOENT') logger?.warn?.(`dsh-openrouter: unreadable state file ${file}:`, error?.message ?? error)
      cached = defaultState()
    }
    return cached
  }

  const write = async (next) => {
    // The in-memory value only moves once the file does, so a failed write
    // leaves the plugin serving what is actually on disk.
    const run = writes.then(async () => {
      await mkdir(dirname(file), { recursive: true })
      const temporary = `${file}.tmp`
      await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      await rename(temporary, file)
    })
    // Keep the serialization chain alive: one refused write must not block
    // every later save.
    writes = run.then(() => undefined, () => undefined)
    await run
    cached = next
    return next
  }

  return {
    file,
    read,
    write,
    /** Apply one patch from the UI and persist the merged document. */
    update: async (patch) => write(mergeState(await read(), patch)),
  }
}
