/**
 * Offline checks for the Host half: state merging, request-body assembly, the
 * endpoint ranking, and the SSE → StreamChunk conversion.
 *
 * Nothing here reaches the network: `fetch` is replaced for the streaming test.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { defaultState, deepMerge, mergeState, normalizeState, parseExtraBody } from '../lib/state.js'
import { buildRequestBody, CONFIGURED_MODEL, endpointSlugs, orderSlugs, ssePayloads, streamCompletion, PUBLIC_BASE_URL } from '../lib/wire.js'
import { providerBucket, reasoningChoices, resolveBaseUrl, scoreEndpoints, supportsVerbosity, toCatalogModel, fallbackEffort } from '../lib/catalog.js'
import { createAdapter } from '../lib/adapter.js'
import { parsePolicies, residencyFrom } from '../lib/site.js'
import { readFileSync } from 'node:fs'

const fakeCtx = { get: () => undefined }

/** A minimal harness request. */
function request(overrides = {}) {
  return {
    provider: 'openrouter',
    model: 'anthropic/claude-sonnet-4',
    system: 'You are terse.',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    ],
    ...overrides,
  }
}

test('state: defaults round-trip and unknown values are refused', () => {
  const state = normalizeState({ routing: { strategy: 'nonsense' }, serviceTier: 'ultra' })
  assert.equal(state.routing.strategy, 'auto')
  assert.equal(state.serviceTier, 'auto')
  assert.deepEqual(state.routing.models, [])
  assert.equal(state.sampling.temperature.enabled, false)
})

test('state: merge replaces lists, toggles sampling, and can replace per-model maps', () => {
  const base = defaultState()
  const merged = mergeState(base, {
    routing: { strategy: 'throughput', models: ['a/b', 'c/d'] },
    sampling: { temperature: { enabled: true, value: 0.3 } },
    perModel: { 'x/y': { allowed: ['anthropic'] } },
  })
  assert.equal(merged.routing.strategy, 'throughput')
  assert.deepEqual(merged.routing.models, ['a/b', 'c/d'])
  assert.deepEqual(merged.sampling.temperature, { enabled: true, value: 0.3 })
  assert.deepEqual(merged.perModel['x/y'], { allowed: ['anthropic'], order: [] }, 'saving from the panel keeps only the allow-list and the display order')

  const replaced = mergeState(merged, { perModel: { 'z/w': { allowed: ['openai'] } }, perModelReplace: true })
  assert.equal(replaced.perModel['x/y'], undefined)
  assert.deepEqual(replaced.perModel['z/w'], { allowed: ['openai'], order: [] })
})

test('state: forced JSON must be an object', () => {
  assert.deepEqual(parseExtraBody(''), { ok: true, value: {} })
  assert.equal(parseExtraBody('[1,2]').ok, false)
  assert.equal(parseExtraBody('{nope}').ok, false)
  assert.deepEqual(parseExtraBody('{"transforms":["middle-out"]}'), { ok: true, value: { transforms: ['middle-out'] } })
})

test('state: deep merge replaces arrays rather than joining them', () => {
  const merged = deepMerge({ a: { b: [1, 2], c: 1 }, d: 2 }, { a: { b: [3] } })
  assert.deepEqual(merged, { a: { b: [3], c: 1 }, d: 2 })
})

test('wire: routing state becomes provider/service_tier/models fields', async () => {
  const state = mergeState(defaultState(), {
    serviceTier: 'flex',
    routing: {
      strategy: 'price',
      allowFallbacks: false,
      dataCollection: 'deny',
      requireParameters: true,
      only: ['anthropic'],
      models: ['openai/gpt-4o', 'anthropic/claude-sonnet-4'],
    },
    sampling: { temperature: { enabled: true, value: 0.2 }, seed: { enabled: true, value: 7 } },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request() })
  assert.equal(body.model, 'anthropic/claude-sonnet-4')
  assert.equal(body.stream, true)
  assert.deepEqual(body.stream_options, { include_usage: true })
  assert.equal(body.provider, undefined, 'no native provider controls are sent: the global lists are legacy')
  assert.equal(body.service_tier, 'flex')
  assert.deepEqual(body.models, ['openai/gpt-4o'], 'the primary model is not repeated in the fallback list')
  assert.equal(body.temperature, 0.2)
  assert.equal(body.seed, 7)
  assert.equal(body.top_p, undefined, 'an untouched sampling field is not sent')
  assert.deepEqual(body.messages[0], { role: 'system', content: 'You are terse.' })
})

test('wire: a composer model outside the candidate list hands the lead to the list', async () => {
  const state = mergeState(defaultState(), { routing: { models: ['a/one', 'b/two', 'c/three'] } })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'z/other' }) })
  assert.equal(body.model, 'a/one')
  assert.deepEqual(body.models, ['b/two', 'c/three'])
})

test('wire: the candidate list alone decides when the composer agrees with it', async () => {
  const state = mergeState(defaultState(), { routing: { models: ['a/one', 'b/two'] } })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'b/two' }) })
  assert.equal(body.model, 'b/two')
  assert.deepEqual(body.models, ['a/one'])
})

test('wire: the panel allow-list is the one provider control that travels', async () => {
  const state = mergeState(defaultState(), {
    routing: { models: ['a/one'], ignore: ['globally-off'] },
    perModel: {
      'a/one': {
        allowed: ['Google-Vertex/global', 'openai/ultrafast', 'openai'],
        ignore: ['deepinfra/fp4'],
        order: ['openai/ultrafast', 'google-vertex/global'],
      },
    },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'a/one' }) })
  assert.deepEqual(body.provider.only, ['google-vertex/global', 'openai/ultrafast', 'openai'], 'endpoint slugs keep their tier so a priority endpoint stays addressable')
  assert.deepEqual(body.provider.order, ['openai', 'google-vertex'], 'the stored display order also travels, as base slugs')
  assert.equal(body.provider.ignore, undefined, 'a deny list is never sent')
  assert.equal(body.provider.sort, undefined)
  assert.equal(body.provider.sort, undefined)
  assert.equal(body.provider.allow_fallbacks, undefined)
  assert.equal(orderSlugs(['a/x', 'a/y', 'b']).length, 2)
})

test('wire: no allow-list means no provider field, and an empty one is refused', async () => {
  const open = mergeState(defaultState(), { routing: { models: ['a/one'] } })
  const openBody = await buildRequestBody({ ctx: fakeCtx, state: open, options: request({ model: 'a/one' }) })
  assert.equal(openBody.provider, undefined, 'every provider allowed sends nothing')

  const none = mergeState(defaultState(), { routing: { models: ['a/one'] }, perModel: { 'a/one': { allowed: [] } } })
  await assert.rejects(
    () => buildRequestBody({ ctx: fakeCtx, state: none, options: request({ model: 'a/one' }) }),
    (error) => error.code === 'INVALID_CONFIG' && /every provider is switched off/.test(error.message),
  )
})

test('catalog: the endpoint host follows the region switch', () => {
  assert.equal(resolveBaseUrl({ baseUrl: '', region: 'none' }, PUBLIC_BASE_URL), PUBLIC_BASE_URL)
  assert.equal(resolveBaseUrl({ baseUrl: '', region: 'eu' }, PUBLIC_BASE_URL), 'https://eu.openrouter.ai/api/v1')
  assert.equal(resolveBaseUrl({ baseUrl: '', region: 'us' }, PUBLIC_BASE_URL), 'https://us.openrouter.ai/api/v1')
  assert.equal(resolveBaseUrl({ baseUrl: 'https://relay.example/v1', region: 'eu' }, PUBLIC_BASE_URL), 'https://relay.example/v1')
})

test('wire: forced JSON wins over every built field', async () => {
  const state = mergeState(defaultState(), { extraBodyText: '{"model":"openrouter/auto","provider":{"sort":"latency"},"stream":true}' })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request() })
  assert.equal(body.model, 'openrouter/auto')
  assert.deepEqual(body.provider, { sort: 'latency' })
})

test('wire: an invalid forced JSON fails the call with a stable code', async () => {
  const state = mergeState(defaultState(), { extraBodyText: '{"broken":' })
  await assert.rejects(
    () => buildRequestBody({ ctx: fakeCtx, state, options: request() }),
    (error) => error.code === 'INVALID_CONFIG' && error.failure.code === 'INVALID_CONFIG',
  )
})

test('wire: assistant tool calls and tool results round-trip into the wire shape', async () => {
  const options = request({
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'list files' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'thinking' },
          { type: 'text', text: 'running' },
          { type: 'tool-call', id: 'call_1', name: 'glob', arguments: '{"pattern":"*"}' },
        ],
      },
      { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: 'a.txt' }] },
    ],
    tools: [{ name: 'glob', description: 'list files', parameters: { type: 'object', properties: {} } }],
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state: defaultState(), options })
  const assistant = body.messages.find((message) => message.role === 'assistant')
  assert.equal(assistant.content, 'running')
  assert.deepEqual(assistant.tool_calls, [{ id: 'call_1', type: 'function', function: { name: 'glob', arguments: '{"pattern":"*"}' } }])
  const tool = body.messages.find((message) => message.role === 'tool')
  assert.equal(tool.tool_call_id, 'call_1')
  assert.equal(tool.content, 'a.txt')
  assert.equal(body.tools[0].function.name, 'glob')
  assert.equal(body.tool_choice, 'auto')
})

test('catalog: endpoints are classified, priced per million tokens and ranked', () => {
  const rows = scoreEndpoints([
    { provider_name: 'Anthropic', tag: 'anthropic/us-east', service_tier: null, uptime_last_30m: 99.9, latency_last_30m: { p50: 0.8 }, throughput_last_30m: { p50: 60 }, pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003', discount: 0 } },
    { provider_name: 'Google', tag: 'google-vertex/eu', service_tier: 'priority', uptime_last_30m: 100, latency_last_30m: { p50: 0.4 }, throughput_last_30m: { p50: 90 }, pricing: { prompt: '0.000001', completion: '0.000005', input_cache_read: '0.0000001', discount: 0.5 } },
    { provider_name: 'DeepInfra', tag: 'deepinfra/global', service_tier: 'flex', uptime_last_30m: 97, latency_last_30m: { p50: 1.6 }, throughput_last_30m: { p50: 25 }, pricing: { prompt: '0.0000005', discount: 0 } },
  ])
  assert.equal(rows[0].provider, 'Google')
  assert.equal(rows[0].tier, 'priority')
  assert.equal(rows[0].residency, 'eu')
  assert.ok(rows[0].score > rows[2].score)
  assert.equal(rows[0].latency, 0.4, 'a percentile object contributes its median')
  assert.equal(rows[0].promptPrice, 0.5, 'US$ per million tokens, with the endpoint discount applied')
  assert.equal(rows[0].completionPrice, 2.5)
  assert.ok(Math.abs(rows[0].cacheReadPrice - 0.05) < 1e-9, 'cache read price is net of the discount')
  assert.equal(rows[0].audioCachePrice, undefined, 'an endpoint without an audio cache price reports none')
  assert.equal(rows[0].available, null, 'a missing status is not claimed as available')
  assert.deepEqual(providerBucket({ tag: 'deepinfra/global', service_tier: 'flex' }).tier, 'flex')
  assert.deepEqual(providerBucket({ tag: 'azure/us-east-1' }).residency, 'us')
  assert.deepEqual(providerBucket({ tag: 'openai/ultrafast', service_tier: 'ultrafast' }).tier, 'ultrafast')
  // A tier label in the tag never invents a class the endpoint does not report.
  assert.equal(providerBucket({ tag: 'deepinfra/turbo', service_tier: null }).tier, 'standard')
  // Region and tier are orthogonal, and a global endpoint is neither EU nor US.
  const fast = providerBucket({ tag: 'baseten/us/fast', service_tier: 'priority' })
  assert.equal(fast.tier, 'priority')
  assert.equal(fast.residency, 'us')
  assert.equal(providerBucket({ tag: 'amazon-bedrock/eu-west-1' }).residency, 'eu')
  assert.equal(providerBucket({ tag: 'google-vertex/global', service_tier: 'flex' }).residency, '')
})

test('catalog: an endpoint that reports a policy exposes it, and the rest stay unknown', () => {
  const [known, camel, unknown] = scoreEndpoints([
    {
      provider_name: 'A',
      tag: 'a/global',
      status: 0,
      data_policy: { training: false, retainsPrompts: false, safetyRetention: false, canPublish: false, requiresUserIDs: true },
      is_provisional: false,
      is_byok_only: false,
      pricing: {},
    },
    {
      provider_name: 'B',
      tag: 'b/global',
      status: 0,
      provider_info: { dataPolicy: { training: true, retainsPrompts: true, safetyRetention: false } },
      is_provisional: true,
      pricing: {},
    },
    { provider_name: 'C', tag: 'c/global', pricing: {} },
  ])
  assert.equal(known.available, true)
  assert.equal(known.policy.retainsPrompts, false)
  assert.equal(known.policy.zeroRetention, true, 'keeping nothing is zero retention')
  assert.equal(known.policy.trains, false)
  assert.equal(known.policy.requiresUserIDs, true)
  assert.equal(known.policy.provisional, false)
  assert.equal(known.mode, 'public')
  assert.equal(camel.policy.trains, true, 'the provider block spells the same policy camelCase')
  assert.equal(camel.policy.retainsPrompts, true)
  assert.equal(camel.policy.zeroRetention, false)
  assert.equal(camel.policy.provisional, true)
  assert.equal(unknown.policy.retainsPrompts, null)
  assert.equal(unknown.policy.trains, null)
  assert.equal(unknown.available, null)
  assert.equal(providerBucket({ tag: 'openai/zdr' }).residency, '')
})

test('wire: an in-stream error frame fails the call instead of looking like an empty reply', async () => {
  const frames = [
    { choices: [{ delta: { content: 'par' }, finish_reason: null }] },
    { choices: [{ delta: { content: '' }, finish_reason: 'error', error: { code: 502, message: 'provider went away' } }] },
  ]
  const text = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n'
  const encoder = new TextEncoder()
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  }), { status: 200 })
  try {
    await assert.rejects(
      async () => {
        for await (const _chunk of streamCompletion({ body: {}, baseUrl: PUBLIC_BASE_URL, apiKey: 'k', appUrl: '', signal: undefined })) {
          // the error frame arrives mid-stream
        }
      },
      (error) => error.code === 'SERVER',
    )
  } finally {
    globalThis.fetch = original
  }
})

test('adapter: the native model list offers exactly the Configured entry', async () => {
  const adapter = createAdapter({
    ctx: fakeCtx,
    config: { apiKeyEnv: 'OPENROUTER_API_KEY', appUrl: '' },
    store: { read: async () => defaultState() },
    catalog: { models: async () => ({ source: 'seed', models: [] }) },
    credentials: { read: async () => '' },
  })
  const models = await adapter.listModels('openrouter')
  assert.equal(models.length, 1)
  assert.equal(models[0].id, 'configured')
  assert.equal(models[0].name, 'Configured')
  assert.equal(models[0].provider, 'openrouter')
})

test('wire: Configured takes its chain from the panel list', async () => {
  const state = mergeState(defaultState(), { routing: { models: ['a/one', 'b/two', 'c/three'] } })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'configured' }) })
  assert.equal(body.model, 'a/one')
  assert.deepEqual(body.models, ['b/two', 'c/three'])
})

test('wire: an empty panel refuses instead of sending the literal "configured"', async () => {
  await assert.rejects(
    () => buildRequestBody({ ctx: fakeCtx, state: defaultState(), options: request({ model: 'configured' }) }),
    (error) => error.code === 'INVALID_CONFIG' && /no model is configured/.test(error.message),
  )
})

test('adapter: Configured reports the first configured model capacity', async () => {
  const state = mergeState(defaultState(), { routing: { models: ['a/big'] } })
  const adapter = createAdapter({
    ctx: fakeCtx,
    config: { apiKeyEnv: 'OPENROUTER_API_KEY', appUrl: '' },
    store: { read: async () => state },
    catalog: {
      models: async () => ({
        source: 'seed',
        models: [{ id: 'a/big', name: 'A Big', description: '', contextWindow: 200000, maxCompletionTokens: 8000, inputModalities: ['text'], efforts: ['low', 'high'], defaultEffort: 'low' }],
      }),
    },
    credentials: { read: async () => 'key' },
  })
  const info = await adapter.resolveModel('openrouter', 'configured')
  assert.equal(info.name, 'Configured')
  assert.equal(info.context.contextWindow, 200000)
  assert.equal(info.defaultMaxTokens, 8000)
  assert.equal(info.inputModalities[0], 'text')
  assert.equal(info.reasoning.efforts.length, 1, 'the route offers only the Configured level')
  assert.equal(info.reasoning.efforts[0].id, 'configured')
})

test('adapter: the plain object carries every member the runtime calls', () => {
  const adapter = createAdapter({
    ctx: fakeCtx,
    config: { apiKeyEnv: 'OPENROUTER_API_KEY', appUrl: 'https://example.invalid' },
    store: { read: async () => defaultState() },
    catalog: {
      models: async () => ({
        source: 'seed',
        models: [{ id: 'a/b', name: 'A B', description: '', contextWindow: 1000, maxCompletionTokens: 100, inputModalities: ['text'], efforts: ['low', 'high'], defaultEffort: 'low' }],
      }),
    },
    credentials: { read: async () => '' },
  })
  for (const member of ['providerInfo', 'providerRetryPolicy', 'imageRequestPricing', 'imageRequestTarget', 'listModels', 'resolveModel', 'prepareCall', 'stream']) {
    assert.equal(typeof adapter[member], 'function', `missing ${member}`)
  }
  assert.deepEqual(adapter.providerInfo('openrouter'), { id: 'openrouter', name: 'OpenRouter Controlled' })
  const target = adapter.imageRequestTarget('openrouter', 'm', { width: 4096, height: 1024 }); assert.equal(target.width, 2048); assert.equal(target.height, 512); assert.equal(target.maxImageBytes, 4194304); assert.equal(target.imageTargetBytes, 4194304)
})

test('adapter: a model the catalog does not describe still resolves', async () => {
  const adapter = createAdapter({
    ctx: fakeCtx,
    config: { apiKeyEnv: 'OPENROUTER_API_KEY', appUrl: '' },
    store: { read: async () => defaultState() },
    catalog: { models: async () => ({ source: 'seed', models: [] }) },
    credentials: { read: async () => '' },
  })
  const info = await adapter.resolveModel('openrouter', 'vendor/unknown')
  assert.equal(info.name, 'vendor/unknown')
  assert.equal(info.provider, 'openrouter')
  assert.ok(info.context.contextWindow > 0)
})

test('adapter: no key against OpenRouter fails with MISSING_CREDENTIAL', async () => {
  const adapter = createAdapter({
    ctx: fakeCtx,
    config: { apiKeyEnv: 'OPENROUTER_API_KEY', appUrl: '' },
    store: { read: async () => defaultState() },
    catalog: { models: async () => ({ source: 'seed', models: [] }) },
    credentials: { read: async () => '' },
  })
  await assert.rejects(
    async () => {
      for await (const _chunk of adapter.stream(request())) {
        // the first pull fails
      }
    },
    (error) => error.failure.code === 'MISSING_CREDENTIAL',
  )
})

test('wire: SSE payload splitting tolerates comments, CRLF and a trailing frame', async () => {
  const encoder = new TextEncoder()
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(': ping\n\ndata: {"a":1}\r\n\r\n'))
      controller.enqueue(encoder.encode('data: {"b":'))
      controller.enqueue(encoder.encode('2}\n\ndata: [DONE]\n\n'))
      controller.close()
    },
  })
  const payloads = []
  for await (const payload of ssePayloads(body)) payloads.push(payload)
  assert.deepEqual(payloads, ['{"a":1}', '{"b":2}', '[DONE]'])
})

test('wire: a streamed reply becomes blocks, usage and a stop finish', async () => {
  const frames = [
    { choices: [{ delta: { reasoning: 'let me think' }, finish_reason: null }] },
    { choices: [{ delta: { content: 'Hel' }, finish_reason: null }] },
    { choices: [{ delta: { content: 'lo' }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 2, total_tokens: 14, prompt_tokens_details: { cached_tokens: 4 } } },
  ]
  const text = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n'
  const encoder = new TextEncoder()
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  try {
    const chunks = []
    for await (const chunk of streamCompletion({ body: { model: 'm', messages: [] }, baseUrl: PUBLIC_BASE_URL, apiKey: 'k', appUrl: '', signal: undefined })) {
      chunks.push(chunk)
    }
    const kinds = chunks.map((chunk) => chunk.type)
    assert.ok(kinds.includes('reasoning-delta'))
    assert.ok(kinds.includes('text-delta'))
    assert.equal(kinds[kinds.length - 1], 'finish')
    const finish = chunks[chunks.length - 1]
    assert.deepEqual(finish.reason, { kind: 'stop' })
    const textBlock = chunks.find((chunk) => chunk.type === 'block-end' && chunk.block.type === 'text')
    assert.equal(textBlock.block.text, 'Hello')
    const usage = chunks.find((chunk) => chunk.type === 'usage')
    assert.equal(usage.usage.inputTokens, 8, 'cached input is reported separately')
    assert.equal(usage.usage.cacheReadTokens, 4)
    assert.equal(usage.usage.outputTokens, 2)
  } finally {
    globalThis.fetch = original
  }
})

test('wire: a streamed tool call ends in a tool-calls finish', async () => {
  const frames = [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_9', function: { name: 'glob', arguments: '' } }] }, finish_reason: null }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"pattern":' } }] }, finish_reason: null }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"*.md"}' } }] }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]
  const text = frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n'
  const encoder = new TextEncoder()
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  }), { status: 200 })
  try {
    const chunks = []
    for await (const chunk of streamCompletion({ body: { model: 'm', messages: [] }, baseUrl: PUBLIC_BASE_URL, apiKey: 'k', appUrl: '', signal: undefined })) {
      chunks.push(chunk)
    }
    const finish = chunks[chunks.length - 1]
    assert.deepEqual(finish.reason, { kind: 'tool-calls' })
    const block = chunks.find((chunk) => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
    assert.equal(block.block.name, 'glob')
    assert.equal(block.block.arguments, '{"pattern":"*.md"}')
    assert.equal(block.block.id, 'call_9')
  } finally {
    globalThis.fetch = original
  }
})

test('wire: an empty reply is an EMPTY_RESPONSE failure', async () => {
  const text = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`
  const encoder = new TextEncoder()
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  }), { status: 200 })
  try {
    const chunks = []
    for await (const chunk of streamCompletion({ body: {}, baseUrl: PUBLIC_BASE_URL, apiKey: 'k', appUrl: '', signal: undefined })) {
      chunks.push(chunk)
    }
    const finish = chunks[chunks.length - 1]
    assert.equal(finish.reason.kind, 'error')
    assert.equal(finish.reason.failure.code, 'EMPTY_RESPONSE')
  } finally {
    globalThis.fetch = original
  }
})

test('wire: a 429 becomes a retryable RATE_LIMIT failure', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'slow down' } }), {
    status: 429,
    headers: { 'retry-after': '2', 'x-request-id': 'req_1' },
  })
  try {
    await assert.rejects(
      async () => {
        for await (const _chunk of streamCompletion({ body: {}, baseUrl: PUBLIC_BASE_URL, apiKey: 'k', appUrl: '', signal: undefined })) {
          // no chunks expected
        }
      },
      (error) => {
        assert.equal(error.code, 'RATE_LIMIT')
        assert.equal(error.failure.status, 429)
        assert.equal(error.failure.providerRetryAfterMs, 2000)
        assert.equal(error.failure.requestId, 'req_1')
        return true
      },
    )
  } finally {
    globalThis.fetch = original
  }
})

test('site: provider policies are paired from the model-page payload', () => {
  const payload = 'x{"provider_name":"OpenAI","adapter_name":"OpenAIAdapter"'
    + ',"data_policy":{"training":false,"trainingOpenRouter":false,"retainsPrompts":true,"canPublish":false,"safetyRetention":false,"requiresUserIDs":true}'
    + '{"provider_name":"Azure","data_policy":{"training":false,"retainsPrompts":false,"safetyRetention":true,"requiresUserIDs":false}'
    + '{"provider_name":"MiniMax","is_provisional":true'
  const parsed = parsePolicies(payload)
  assert.equal(parsed.byProvider.get('OpenAI').retainsPrompts, true)
  assert.equal(parsed.byProvider.get('OpenAI').trains, false)
  assert.equal(parsed.byProvider.get('Azure').safetyRetention, true)
  assert.equal(parsed.byProvider.get('Azure').requiresUserIDs, false)
  assert.equal(parsePolicies('').byProvider.size, 0)
})

test('site: an endpoint without a tag region falls back to the provider datacenter', () => {
  const providers = [{ slug: 'openai', datacenters: ['US'] }, { slug: 'mistral', headquarters: 'FR', datacenters: ['EU'] }]
  assert.equal(residencyFrom('', 'openai', providers), 'us')
  assert.equal(residencyFrom('', 'mistral/fp8', providers), 'eu')
  assert.equal(residencyFrom('', 'unknown/thing', providers), '')
  assert.equal(residencyFrom('eu', 'openai', providers), 'eu', 'the tag wins when it names a region')
})

test('client: the stylesheet is well-formed', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const start = source.indexOf('const CSS = [')
  const end = source.indexOf('].join("")', start)
  assert.ok(start > 0 && end > start, 'the CSS array is present')
  const lines = source.slice(start, end).split('\n').map((line) => line.trim()).filter(Boolean)
  const parts = []
  for (const line of lines) {
    if (line.startsWith('const CSS')) continue
    const match = /^"(.*)",?$/.exec(line)
    assert.ok(match !== null, `unexpected CSS line: ${line.slice(0, 60)}`)
    parts.push(match[1])
  }
  const css = parts.join('')
  let depth = 0
  let worst = 0
  for (const character of css) {
    if (character === '{') depth += 1
    if (character === '}') depth -= 1
    worst = Math.max(worst, depth)
  }
  // A missing `}` makes the browser swallow every later rule, which is exactly
  // how the composer row rendered unstyled once.
  assert.equal(depth, 0, 'every block is closed')
  assert.equal(worst, 1, 'no rule nests another block')
  assert.ok(css.includes('.dsh-or-row{'), 'the menu row keeps its own rule')
})

test('wire: max_tokens, verbosity and the configured reasoning level travel', async () => {
  const state = mergeState(defaultState(), {
    reasoning: 'high',
    routing: { models: ['a/one'] },
    sampling: {
      max_tokens: { enabled: true, value: 4096 },
      top_k: { enabled: true, value: 40 },
      min_p: { enabled: true, value: 0.05 },
      top_logprobs: { enabled: true, value: 5 },
      verbosity: { enabled: true, value: 'low' },
    },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'a/one', maxTokens: 32000 }) })
  assert.equal(body.max_tokens, 4096, 'the panel output cap wins over the harness default')
  assert.equal(body.max_completion_tokens, undefined, 'the same budget is not sent twice')
  assert.equal(body.top_k, 40)
  assert.equal(body.min_p, 0.05)
  assert.equal(body.top_logprobs, 5)
  assert.equal(body.verbosity, 'low')
  assert.deepEqual(body.reasoning, { effort: 'high' })
})

test('wire: reasoning off sends nothing, and the composer echo is ignored', async () => {
  const state = mergeState(defaultState(), { reasoning: 'off', routing: { models: ['a/one'] } })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'a/one', reasoningEffort: 'configured' }) })
  assert.equal(body.reasoning, undefined)
})

test('wire: the allow-list rejects malformed endpoint slugs but keeps tier variants', () => {
  assert.deepEqual(
    endpointSlugs(['google-vertex/global/priority', 'OpenAI', 'google-vertex/global/priority', '../etc', 'a/b/c/d/e', ''],
    ),
    ['google-vertex/global/priority', 'openai'],
  )
})

test('wire: the dragged provider order is sent as a real priority list', async () => {
  const state = mergeState(defaultState(), {
    routing: { models: ['a/one'] },
    perModel: { 'a/one': { allowed: ['b/two', 'a/one'], order: ['b/two', 'a/one', 'b/two'] } },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'a/one' }) })
  assert.deepEqual(body.provider, { only: ['b/two', 'a/one'], order: ['b', 'a'] }, 'order is base slugs in drag order')
})

test('wire: a reasoning delta repeated under several keys is emitted once', async () => {
  const original = globalThis.fetch
  const sse = [
    'data: {"choices":[{"index":0,"delta":{"reasoning":"The","reasoning_content":"The","reasoning_details":[{"type":"reasoning.text","text":"The"}]}}]}',
    'data: {"choices":[{"index":0,"delta":{"reasoning":" user","reasoning_details":[{"type":"reasoning.text","text":" user"}]}}]}',
    'data: {"choices":[{"index":0,"delta":{"content":"hi"}}]}',
    'data: [DONE]',
    '',
  ].join('\n\n')
  globalThis.fetch = () => Promise.resolve(new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } }))
  const chunks = []
  try {
    for await (const chunk of streamCompletion({ body: { model: 'x/y', messages: [] }, baseUrl: 'https://example.test', apiKey: 'k', signal: undefined })) chunks.push(chunk)
  } finally {
    globalThis.fetch = original
  }
  const reasoning = chunks.filter((chunk) => chunk.type === 'reasoning-delta').map((chunk) => chunk.text).join('')
  assert.equal(reasoning, 'The user', 'each delta carries its text once')
})

test('catalog: reasoning and verbosity options follow the model declaration', () => {
  const deepseek = toCatalogModel({
    id: 'deepseek/deepseek-v4.1-flash-1214',
    name: 'DeepSeek: DeepSeek V4.1 Flash 1214',
    supported_parameters: ['reasoning', 'reasoning_effort', 'temperature'],
    reasoning: { mandatory: false, default_enabled: true, supported_efforts: ['max', 'high', 'low', 'none'], default_effort: 'high' },
  })
  assert.deepEqual(reasoningChoices(deepseek), ['off', 'none', 'low', 'high', 'max'], 'no medium, no xhigh, no minimal for this DeepSeek model')
  assert.equal(supportsVerbosity(deepseek), false)
  assert.equal(fallbackEffort(deepseek), 'high')

  const gpt = toCatalogModel({
    id: 'openai/gpt-6.3-astra',
    supported_parameters: ['reasoning', 'verbosity'],
    reasoning: { supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low'], default_effort: 'medium' },
  })
  assert.deepEqual(reasoningChoices(gpt), ['off', 'low', 'medium', 'high', 'xhigh', 'max'])
  assert.equal(supportsVerbosity(gpt), true)

  const nemotron = toCatalogModel({ id: 'nvidia/nemotron-3.5-super-vl', supported_parameters: ['reasoning'], reasoning: { mandatory: false } })
  assert.deepEqual(reasoningChoices(nemotron), ['off'], 'a model that declares no levels offers only Not sent')
  assert.equal(fallbackEffort(nemotron), 'off')
})

test('wire: reasoning level and verbosity never exceed the model declaration', async () => {
  const deepseek = { efforts: ['max', 'high', 'low', 'none'], defaultEffort: 'high', supportedParameters: ['reasoning', 'reasoning_effort'] }
  const state = mergeState(defaultState(), {
    reasoning: 'xhigh',
    routing: { models: ['a/one'] },
    sampling: { verbosity: { enabled: true, value: 'high' } },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'a/one' }), modelInfoFor: async () => deepseek })
  assert.deepEqual(body.reasoning, { effort: 'high' }, 'an undeclared level falls back to the model default effort')
  assert.equal(body.verbosity, undefined, 'verbosity is dropped for a model that does not declare it')

  const gpt = { efforts: ['max', 'xhigh', 'high', 'medium', 'low'], defaultEffort: 'medium', supportedParameters: ['reasoning', 'verbosity'] }
  const state2 = mergeState(defaultState(), { reasoning: 'low', routing: { models: ['a/one'] }, sampling: { verbosity: { enabled: true, value: 'high' } } })
  const body2 = await buildRequestBody({ ctx: fakeCtx, state: state2, options: request({ model: 'a/one' }), modelInfoFor: async () => gpt })
  assert.deepEqual(body2.reasoning, { effort: 'low' })
  assert.equal(body2.verbosity, 'high')

  const state3 = mergeState(defaultState(), { reasoning: 'high', routing: { models: ['a/one'] } })
  const body3 = await buildRequestBody({ ctx: fakeCtx, state: state3, options: request({ model: 'a/one' }), modelInfoFor: async () => ({ efforts: [], supportedParameters: ['reasoning'] }) })
  assert.equal(body3.reasoning, undefined, 'a model without declared levels gets no reasoning field')
})

test('wire: sampling, reasoning and filters are read from the primary model entry', async () => {
  const state = mergeState(defaultState(), {
    reasoning: 'off',
    routing: { models: ['a/one', 'b/two'] },
    sampling: { max_tokens: { enabled: true, value: 999 } },
    perModel: {
      'a/one': { reasoning: 'high', sampling: { temperature: { enabled: true, value: 0.3 } } },
      'b/two': { reasoning: 'low', sampling: { max_tokens: { enabled: true, value: 1234 } }, filters: { region: 'eu' } },
    },
  })
  // configured route → primary is the first candidate
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'configured' }) })
  assert.equal(body.model, 'a/one')
  assert.deepEqual(body.models, ['b/two'])
  assert.equal(body.temperature, 0.3, 'the model own sampling wins')
  assert.equal(body.max_tokens, undefined, 'the legacy root sampling is not merged in')
  assert.deepEqual(body.reasoning, { effort: 'high' })
  // choosing the second model uses its own entry
  const other = await buildRequestBody({ ctx: fakeCtx, state, options: request({ model: 'b/two' }) })
  assert.equal(other.model, 'b/two')
  assert.equal(other.temperature, undefined)
  assert.equal(other.max_tokens, 1234)
  assert.deepEqual(other.reasoning, { effort: 'low' })
  // a model without its own entry inherits the legacy root values
  const legacy = mergeState(defaultState(), { reasoning: 'medium', routing: { models: ['c/three'] }, sampling: { max_tokens: { enabled: true, value: 999 } } })
  const inherited = await buildRequestBody({ ctx: fakeCtx, state: legacy, options: request({ model: 'c/three' }) })
  assert.equal(inherited.max_tokens, 999)
  assert.deepEqual(inherited.reasoning, { effort: 'medium' })
})

test('catalog: the regional host follows the primary model card filter', () => {
  const state = mergeState(defaultState(), {
    region: 'eu',
    routing: { models: ['a/one', 'b/two'] },
    perModel: { 'a/one': { filters: { region: 'us' } }, 'b/two': { filters: { region: 'none' } } },
  })
  assert.equal(resolveBaseUrl(state, PUBLIC_BASE_URL), 'https://us.openrouter.ai/api/v1')
  const swapped = mergeState(state, { routing: { models: ['b/two', 'a/one'] } })
  assert.equal(resolveBaseUrl(swapped, PUBLIC_BASE_URL), PUBLIC_BASE_URL, 'the second model asks for no regional host')
  const legacy = mergeState(defaultState(), { region: 'eu', routing: { models: ['c/three'] } })
  assert.equal(resolveBaseUrl(legacy, PUBLIC_BASE_URL), 'https://eu.openrouter.ai/api/v1', 'no per-model filters → legacy root region')
})