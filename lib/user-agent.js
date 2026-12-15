/**
 * The `user-agent` value the harness asks every provider adapter to send.
 *
 * `@deepseek-ai/dsh-llm` builds `deepseek-harness/<version> (+repo)` from its own
 * package version. A plugin outside that package cannot import it without
 * depending on the installed version, so the version is read from the running
 * CLI manifest when it can be found and omitted when it cannot.
 *
 * @module dsh-openrouter/user-agent
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** Repository URL the harness publishes as the attribution contact. */
const PRODUCT_URL = 'https://github.com/deepseek-ai/deepseek-harness'

/** @type {string | null} */
let cached = null

/**
 * Best effort: `$DSH_INSTALL_DIR/package.json` is the running CLI manifest.
 * @returns the CLI version, or an empty string.
 */
function cliVersion() {
  const install = (process.env.DSH_INSTALL_DIR ?? '').trim()
  if (install === '') return ''
  try {
    const manifest = JSON.parse(readFileSync(join(install, 'package.json'), 'utf8'))
    return typeof manifest.version === 'string' ? manifest.version : ''
  } catch {
    // The manifest is optional; a plugin must not fail to load without it.
  }
  try {
    const preset = new URL('../../../dsh-agent-preset/package.json', import.meta.url)
    const manifest = JSON.parse(readFileSync(preset, 'utf8'))
    return typeof manifest.version === 'string' ? manifest.version : ''
  } catch {
    return ''
  }
}

/**
 * The value to send as `user-agent` on every provider request.
 * @returns a product token with the version when one could be resolved.
 */
export function attributionUserAgent() {
  if (cached !== null) return cached
  const version = cliVersion()
  const suffix = (process.env.DSH_USER_AGENT_SUFFIX ?? '').trim()
  const base = version === ''
    ? `deepseek-harness (+${PRODUCT_URL})`
    : `deepseek-harness/${version} (+${PRODUCT_URL})`
  cached = suffix === '' ? base : `${base} ${suffix}`
  return cached
}

/** Directory helper kept local so `catalog.js` needs no `node:path`. */
export const directoryOf = dirname
