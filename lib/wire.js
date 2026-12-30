/**
 * The OpenRouter wire: harness messages to a chat-completions request body, and
 * the streaming reply back into harness `StreamChunk` values.
 *
 * Nothing here reads configuration: the caller supplies the resolved routing
 * state, the credential, and the request. That keeps the request body a pure
 * function of state and options, which is what makes the forced-JSON box
 * predictable.
 *
 * @module dsh-openrouter/wire
 */

import { deepMerge, parseExtraBody } from './state.js'
import { attributionUserAgent } from './user-agent.js'

/** Default endpoint when the store names none. */
export const PUBLIC_BASE_URL = 'https://openrouter.ai/api/v1'

/**
 * The one model the native model list offers; the panel decides the real model.
 * Defined here because the request builder is what refuses an unconfigured one.
 */
export const CONFIGURED_MODEL = 'configured'

/** Byte target one request image is normalized to. */
const IMAGE_MAX_BYTES = 4 * 1024 * 1024

/** Longest side one request image is normalized to. */
const IMAGE_MAX_SIDE = 2048

/**
 * Build the failure an adapter throws.
 *
 * `dsh-llm` normalizes a thrown error into a terminal `finish` chunk, but only
 * trusts the carried facts: a non-`HarnessError` keeps its code only when the
 * error owns the same `code` property and a matching `failure.code`. Both are
 * set here, which is also what makes `dsh-llm-retry` retry a `RATE_LIMIT`.
 * @param {string} message - what went wrong.
 * @param {string} code - one of the LLM failure codes.
 * @param {Record<string, unknown>} [extra] - status, retry hint, request id.
 * @returns the error to throw.
 */
export function llmFailure(message, code, extra = {}) {
  const failure = new Error(message)
  failure.code = code
  failure.failure = { message, code, ...extra }
  return failure
}

/** @param {unknown} value @returns {value is Record<string, any>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value @returns {number} */
function count(value) {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : 0
}

/**
 * Whether a string carries any non-whitespace character.
 * @param {unknown} value - candidate text.
 */
function hasText(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * Join the text blocks of one harness message.
 * @param {unknown} content - a message's content blocks.
 */
export function textOfBlocks(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * The request-image target for one attachment: bounded by side and by bytes.
 *
 * The harness names these fields `maxImageBytes` and `imageTargetBytes`
 * (0.3), and older releases read `maxBytes`; all three carry the same budget so
 * either shape is understood.
 * @param {{ width: number, height: number }} image - the durable reference.
 */
export function imageTarget(image) {
  const width = Number(image?.width) > 0 ? Number(image.width) : IMAGE_MAX_SIDE
  const height = Number(image?.height) > 0 ? Number(image.height) : IMAGE_MAX_SIDE
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    maxImageBytes: IMAGE_MAX_BYTES,
    imageTargetBytes: IMAGE_MAX_BYTES,
    maxBytes: IMAGE_MAX_BYTES,
  }
}

/**
 * Turn one durable image block into an OpenAI-compatible image part.
 *
 * A route that cannot produce the bytes is not a failed request: the model
 * receives a text line naming the image instead, exactly as a text-only route
 * would see.
 * @param {any} ctx - the plugin context (`attachments` is optional).
 * @param {Record<string, any>} block - the image block.
 * @param {AbortSignal | undefined} signal - request cancellation.
 * @returns an image part, or a text part describing the failure.
 */
async function imagePart(ctx, block, signal) {
  const attachment = isRecord(block.attachment) ? block.attachment : null
  const name = attachment?.name ?? attachment?.attachmentId ?? 'image'
  try {
    const service = typeof ctx.get === 'function' ? ctx.get('attachments') : undefined
    if (service === undefined || service === null) throw new Error('this composition has no attachment service')
    const request = await service.readImageRequest(attachment, imageTarget(attachment), signal)
    const bytes = request?.data
    if (bytes === undefined || bytes === null) throw new Error('the attachment service returned no bytes')
    const base64 = Buffer.from(bytes).toString('base64')
    return { type: 'image_url', image_url: { url: `data:${request.mediaType ?? attachment?.mediaType ?? 'image/png'};base64,${base64}` } }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { type: 'text', text: `[attached image ${name} could not be sent: ${reason}]` }
  }
}

/**
 * Convert one content-block list into OpenAI content parts.
 * @returns text parts plus image parts, in block order.
 */
async function contentParts(ctx, content, signal) {
  const parts = []
  if (!Array.isArray(content)) return parts
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block.type === 'text' && typeof block.text === 'string' && block.text !== '') {
      parts.push({ type: 'text', text: block.text })
      continue
    }
    if (block.type === 'image') parts.push(await imagePart(ctx, block, signal))
  }
  return parts
}

/**
 * Collapse parts into the wire's `content` value: a bare string when the
 * message holds text only, an array of parts otherwise.
 * @param {Array<Record<string, unknown>>} parts - ordered content parts.
 */
function wireContent(parts) {
  const images = parts.filter((part) => part.type === 'image_url')
  if (images.length === 0) {
    return parts.map((part) => String(part.text ?? '')).join('\n')
  }
  return parts
}

/**
 * Build the request messages for one call.
 * @param {any} ctx - the plugin context.
 * @param {Record<string, any>} options - the harness request.
 */
export async function toRequestMessages(ctx, options) {
  /** @type {Array<Record<string, unknown>>} */
  const messages = []
  if (hasText(options.system)) messages.push({ role: 'system', content: options.system })
  const history = Array.isArray(options.messages) ? options.messages : []
  for (const message of history) {
    if (!isRecord(message)) continue
    const role = message.role
    if (role === 'system' || role === 'developer') {
      const text = textOfBlocks(message.content)
      if (text.trim() !== '') messages.push({ role: 'system', content: text })
      continue
    }
    if (role === 'user') {
      const parts = await contentParts(ctx, message.content, options.signal)
      const content = wireContent(parts)
      if (typeof content === 'string' && content === '') continue
      messages.push({ role: 'user', content })
      continue
    }
    if (role === 'assistant') {
      const text = textOfBlocks(message.content)
      const calls = Array.isArray(message.content)
        ? message.content.filter((block) => isRecord(block) && block.type === 'tool-call')
        : []
      if (text.trim() === '' && calls.length === 0) continue
      /** @type {Record<string, unknown>} */
      const entry = { role: 'assistant', content: text === '' ? null : text }
      if (calls.length > 0) {
        entry.tool_calls = calls.map((block) => ({
          id: String(block.id ?? ''),
          type: 'function',
          function: {
            name: String(block.name ?? ''),
            arguments: typeof block.arguments === 'string' && block.arguments.trim() !== '' ? block.arguments : '{}',
          },
        }))
      }
      messages.push(entry)
      continue
    }
    if (role === 'tool') {
      const text = textOfBlocks(message.content)
      const callId = String(message.toolCallId ?? message.source?.callId ?? '')
      messages.push({ role: 'tool', tool_call_id: callId, content: text === '' ? '(no output)' : text })
      const images = Array.isArray(message.content)
        ? message.content.filter((block) => isRecord(block) && block.type === 'image')
        : []
      if (images.length > 0) {
        const parts = [{ type: 'text', text: 'Image output of the tool call above:' }]
        for (const image of images) parts.push(await imagePart(ctx, image, options.signal))
        messages.push({ role: 'user', content: parts })
      }
      continue
    }
  }
  return messages
}

/**
 * Build the tool declaration list the wire expects.
 * @param {unknown} tools - the harness tool schemas.
 */
export function toWireTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return undefined
  return tools
    .filter((tool) => isRecord(tool) && typeof tool.name === 'string' && tool.name !== '')
    .map((tool) => ({
      type: 'function',
      function: {
        name: String(tool.name),
        description: typeof tool.description === 'string' ? tool.description : '',
        parameters: isRecord(tool.parameters) ? tool.parameters : { type: 'object', properties: {} },
      },
    }))
}

/**
 * Assemble the request body: the model list, routing state, then the forced
 * JSON last.
 *
 * The order is the contract of the panel's JSON section: whatever that box
 * holds wins, including over the model and the routing fields, because that is
 * what "forced into the request body" means to the person typing it.
 *
 * Model selection: the panel's checked models are the route's candidate models,
 * in their saved order. The model the composer selected stays primary while it
 * is in that list; otherwise the list's first entry becomes primary and the
 * rest travel as OpenRouter's ordered fallback array.
 * @param {Record<string, any>} request - `{ ctx, state, options, appUrl }`.
 * @returns the JSON-serializable request body.
 */
export async function buildRequestBody({ ctx, state, options, appUrl, modelInfoFor }) {
  const chosen = String(options.model ?? '')
  const messages = await toRequestMessages(ctx, options)
  /** @type {Record<string, any>} */
  const body = { model: chosen, messages, stream: true, stream_options: { include_usage: true } }

  const tools = toWireTools(options.tools)
  if (tools !== undefined) {
    body.tools = tools
    body.tool_choice = 'auto'
  }
  if (typeof options.maxTokens === 'number' && options.maxTokens > 0) body.max_completion_tokens = options.maxTokens
  if (typeof options.temperature === 'number') body.temperature = options.temperature
  if (Array.isArray(options.stop) && options.stop.length > 0) body.stop = options.stop

  const routing = isRecord(state.routing) ? state.routing : {}
  const selectedModels = Array.isArray(routing.models) ? routing.models.filter((entry) => typeof entry === 'string' && entry !== '') : []
  let primary = chosen
  let fallbacks = []
  if (selectedModels.length > 0) {
    if (selectedModels.includes(chosen)) {
      fallbacks = selectedModels.filter((entry) => entry !== chosen)
    } else {
      primary = selectedModels[0]
      fallbacks = selectedModels.slice(1)
    }
  }
  if (primary === CONFIGURED_MODEL) {
    throw llmFailure(
      'dsh-openrouter: no model is configured. Open the OpenRouter panel (composer → model menu → OpenRouter), tick at least one model under Model Select, and save.',
      'INVALID_CONFIG',
    )
  }
  body.model = primary
  if (fallbacks.length > 0) body.models = fallbacks

  // The two provider controls this plugin sends are the allow-list and the
  // priority order the panel arranges.
  //
  // The panel's switches decide which endpoints may serve the primary model;
  // `only` is the one field that expresses exactly that. `ignore`, `sort`,
  // `allow_fallbacks`, `data_collection` and `require_parameters` are
  // deliberately never sent: account-level privacy settings already shape the
  // provider pool, and combining them with a request-level deny list produced a
  // hard "All providers have been ignored" failure (HTTP 404).
  //
  // The allow-list carries endpoint slugs, not bare provider slugs, so a tier
  // variant stays addressable: `google-vertex/global/priority` selects that
  // priority endpoint while `google-vertex` would have admitted every tier.
  // The panel's filters narrow this list, so "all selected + EU only" travels as
  // the EU endpoints alone.
  //
  // `allowed` is `null` (or absent) when every endpoint of the model is allowed,
  // so nothing is sent; an empty list means the panel allows nothing, which is a
  // configuration error rather than a request OpenRouter could honour.
  const perModel = isRecord(state.perModel) && isRecord(state.perModel[primary]) ? state.perModel[primary] : {}
  const allowed = Array.isArray(perModel.allowed) ? endpointSlugs(perModel.allowed) : null
  if (allowed !== null && allowed.length === 0) {
    throw llmFailure(
      `dsh-openrouter: every provider is switched off for "${primary}". Open the OpenRouter panel, enable at least one provider for that model, and save.`,
      'INVALID_CONFIG',
    )
  }
  // Dragging a provider row is a priority statement: the order of the ticked
  // providers in the panel is sent as `provider.order` (base slugs,
  // de-duplicated, first occurrence wins). Unticked providers never appear in
  // that order; with every provider ticked there is no allow-list, so the
  // arranged order alone travels. See providerOrder().
  const orderedSlugs = providerOrder(perModel.order, allowed)
  /** @type {Record<string, unknown>} */
  const provider = {}
  if (allowed !== null) provider.only = allowed
  if (orderedSlugs.length > 0) provider.order = orderedSlugs
  if (Object.keys(provider).length > 0) body.provider = provider

  if (hasText(state.serviceTier) && state.serviceTier !== 'auto') body.service_tier = state.serviceTier

  // Sampling parameters and the reasoning level are configured per model inside
  // that model's card. A model without its own entry falls back to the legacy
  // root-level values, which is how a document written before the move (or a
  // model the panel never opened) keeps its behaviour.
  const reasoningSetting = hasText(perModel.reasoning) ? perModel.reasoning : (hasText(state.reasoning) ? state.reasoning : 'off')
  // The route advertises a single "Configured" reasoning level; its real value
  // is the panel's, not the one the composer echoes back.
  if (reasoningSetting !== 'off') body.reasoning = { effort: reasoningSetting }

  const sampling = isRecord(perModel.sampling) ? perModel.sampling : (isRecord(state.sampling) ? state.sampling : {})
  for (const field of ['max_tokens', 'temperature', 'top_p', 'top_k', 'min_p', 'top_a', 'frequency_penalty', 'presence_penalty', 'repetition_penalty', 'seed', 'top_logprobs']) {
    const entry = isRecord(sampling[field]) ? sampling[field] : null
    if (entry === null || entry.enabled !== true) continue
    if (typeof entry.value !== 'number' || !Number.isFinite(entry.value)) continue
    body[field] = entry.value
    // The panel's own output cap wins over the harness default; sending both
    // would mean the same budget twice.
    if (field === 'max_tokens') delete body.max_completion_tokens
  }
  const verbosity = isRecord(sampling.verbosity) ? sampling.verbosity : null
  if (verbosity !== null && verbosity.enabled === true && typeof verbosity.value === 'string' && verbosity.value !== '') {
    body.verbosity = verbosity.value
  }

  // The panel already shows only the levels the selected model declares, so this
  // is the safety net for a state written before the catalogue was known (or by
  // hand): a level the model does not support never travels. The model's own
  // default effort replaces it, and `off`/nothing is sent when it declares none.
  if (typeof modelInfoFor === 'function') {
    let entry
    try {
      entry = await modelInfoFor(primary)
    } catch {
      entry = undefined
    }
    if (isRecord(entry)) {
      if (isRecord(body.reasoning) && typeof body.reasoning.effort === 'string') {
        const efforts = Array.isArray(entry.efforts) ? entry.efforts : []
        if (!efforts.includes(body.reasoning.effort)) {
          const fallback = typeof entry.defaultEffort === 'string' && efforts.includes(entry.defaultEffort) ? entry.defaultEffort : ''
          if (fallback !== '') body.reasoning = { effort: fallback }
          else delete body.reasoning
        }
      }
      const parameters = Array.isArray(entry.supportedParameters) ? entry.supportedParameters : []
      if (body.verbosity !== undefined && !parameters.includes('verbosity')) delete body.verbosity
    }
  }

  const forced = parseExtraBody(state.extraBodyText ?? '')
  if (!forced.ok) {
    throw llmFailure(`dsh-openrouter: the forced request-body JSON is invalid — ${forced.error}`, 'INVALID_CONFIG')
  }
  return deepMerge(body, forced.value)
}

/**
 * Validate and normalize the panel's allowed endpoints.
 *
 * Each entry is an OpenRouter endpoint slug (`provider[/variant][/region][/tier]`),
 * so the tier variants the panel offers survive the trip.
 * @param {unknown} values - endpoint tags.
 * @returns de-duplicated, syntactically valid endpoint slugs.
 */
export function endpointSlugs(values) {
  if (!Array.isArray(values)) return []
  const seen = new Set()
  const slugs = []
  const segment = /^[a-z0-9][a-z0-9._-]*$/
  for (const value of values) {
    if (typeof value !== 'string') continue
    const tag = value.trim().toLowerCase()
    if (tag === '' || seen.has(tag)) continue
    const parts = tag.split('/')
    if (parts.length > 4 || parts.some((part) => !segment.test(part))) continue
    seen.add(tag)
    slugs.push(tag)
  }
  return slugs
}

/**
 * Normalize endpoint tags or provider slugs into provider slugs:
 * `google-vertex/global/priority` → `google-vertex`.
 * @param {unknown} values - tags or slugs.
 * @returns ordered, de-duplicated, syntactically valid slugs.
 */
export function providerSlugs(values) {
  if (!Array.isArray(values)) return []
  const seen = new Set()
  const slugs = []
  for (const value of values) {
    if (typeof value !== 'string') continue
    const slug = value.trim().split('/')[0].toLowerCase()
    if (slug === '' || seen.has(slug) || !/^[a-z0-9][a-z0-9._-]*$/.test(slug)) continue
    seen.add(slug)
    slugs.push(slug)
  }
  return slugs
}

/**
 * The provider slugs to send as `provider.order`, in the order the panel
 * shows them.
 *
 * The panel always draws allowed (ticked) providers above unticked ones, and
 * the stored tag order (`perModel.order`) decides the sequence inside each
 * group. `provider.order` speaks provider slugs (the base of an endpoint tag),
 * so:
 *  - with an allow-list only allowed providers appear: the ticked providers
 *    ordered by the stored arrangement, then any allowed provider absent from
 *    that arrangement in allow-list order (the panel's default row order);
 *  - without an allow-list (every provider allowed) the stored order's slugs
 *    are sent as arranged;
 *  - neither an arrangement nor an allow-list means no `provider` field.
 * @param {unknown} orderValues - stored tag order (`perModel.order`).
 * @param {unknown} allowedValues - endpoint slugs (`perModel.allowed`) or null/absent.
 * @returns ordered, de-duplicated provider slugs.
 */
export function providerOrder(orderValues, allowedValues) {
  const order = providerSlugs(orderValues)
  const allowed = Array.isArray(allowedValues) ? endpointSlugs(allowedValues) : null
  if (allowed === null) return order
  const allowedSlugs = providerSlugs(allowed)
  const allowedSet = new Set(allowedSlugs)
  const result = order.filter((slug) => allowedSet.has(slug))
  for (const slug of allowedSlugs) if (!result.includes(slug)) result.push(slug)
  return result
}

/**
 * The ordered slugs of a stored tag order; kept for callers that still read one.
 * @param {unknown} order - the stored tag order.
 * @returns ordered, de-duplicated slugs.
 */
export function orderSlugs(order) {
  return providerSlugs(order)
}

/**
 * Split a `text/event-stream` body into `data:` payloads, ignoring comments.
 * @param {ReadableStream<Uint8Array>} stream - the response body.
 */
export async function* ssePayloads(stream) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      // A frame ends at a blank line, which may be spelled `\n\n` or `\r\n\r\n`.
      // Normalizing the whole buffer (not each chunk) keeps a `\r\n` split across
      // two reads intact.
      buffer = buffer.replace(/\r\n/g, '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const payload = framePayload(frame)
        if (payload !== null) yield payload
        boundary = buffer.indexOf('\n\n')
      }
    }
    buffer += decoder.decode()
    const tail = framePayload(buffer.replace(/\r\n/g, '\n'))
    if (tail !== null) yield tail
  } finally {
    try {
      await reader.cancel()
    } catch {
      // A cancelled body is the normal end of an aborted request.
    }
  }
}

/**
 * Extract the `data:` payload of one SSE frame.
 * @param {string} frame - the raw frame text.
 * @returns the joined payload, or null for a frame that carries none.
 */
function framePayload(frame) {
  const lines = frame.split('\n')
  const data = []
  for (const line of lines) {
    const text = line.endsWith('\r') ? line.slice(0, -1) : line
    if (text.startsWith('data:')) data.push(text.slice(5).replace(/^ /, ''))
  }
  if (data.length === 0) return null
  const joined = data.join('\n').trim()
  return joined === '' ? null : joined
}

/**
 * Reasoning text carried by one streamed delta, across the spellings providers
 * use for it.
 * @param {Record<string, any>} delta - the OpenAI delta object.
 */
function reasoningTexts(delta) {
  // Providers repeat the same delta under several keys: OpenRouter sets both
  // `reasoning` and `reasoning_details[].text`, and some models also echo
  // `reasoning_content`. Taking every spelling produced the doubled text
  // ("TheThe user sent user sent…") the thinking panel used to show, so the
  // first spelling that carries text wins and the rest are ignored.
  for (const key of ['reasoning', 'reasoning_content', 'thinking']) {
    if (typeof delta[key] === 'string' && delta[key] !== '') return [delta[key]]
  }
  const out = []
  if (Array.isArray(delta.reasoning_details)) {
    for (const detail of delta.reasoning_details) {
      if (!isRecord(detail) || typeof detail.text !== 'string' || detail.text === '') continue
      if (out.indexOf(detail.text) < 0) out.push(detail.text)
    }
  }
  return out
}

/**
 * Convert one usage object into the harness token accounting, whose counts are
 * disjoint: cached input is reported separately from fresh input.
 * @param {Record<string, any>} usage - the wire usage object.
 */
export function mapUsage(usage) {
  const prompt = count(usage.prompt_tokens ?? usage.input_tokens)
  const completion = count(usage.completion_tokens ?? usage.output_tokens)
  const promptDetails = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {}
  const completionDetails = isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : {}
  const cached = count(promptDetails.cached_tokens ?? usage.cache_read_input_tokens)
  const reasoningTokens = count(completionDetails.reasoning_tokens)
  return {
    inputTokens: Math.max(0, prompt - cached),
    outputTokens: completion,
    totalTokens: count(usage.total_tokens) || prompt + completion,
    ...(cached > 0 ? { cacheReadTokens: cached } : {}),
    ...(reasoningTokens > 0 ? { reasoningTokens } : {}),
  }
}

/**
 * Parse a `retry-after` header into milliseconds.
 * @param {string | null} value - the header value.
 */
function retryAfterMs(value) {
  if (value === null || value.trim() === '') return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000)
  const date = Date.parse(value)
  if (Number.isFinite(date)) {
    const delta = date - Date.now()
    return delta > 0 ? delta : undefined
  }
  return undefined
}

/**
 * Map a failed HTTP reply into an LLM failure.
 * @param {Response} response - the reply.
 * @param {AbortSignal | undefined} signal - request cancellation.
 */
export async function httpFailure(response, signal) {
  let detail = ''
  try {
    detail = await response.text()
  } catch {
    detail = ''
  }
  let message = ''
  try {
    const parsed = JSON.parse(detail)
    message = String(parsed?.error?.message ?? parsed?.error ?? parsed?.message ?? '')
  } catch {
    message = detail
  }
  if (signal?.aborted) return llmFailure('dsh-openrouter: the request was cancelled', 'ABORTED')
  const status = response.status
  const text = `${message}`.slice(0, 600)
  let code
  if (status === 401 || status === 403) code = 'AUTH'
  else if (status === 402) code = 'QUOTA'
  else if (status === 429) code = 'RATE_LIMIT'
  else if (status === 400 || status === 413 || status === 422) code = 'INVALID_REQUEST'
  else if (status >= 500 && status < 600) code = 'SERVER'
  else code = `HTTP_${status}`
  if (/context length|context window|too many tokens|maximum context/i.test(text)) code = 'CONTEXT_WINDOW_EXCEEDED'
  let summary = `OpenRouter HTTP ${status}${text === '' ? '' : `: ${text}`}`
  if (status === 404 && /all providers have been ignored/i.test(text)) {
    summary += ` — every provider the panel allows is excluded by the account's privacy settings (https://openrouter.ai/settings/privacy). Widen either the panel's allow-list or the account settings.`
  }
  const retryAfter = retryAfterMs(response.headers.get('retry-after'))
  const requestId = response.headers.get('x-request-id') ?? response.headers.get('request-id') ?? undefined
  return llmFailure(
    summary,
    code,
    { status, ...(retryAfter === undefined ? {} : { providerRetryAfterMs: retryAfter }), ...(requestId ? { requestId } : {}) },
  )
}

/**
 * Stream one chat completion and convert it into harness chunks.
 *
 * Block indexes are allocated on first appearance, so a reply that reasons
 * before it speaks produces `reasoning` at index 0 and `text` at index 1 — the
 * order the harness assembler keeps in the final message.
 * @param {Record<string, any>} request - `{ body, baseUrl, apiKey, appUrl, signal }`.
 * @yields harness `StreamChunk` values.
 */
export const lastServed = { model: '', provider: '', at: '' }

export async function* streamCompletion({ body, baseUrl, apiKey, appUrl, signal, onServed }) {
  const headers = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'user-agent': attributionUserAgent(),
  }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  if (appUrl) headers['http-referer'] = appUrl

  let response
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw llmFailure('dsh-openrouter: the request was cancelled', 'ABORTED')
    const message = error instanceof Error ? error.message : String(error)
    throw llmFailure(`OpenRouter request failed: ${message}`, 'TRANSPORT')
  }
  if (!response.ok) throw await httpFailure(response, signal)
  if (response.body === null) throw llmFailure('OpenRouter returned no response body', 'STREAM_CLOSED')

  let nextIndex = 0
  /** @type {{ index: number, parts: string[] } | null} */
  let textBlock = null
  /** @type {{ index: number, parts: string[] } | null} */
  let reasoningBlock = null
  /** @type {Map<number, { index: number, id: string, name: string, args: string }>} */
  const toolBlocks = new Map()
  let finishReason = ''
  let usage = null
  let done = false

  for await (const payload of ssePayloads(response.body)) {
    if (payload !== '[DONE]' && typeof payload === 'object' && payload !== null) {
      if (typeof payload.model === 'string' && payload.model !== '') lastServed.model = payload.model
      if (typeof payload.provider === 'string' && payload.provider !== '') lastServed.provider = payload.provider
      lastServed.at = new Date().toISOString()
      onServed?.(lastServed)
    }
    if (payload === '[DONE]') {
      done = true
      break
    }
    let parsed
    try {
      parsed = JSON.parse(payload)
    } catch {
      throw llmFailure(`OpenRouter sent a malformed stream frame: ${payload.slice(0, 200)}`, 'MALFORMED_RESPONSE')
    }
    if (!isRecord(parsed)) continue
    if (isRecord(parsed.error)) {
      const detail = String(parsed.error.message ?? parsed.error.code ?? 'unknown provider error')
      throw llmFailure(`OpenRouter reported a stream error: ${detail}`, 'SERVER')
    }
    if (isRecord(parsed.usage)) usage = parsed.usage
    const choices = Array.isArray(parsed.choices) ? parsed.choices : []
    const choice = choices[0]
    if (!isRecord(choice)) continue
    if (isRecord(choice.error)) {
      const detail = String(choice.error.message ?? choice.error.code ?? 'unknown provider error')
      throw llmFailure(`OpenRouter reported a stream error: ${detail}`, 'SERVER')
    }
    const delta = isRecord(choice.delta) ? choice.delta : {}

    for (const reasoningText of reasoningTexts(delta)) {
      if (reasoningBlock === null) {
        reasoningBlock = { index: nextIndex++, parts: [] }
        yield { type: 'block-start', index: reasoningBlock.index, blockType: 'reasoning' }
      }
      reasoningBlock.parts.push(reasoningText)
      yield { type: 'reasoning-delta', index: reasoningBlock.index, text: reasoningText }
    }

    if (typeof delta.content === 'string' && delta.content !== '') {
      if (textBlock === null) {
        textBlock = { index: nextIndex++, parts: [] }
        yield { type: 'block-start', index: textBlock.index, blockType: 'text' }
      }
      textBlock.parts.push(delta.content)
      yield { type: 'text-delta', index: textBlock.index, text: delta.content }
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const call of delta.tool_calls) {
        if (!isRecord(call)) continue
        const slot = Number.isInteger(call.index) ? Number(call.index) : toolBlocks.size
        const name = isRecord(call.function) && typeof call.function.name === 'string' ? call.function.name : ''
        const argumentDelta = isRecord(call.function) && typeof call.function.arguments === 'string' ? call.function.arguments : ''
        let entry = toolBlocks.get(slot)
        if (entry === undefined) {
          entry = { index: nextIndex++, id: '', name: '', args: '' }
          toolBlocks.set(slot, entry)
          yield { type: 'block-start', index: entry.index, blockType: 'tool-call' }
        }
        if (typeof call.id === 'string' && call.id !== '') entry.id = call.id
        if (name !== '') entry.name = entry.name === '' ? name : entry.name
        if (argumentDelta !== '') entry.args += argumentDelta
        yield {
          type: 'tool-call-delta',
          index: entry.index,
          id: entry.id === '' ? `call_${slot}` : entry.id,
          ...(name === '' ? {} : { name }),
          argumentsDelta: argumentDelta,
        }
      }
    }

    if (typeof choice.finish_reason === 'string' && choice.finish_reason !== '') {
      finishReason = choice.finish_reason
    }
  }

  if (reasoningBlock !== null) {
    yield { type: 'block-end', index: reasoningBlock.index, block: { type: 'reasoning', text: reasoningBlock.parts.join('') } }
  }
  if (textBlock !== null) {
    yield { type: 'block-end', index: textBlock.index, block: { type: 'text', text: textBlock.parts.join('') } }
  }
  const toolEntries = [...toolBlocks.values()].sort((left, right) => left.index - right.index)
  for (const entry of toolEntries) {
    const raw = entry.args.trim() === '' ? '{}' : entry.args
    if (finishReason !== 'length') {
      try {
        JSON.parse(raw)
      } catch {
        throw llmFailure(
          `OpenRouter streamed tool arguments that are not valid JSON for "${entry.name}"`,
          'MALFORMED_RESPONSE',
        )
      }
    }
    yield {
      type: 'block-end',
      index: entry.index,
      block: { type: 'tool-call', id: entry.id === '' ? `call_${entry.index}` : entry.id, name: entry.name, arguments: raw },
    }
  }

  if (usage !== null) yield { type: 'usage', usage: mapUsage(usage) }

  const hasBlocks = reasoningBlock !== null || textBlock !== null || toolEntries.length > 0
  if (finishReason === '') {
    if (!done) throw llmFailure('OpenRouter closed the stream without a finish reason', 'STREAM_CLOSED')
  }
  if (finishReason === 'content_filter') {
    yield { type: 'finish', reason: { kind: 'error', failure: { message: 'OpenRouter refused the completion', code: 'CONTENT_REFUSED' } } }
    return
  }
  if (!hasBlocks && finishReason !== 'length') {
    yield { type: 'finish', reason: { kind: 'error', failure: { message: 'OpenRouter returned no content', code: 'EMPTY_RESPONSE' } } }
    return
  }
  if (toolEntries.length > 0) {
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
    return
  }
  if (finishReason === 'length') {
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
    return
  }
  yield { type: 'finish', reason: { kind: 'stop' } }
}
