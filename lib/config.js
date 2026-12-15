/**
 * Plugin configuration for the `openrouter` row.
 *
 * The row config only carries deployment facts (which credential reference to
 * resolve, which base URL default, where the state file lives). Everything the
 * user changes from the UI — routing strategy, models, providers, sampling,
 * forced JSON — lives in the state file owned by `state.js`, so a settings
 * write never rewrites the profile's `cordis.patch.yml`.
 *
 * @module dsh-openrouter/config
 */

import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

/** Credential reference used when the row names none. */
export const DEFAULT_API_KEY_ENV = 'OPENROUTER_API_KEY'

/** Public endpoint used when the store names none. */
export const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1'

/**
 * Preferred provider route name. It deliberately never takes `openrouter`:
 * the shipped `llm-pi-ai` plugin owns that route in any profile that configures
 * an OpenRouter route there, and a duplicate registration makes *that* plugin
 * fail, so competing for the name would break the user's existing models.
 */
export const DEFAULT_PROVIDER = 'openrouter-routing'

/** Route used when the preferred one is taken by another adapter. */
export const FALLBACK_PROVIDER = 'openrouter'

/**
 * The harness home directory: `$DSH_HOME` when set, else `~/.dsh`.
 * @returns the absolute home directory.
 */
export function dshHome() {
  const configured = (process.env.DSH_HOME ?? '').trim()
  if (configured !== '') return configured
  return join(homedir(), '.dsh')
}

/**
 * Expand a leading `~` and resolve a relative path against the process cwd.
 * @param value - the configured path.
 * @returns the absolute path.
 */
export function expandHome(value) {
  const text = String(value ?? '').trim()
  if (text === '') return ''
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return join(homedir(), text.slice(2))
  return isAbsolute(text) ? text : resolve(process.cwd(), text)
}

/** Default location of the plugin state file. */
export function defaultStateFile() {
  return join(dshHome(), 'storages', 'openrouter-state.json')
}

/** Default location of the model-catalog cache. */
export function defaultCatalogFile() {
  return join(dshHome(), 'storages', 'openrouter-catalog.json')
}

/**
 * Normalize one row config into the shape the rest of the plugin reads.
 * @param config - the row's `config` object, possibly undefined.
 * @returns deployment facts with defaults applied.
 */
export function normalizeConfig(config) {
  const source = config !== null && typeof config === 'object' ? config : {}
  const apiKeyEnv = String(source.apiKeyEnv ?? DEFAULT_API_KEY_ENV).trim() || DEFAULT_API_KEY_ENV
  const stateFile = expandHome(source.stateFile ?? '') || defaultStateFile()
  const provider = String(source.provider ?? DEFAULT_PROVIDER).trim() || DEFAULT_PROVIDER
  const fallback = String(source.fallbackProvider ?? FALLBACK_PROVIDER).trim()
  return {
    enabled: source.enabled !== false,
    provider,
    fallbackProvider: fallback !== '' && fallback !== provider ? fallback : '',
    apiKeyEnv,
    catalogNetwork: source.catalogNetwork !== false,
    appName: String(source.appName ?? 'DeepSeek Harness').trim(),
    appUrl: String(source.appUrl ?? 'https://github.com/deepseek-ai/deepseek-harness').trim(),
    stateFile,
    catalogFile: expandHome(source.catalogFile ?? '') || defaultCatalogFile(),
  }
}
