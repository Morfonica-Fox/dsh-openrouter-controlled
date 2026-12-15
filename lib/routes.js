/**
 * The browser surface of the plugin.
 *
 * One prefix route (`/openrouter`) serves both UI halves: the settings page
 * reads and writes the credential, and the composer panel reads and writes the
 * routing state, the model catalog, and one model's provider statistics.
 *
 * Writes are refused unless the request comes from this machine and from the
 * page this server serves. Nothing here returns the API key.
 *
 * @module dsh-openrouter/routes
 */

import { spawn } from 'node:child_process'
import { dirname } from 'node:path'

import { resolveBaseUrl } from './catalog.js'
import { normalizeState } from './state.js'
import { buildRequestBody, CONFIGURED_MODEL } from './wire.js'
import { PUBLIC_BASE_URL } from './wire.js'

/** Path prefix this plugin owns on the profile's web server. */
export const ROUTE_PATH = '/openrouter'

/** Largest request body accepted, in bytes. */
const MAX_BODY_BYTES = 1024 * 1024

/**
 * Write one JSON reply.
 * @param {import('node:http').ServerResponse} response - the reply.
 * @param {number} status - HTTP status.
 * @param {unknown} payload - JSON-serializable body.
 */
function sendJson(response, status, payload) {
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(JSON.stringify(payload))
}

/**
 * Whether a request reached this machine over loopback.
 * @param {import('node:http').IncomingMessage} request - the request.
 */
function fromLoopback(request) {
  const address = request.socket?.remoteAddress ?? ''
  return address === '' || address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.')
}

/**
 * Whether a browser request comes from the page this server serves.
 * @param {import('node:http').IncomingMessage} request - the request.
 */
function sameOrigin(request) {
  const origin = request.headers.origin
  if (origin === undefined || origin === '') return true
  const host = request.headers.host
  if (host === undefined) return false
  try {
    const url = new URL(origin)
    if (url.protocol === 'dsh-app:') return true
    return url.host === host
  } catch {
    return false
  }
}

/**
 * Read and parse a JSON request body under a size cap.
 * @param {import('node:http').IncomingMessage} request - the request.
 */
async function readJsonBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(buffer)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/**
 * Build the prefix handler.
 * @param {{
 *   store: { read: Function, update: Function },
 *   credentials: { read: Function, describe: Function, save: Function, clear: Function },
 *   catalog: { models: Function, endpointsOf: Function, invalidate: Function },
 *   config: { apiKeyEnv: string, stateFile: string },
 *   status: { get: () => Record<string, unknown> },
 *   logger?: any,
 * }} options - the plugin's collaborators.
 */
export function createRouteHandler({ store, credentials, catalog, config, status, logger }) {
  /**
   * The model list the browser filters and shows.
   * @param {string} baseUrl - the endpoint root.
   * @param {string} apiKey - the resolved credential, possibly empty.
   * @param {boolean} allowNetwork - whether this read may contact the endpoint.
   */
  const modelList = async (baseUrl, apiKey, allowNetwork) => {
    const read = await catalog.models({
      baseUrl,
      apiKey: apiKey === '' ? undefined : apiKey,
      allowNetwork,
    })
    return {
      source: read.source,
      ...(typeof read.error === 'string' && read.error !== '' ? { error: read.error } : {}),
      models: read.models.map((model) => ({
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        maxCompletionTokens: model.maxCompletionTokens,
        inputModalities: model.inputModalities,
        efforts: model.efforts,
      })),
    }
  }

  const describe = async () => ({
    state: await store.read(),
    key: await credentials.describe(),
    status: status.get(),
    last: status.get ? status.get().last ?? null : null,
    stateFile: config.stateFile,
    credentialRef: config.apiKeyEnv,
  })

  return async (request, response) => {
    const method = request.method ?? 'GET'
    const url = new URL(request.url ?? '/', 'http://placeholder')
    const path = url.pathname.replace(/\/+$/, '')
    const suffix = path.startsWith(ROUTE_PATH) ? path.slice(ROUTE_PATH.length) : path

    try {
      if (method === 'GET' && (suffix === '' || suffix === '/state')) {
        sendJson(response, 200, await describe())
        return
      }

      if (method === 'GET' && suffix === '/models') {
        // Opening the panel must never contact the endpoint: the cached
        // catalog (or the built-in list) answers here, and the Refresh button
        // is the explicit request that fetches.
        const state = await store.read()
        const baseUrl = resolveBaseUrl(state, PUBLIC_BASE_URL)
        const apiKey = await credentials.read()
        sendJson(response, 200, await modelList(baseUrl, apiKey, false))
        return
      }

      if (method === 'GET' && suffix === '/providers') {
        const model = (url.searchParams.get('model') ?? '').trim()
        if (model === '') {
          sendJson(response, 400, { error: 'the model query parameter is required' })
          return
        }
        const state = await store.read()
        const baseUrl = resolveBaseUrl(state, PUBLIC_BASE_URL)
        const apiKey = await credentials.read()
        const force = url.searchParams.get('force') === '1'
        const read = await catalog.endpointsOf({
          baseUrl,
          apiKey: apiKey === '' ? undefined : apiKey,
          model,
          force,
          allowNetwork: config.catalogNetwork !== false,
        })
        sendJson(response, 200, read)
        return
      }

      if (method === 'POST') {
        if (!sameOrigin(request) || !fromLoopback(request)) {
          sendJson(response, 403, { error: 'this route accepts writes only from this machine and this page' })
          return
        }
        const body = await readJsonBody(request)

        if (suffix === '/state') {
          if (body !== null && typeof body === 'object' && body.replace === true && body.state !== null && typeof body.state === 'object') {
            // Import: the file the user picked replaces the whole document.
            const imported = normalizeState(body.state)
            const state = await store.write(imported)
            sendJson(response, 200, { state, key: await credentials.describe(), imported: true })
            return
          }
          const state = await store.update(body)
          sendJson(response, 200, { state, key: await credentials.describe() })
          return
        }

        if (suffix === '/reveal') {
          const directory = dirname(config.stateFile)
          const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
          const child = spawn(command, [directory], { detached: true, stdio: 'ignore' })
          child.on('error', () => {})
          child.unref()
          sendJson(response, 200, { ok: true, directory })
          return
        }

        if (suffix === '/key') {
          if (body?.clear === true) {
            await credentials.clear()
            sendJson(response, 200, { key: await credentials.describe() })
            return
          }
          const value = typeof body?.value === 'string' ? body.value.trim() : ''
          if (value === '') {
            sendJson(response, 400, { error: 'the key must be a non-empty string' })
            return
          }
          await credentials.save(value)
          sendJson(response, 200, { key: await credentials.describe() })
          return
        }

        if (suffix === '/preview') {
          // Build the body the plugin would send for this draft, without saving
          // it and without calling any model. A sample user message stands in for
          // the real conversation.
          const state = normalizeState(body !== null && typeof body === 'object' && body.state !== undefined ? body.state : body)
          const requestBody = await buildRequestBody({
            // No images are involved in a preview, so a context that cannot
            // resolve the attachment service is enough for the request builder.
            ctx: { get: () => undefined },
            state,
            appUrl: config.appUrl,
            options: {
              provider: status.get().provider,
              model: CONFIGURED_MODEL,
              messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
            },
          })
          sendJson(response, 200, { body: requestBody })
          return
        }

        if (suffix === '/refresh') {
          catalog.invalidate()
          const state = await store.read()
          const baseUrl = resolveBaseUrl(state, PUBLIC_BASE_URL)
          const apiKey = await credentials.read()
          sendJson(response, 200, await modelList(baseUrl, apiKey, config.catalogNetwork !== false))
          return
        }
      }

      sendJson(response, 404, { error: `no such OpenRouter route: ${method} ${suffix}` })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger?.warn?.(`dsh-openrouter: ${method} ${suffix} failed:`, message)
      // A body the caller sent badly is the caller's fault, not a server fault.
      const status = error instanceof SyntaxError || /request body too large/.test(message) ? 400 : 500
      sendJson(response, status, { error: message })
    }
  }
}
