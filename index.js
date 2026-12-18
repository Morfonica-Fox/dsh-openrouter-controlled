/**
 * dsh-openrouter — an OpenRouter provider route plus the panel that configures
 * it.
 *
 * The Host half owns three things: the `openrouter` LLM route (a streaming
 * chat-completions adapter), the routing state the panel edits, and the HTTP
 * route that lets the browser read and write that state without filesystem
 * access. The Client half ships in `client.js` through the bundle's
 * `dsh.client` section.
 *
 * @module dsh-openrouter
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { createAdapter, createCredentials } from './lib/adapter.js'
import { createCatalog } from './lib/catalog.js'
import { normalizeConfig } from './lib/config.js'
import { createRouteHandler, ROUTE_PATH } from './lib/routes.js'
import { createStateStore } from './lib/state.js'
import { registerSubagentTools } from './lib/subagent-tools.js'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'openrouter'

/** The route is registered on the LLM service, so that service must exist. */
export const inject = ['llm']

/**
 * Write the registration outcome beside the state file.
 *
 * The browser route reports the same facts, but that route sits behind the page
 * session, so a shell on this machine cannot read it. This file answers "which
 * route did the plugin actually take" without any request.
 * @param {string} stateFile - the plugin's state file.
 * @param {Record<string, unknown>} payload - the facts to record.
 */
async function recordStatus(stateFile, payload) {
  try {
    const file = join(dirname(stateFile), 'openrouter-status.json')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...payload }, null, 2)}\n`, 'utf8')
  } catch {
    // Diagnostics only.
  }
}

/**
 * Mount the adapter and the browser route.
 * @param {any} ctx - the plugin context (`llm` is injected).
 * @param {object} config - the row's `config` object.
 */
export function apply(ctx, config = {}) {
  const options = normalizeConfig(config)
  const store = createStateStore({ file: options.stateFile, logger: ctx.logger })
  const catalog = createCatalog({ config: options, logger: ctx.logger })
  const credentials = createCredentials({ ctx, config: options, logger: ctx.logger })

  /** Registration facts the panel shows; never a secret. */
  let registeredProvider = ''
  let reason = ''
  /** The upstream model OpenRouter reported for the last stream. */
  let lastServedRecord = null
  if (!options.enabled) reason = 'disabled in cordis.patch.yml'

  /**
   * Register the adapter, falling back to a second route name when another
   * adapter already owns the preferred one. `llm-pi-ai` owns `openrouter` in
   * any profile that configures an OpenRouter route there, so this is the
   * common case rather than an incident.
   */
  const register = (ctx, adapter) => {
    const candidates = [options.provider, options.fallbackProvider].filter((name) => typeof name === 'string' && name !== '')
    let lastError = null
    for (const candidate of candidates) {
      try {
        const dispose = ctx.llm.registerAdapter([candidate], adapter)
        registeredProvider = candidate
        reason = candidate === options.provider
          ? ''
          : `the "${options.provider}" route is owned by another adapter, so this plugin serves "${candidate}"`
        void recordStatus(options.stateFile, { registered: true, provider: candidate, reason, candidates })
        return dispose
      } catch (error) {
        lastError = error
      }
    }
    registeredProvider = ''
    reason = lastError instanceof Error ? lastError.message : String(lastError)
    ctx.logger?.warn?.(`dsh-openrouter: could not register an LLM route:`, reason)
    void recordStatus(options.stateFile, { registered: false, provider: '', reason, candidates })
    return () => {}
  }

  if (options.enabled) {
    const adapter = createAdapter({
      ctx,
      config: options,
      store,
      catalog,
      credentials,
      logger: ctx.logger,
      onServed: (record) => {
        // Called for every streamed chunk; only a change of model or provider
        // is worth rewriting the status file for.
        const changed = lastServedRecord === null
          || lastServedRecord.model !== record.model
          || lastServedRecord.provider !== record.provider
        lastServedRecord = { ...record }
        if (!changed) return
        void recordStatus(options.stateFile, {
          registered: registeredProvider !== '',
          provider: registeredProvider || options.provider,
          reason,
          last: lastServedRecord,
        })
      },
    })
    ctx.effect(() => {
      const dispose = register(ctx, adapter)
      return () => {
        registeredProvider = ''
        dispose()
      }
    }, 'dsh-openrouter: llm route')
  }

  ctx.inject(['webServer'], (host) => {
    host.effect(() => host.webServer.register({
      kind: 'prefix',
      path: ROUTE_PATH,
      handler: createRouteHandler({
        store,
        credentials,
        catalog,
        config: options,
        status: {
          get: () => ({
            last: lastServedRecord,
            registered: registeredProvider !== '',
            provider: registeredProvider || options.provider,
            reason,
            enabled: options.enabled,
          }),
        },
        logger: ctx.logger,
      }),
    }), 'dsh-openrouter: panel routes')
  })

  // Subagent delegation tools. Registered only while the host's `tools`,
  // `subagents` and `agents` services are present; when the subagent service
  // is not mounted (or the bundle is offline) nothing is registered at all.
  // Each call still goes through the native subagent service, so the host's
  // `subagent.maxDepth` / `maxActiveSubagents` settings and ancestry checks
  // keep deciding what is allowed.
  ctx.inject(['tools', 'subagents', 'agents'], (scope) => {
    registerSubagentTools(scope)
  })

  try {
    ctx.logger?.info?.(
      `dsh-openrouter: route "${options.provider}" ${options.enabled ? 'offered' : 'disabled'}`
      + `, credential ${options.apiKeyEnv}, state ${options.stateFile}, panel at ${ROUTE_PATH}`,
    )
  } catch {
    // Logging is best effort.
  }
}

// The loader unwraps a `default` export before reading plugin metadata; the
// mirror keeps the injection declaration attached either way.
apply.inject = inject
