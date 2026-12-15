/**
 * The `openrouter` LLM adapter.
 *
 * `dsh-llm` needs eight members on whatever object it is handed; this package
 * implements them as a plain object rather than subclassing `LlmAdapter`, so it
 * never imports a harness package whose version it would otherwise have to
 * match. The object is created once per plugin activation and registered for
 * one route, `openrouter`.
 *
 * @module dsh-openrouter/adapter
 */

import {
  FALLBACK_CONTEXT_WINDOW,
  resolveBaseUrl as endpointOf,
  reasoningInfo,
} from './catalog.js'
import { buildRequestBody, CONFIGURED_MODEL, imageTarget, llmFailure, PUBLIC_BASE_URL, streamCompletion } from './wire.js'

/** The one route this adapter owns. */
export const PROVIDER = 'openrouter'

/** Human-facing name shown by the model selector. */
export const PROVIDER_NAME = 'OpenRouter Controlled'

/** Re-exported so the index and tests name one constant. */
export { CONFIGURED_MODEL }

/**
 * Whether the configured endpoint is OpenRouter itself, which always requires
 * a credential. A different base URL usually means a local relay, which may
 * accept requests without one.
 * @param {string} baseUrl - the resolved endpoint root.
 */
export function requiresCredential(baseUrl) {
  try {
    return new URL(baseUrl).hostname.endsWith('openrouter.ai')
  } catch {
    return true
  }
}

/**
 * Read and write the API key through the credential seam.
 *
 * The key never enters the plugin's state file or `cordis.patch.yml`; the seam
 * keeps it write-only for the browser, which is what lets the settings page
 * show "saved" without ever receiving the value.
 * @param {{ ctx: any, config: { apiKeyEnv: string }, logger?: any }} options - the plugin's context.
 */
export function createCredentials({ ctx, config, logger }) {
  const service = () => {
    try {
      return typeof ctx.get === 'function' ? ctx.get('credentials') : undefined
    } catch {
      return undefined
    }
  }

  /** @returns {Promise<string>} the usable key, or an empty string. */
  const read = async () => {
    const seam = service()
    if (seam !== undefined && seam !== null && typeof seam.resolve === 'function') {
      try {
        const hit = await seam.resolve(config.apiKeyEnv)
        if (hit && typeof hit.value === 'string' && hit.value.trim() !== '') return hit.value.trim()
      } catch (error) {
        logger?.warn?.(`dsh-openrouter: could not resolve ${config.apiKeyEnv}:`, error?.message ?? error)
      }
    }
    return (process.env[config.apiKeyEnv] ?? '').trim()
  }

  /** @returns {Promise<{ configured: boolean, masked?: string, source?: string, writable: boolean, ref: string }>} */
  const describe = async () => {
    const seam = service()
    if (seam === undefined || seam === null || typeof seam.describe !== 'function') {
      const value = (process.env[config.apiKeyEnv] ?? '').trim()
      return { configured: value !== '', source: value === '' ? undefined : 'environment', writable: false, ref: config.apiKeyEnv }
    }
    try {
      const info = await seam.describe(config.apiKeyEnv)
      return {
        configured: info?.configured === true,
        ...(typeof info?.masked === 'string' && info.masked !== '' ? { masked: info.masked } : {}),
        ...(typeof info?.source === 'string' ? { source: info.source } : {}),
        writable: info?.writable !== false,
        ref: config.apiKeyEnv,
      }
    } catch (error) {
      return { configured: false, writable: false, ref: config.apiKeyEnv, error: error?.message ?? String(error) }
    }
  }

  /**
   * Store a key. The value is never echoed back.
   * @param {string} value - the key the user typed.
   */
  const save = async (value) => {
    const seam = service()
    if (seam === undefined || seam === null || typeof seam.set !== 'function') {
      throw new Error('this composition has no credential store, so the key cannot be saved')
    }
    await seam.set(config.apiKeyEnv, value)
  }

  /** Remove the stored key, falling back to the environment again. */
  const clear = async () => {
    const seam = service()
    if (seam === undefined || seam === null || typeof seam.unset !== 'function') return
    await seam.unset(config.apiKeyEnv)
  }

  return { read, describe, save, clear }
}

/**
 * Create the adapter for the `openrouter` route.
 * @param {{
 *   ctx: any,
 *   config: { apiKeyEnv: string, appUrl: string },
 *   store: { read: () => Promise<any> },
 *   catalog: { models: Function },
 *   credentials: { read: () => Promise<string> },
 *   logger?: any,
 * }} options - the plugin's collaborators.
 */
export function createAdapter({ ctx, config, store, catalog, credentials, logger }) {
  const resolveBaseUrl = async () => {
    const state = await store.read()
    return endpointOf(state, PUBLIC_BASE_URL)
  }

  /** One model call: read the state, build the body, stream the reply. */
  async function* call(options) {
    const state = await store.read()
    const apiKey = await credentials.read()
    const baseUrl = endpointOf(state, PUBLIC_BASE_URL)
    if (apiKey === '' && requiresCredential(baseUrl)) {
      throw llmFailure(
        `dsh-openrouter: no OpenRouter API key is stored. Open Settings → OpenRouter and save one (credential reference ${config.apiKeyEnv}).`,
        'MISSING_CREDENTIAL',
      )
    }
    // The catalogue entry of the model that is about to serve the request: the
    // body builder uses it to drop reasoning levels / verbosity the model does
    // not declare. Uses the cached list; a lookup failure never blocks a call.
    const modelInfoFor = async (modelId) => {
      if (typeof modelId !== 'string' || modelId === '') return undefined
      try {
        const read = await catalog.models({
          baseUrl,
          apiKey: apiKey === '' ? undefined : apiKey,
          allowNetwork: config.catalogNetwork !== false && apiKey !== '',
          signal: options.signal,
        })
        return read.models.find((candidate) => candidate.id === modelId)
      } catch {
        return undefined
      }
    }
    const body = await buildRequestBody({ ctx, state, options, appUrl: config.appUrl, modelInfoFor })
    yield* streamCompletion({ body, baseUrl, apiKey, appUrl: config.appUrl, signal: options.signal, onServed: config.onServed })
  }

  return {
    /** @param {string} provider - the registered route. */
    providerInfo(provider) {
      // The route may be registered under the fallback id when another adapter owns
      // "openrouter"; the selector should still read just "OpenRouter Controlled",
      // without the internal route id appended.
      return { id: provider, name: PROVIDER_NAME }
    },

    /** Undefined keeps the harness default retry policy (normal, five retries). */
    providerRetryPolicy() {
      return undefined
    },

    /** OpenRouter bills images through the provider, not per visual token. */
    imageRequestPricing() {
      return undefined
    },

    /** @param {string} _provider @param {string} _model @param {any} image */
    imageRequestTarget(_provider, _model, image) {
      return imageTarget(image)
    },

    /**
     * The single entry the native model list offers.
     *
     * A caller that already holds a concrete model id keeps working (older
     * sessions replay `provider`/`model` from their log), but the selector only
     * ever shows {@link CONFIGURED_MODEL}, whose real model comes from the panel.
     */
    async listModels(provider) {
      return [{
        provider,
        id: CONFIGURED_MODEL,
        name: 'Configured',
        description: 'Uses the models and providers chosen in the OpenRouter panel.',
        inputModalities: ['text', 'image'],
      }]
    },

    /**
     * Exact metadata for one model.
     *
     * `configured` reports the first configured model's capacity and reasoning
     * capabilities, so the harness validates the request against the model that
     * will really be asked. Any other id resolves from the catalog, and an id
     * the catalog does not describe still resolves with conservative defaults.
     */
    async resolveModel(provider, model, signal) {
      const state = await store.read()
      const selected = Array.isArray(state?.routing?.models) ? state.routing.models : []
      const target = model === CONFIGURED_MODEL ? (selected[0] ?? '') : model
      let entry
      if (target !== '') {
        const baseUrl = await resolveBaseUrl()
        const apiKey = await credentials.read()
        try {
          const read = await catalog.models({
            baseUrl,
            apiKey: apiKey === '' ? undefined : apiKey,
            allowNetwork: config.catalogNetwork !== false && apiKey !== '',
            signal,
          })
          entry = read.models.find((candidate) => candidate.id === target)
        } catch (error) {
          logger?.warn?.(`dsh-openrouter: model lookup failed for ${target}:`, error?.message ?? error)
        }
      }
      const contextWindow = entry?.contextWindow ?? FALLBACK_CONTEXT_WINDOW
      // The route advertises exactly one reasoning level, "Configured", because
      // the real level is chosen in the panel; a concrete (legacy) model id keeps
      // its own catalog capabilities.
      const reasoning = model === CONFIGURED_MODEL
        ? { efforts: [{ id: 'configured', name: 'Configured', description: 'Set in the OpenRouter panel' }], defaultEffort: 'configured' }
        : entry === undefined ? undefined : reasoningInfo(entry)
      const defaultMaxTokens = entry?.maxCompletionTokens
      return {
        provider,
        id: model,
        name: model === CONFIGURED_MODEL ? 'Configured' : (entry?.name ?? model),
        ...(model === CONFIGURED_MODEL
          ? { description: target === '' ? 'No model is configured yet.' : `Routes through ${target}.` }
          : entry?.description === undefined || entry.description === ''
            ? {}
            : { description: entry.description }),
        inputModalities: entry?.inputModalities ?? ['text', 'image'],
        context: { contextWindow },
        ...(typeof defaultMaxTokens === 'number' && defaultMaxTokens > 0 && defaultMaxTokens < contextWindow
          ? { defaultMaxTokens }
          : {}),
        ...(reasoning === undefined ? {} : { reasoning }),
      }
    },

    /**
     * Bind one call to this adapter generation. The returned stream may be
     * dispatched exactly once, as the runtime requires.
     */
    async prepareCall(provider, model, signal) {
      const resolved = await this.resolveModel(provider, model, signal)
      let dispatched = false
      return {
        model: resolved,
        stream: (options) => {
          if (dispatched) {
            throw llmFailure('dsh-openrouter: a prepared call was dispatched twice', 'INVALID_PREPARED_CALL')
          }
          dispatched = true
          return call(options)
        },
      }
    },

    /** Serve one request. */
    stream(options) {
      return call(options)
    },
  }
}
