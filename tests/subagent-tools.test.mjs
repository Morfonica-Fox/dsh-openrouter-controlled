/**
 * Offline checks for the subagent tools: their registration shape, the
 * delegation-policy gates, and that each one delegates to the native
 * `subagents` service with the documented arguments.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createSubagentTools, registerSubagentTools, SUBAGENT_TOOL_NAMES } from '../lib/subagent-tools.js'

/** Build a fake scope around a recording `subagents` service. */
function harness(overrides = {}) {
  const calls = []
  const ids = { 'reviewer': 'id-reviewer', 'reviewer/checker': 'id-checker' }
  const root = { id: 'id-root', options: {}, session: { header: {} } }
  const children = [{ id: 'id-reviewer', status: 'running' }]
  const subagents = {
    maxDepthSetting: 2,
    resolveMaxDepth(configured) { calls.push(['resolveMaxDepth', configured]); return this.maxDepthSetting },
    getProvider(name) { return name === 'spawn' || name === 'fork' ? { name } : undefined },
    async startActivation(spec) { calls.push(['startActivation', spec]); return { name: spec.name ?? 'agent-1' } },
    async resolveName(caller, name) { calls.push(['resolveName', caller, name]); if (!(name in ids)) throw new Error(`agent name ${name} was not found`); return ids[name] },
    async sendMessage(sender, targetId, content, options) { calls.push(['sendMessage', sender, targetId, content, options]); return 'msg-1' },
    interrupt(targetId, authority) { calls.push(['interrupt', targetId, authority]) },
    rootOf(caller) { return root },
    async listDescendants(rootId) {
      return [
        { kind: 'child', id: 'id-reviewer', path: 'reviewer', label: 'code review', mode: 'continuable' },
        { kind: 'child', id: 'id-one', path: 'worker', mode: 'one-shot' },
        { kind: 'diagnostic', id: 'id-bad', reason: 'corrupt' },
      ]
    },
    capacityOf() { return { running: 1, limit: 3 } },
    ...overrides.subagents,
  }
  const agents = { get(id) { return children.find((c) => c.id === id) ?? (id === 'id-root' ? root : undefined) }, ...overrides.agents }
  const ctx = {
    subagents,
    agents,
    get(name) { if (name === 'sessionQuery') return overrides.sessionQuery },
    effect(fn) { const dispose = fn(); return dispose },
  }
  const tools = Object.fromEntries(createSubagentTools(ctx).map((tool) => [tool.name, tool]))
  return { ctx, tools, calls, root, subagents }
}

const exec = (agent, extra = {}) => ({ agent, signal: new AbortController().signal, ...extra })

function caller(overrides = {}) {
  return { id: 'id-root', options: {}, session: { header: {} }, ...overrides }
}

test('subagent tools: four plain, fully described definitions', () => {
  const { tools } = harness()
  assert.deepEqual(Object.keys(tools), [...SUBAGENT_TOOL_NAMES])
  for (const tool of Object.values(tools)) {
    assert.equal(typeof tool.description, 'string')
    assert.ok(tool.description.length > 20)
    assert.equal(tool.parameters.type, 'object')
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(tool.output.schema.type, 'object')
    assert.equal(typeof tool.execute, 'function')
  }
  assert.deepEqual(tools.subagent_spawn.parameters.required, ['prompt', 'description'])
  assert.deepEqual(tools.subagent_spawn.parameters.properties.mode.enum, ['spawn', 'fork'])
  assert.deepEqual(tools.subagent_inject.parameters.required, ['agent', 'message'])
  assert.deepEqual(tools.subagent_stop.parameters.required, ['agent'])
  assert.equal(tools.subagent_progress.parameters.required, undefined)
})

test('subagent tools: registration is effect-scoped and uses the tools service', () => {
  const { ctx } = harness()
  const registered = []
  ctx.tools = { register(tool) { registered.push(tool.name); return () => {} } }
  const effects = []
  const scope = { ...ctx, effect(fn, label) { effects.push(label); return fn() } }
  registerSubagentTools(scope)
  assert.deepEqual(registered, [...SUBAGENT_TOOL_NAMES])
  assert.equal(effects.length, 4)
  assert.ok(effects.every((label) => label.includes('dsh-openrouter: tool ')))
})

test('subagent_spawn: starts through the native service with parent, depth cap, signal and parent delivery', async () => {
  const { tools, calls, root } = harness()
  const result = await tools.subagent_spawn.execute(
    { prompt: 'Review the diff.', description: 'Code review', name: 'reviewer' }, exec(root))
  assert.deepEqual(result, { kind: 'activation', name: 'reviewer' })
  const start = calls.find(([name]) => name === 'startActivation')[1]
  assert.equal(start.provider, 'spawn')
  assert.equal(start.label, 'Code review')
  assert.equal(start.name, 'reviewer')
  assert.deepEqual(start.prompt, [{ type: 'text', text: 'Review the diff.' }])
  assert.equal(start.parent, root)
  assert.equal(start.maxDepth, 2)
  assert.equal(start.delivery, 'parent')
  assert.equal(typeof start.signal.aborted, 'boolean')
  assert.deepEqual(tools.subagent_spawn.output.render({}, result), [{ type: 'text', text: 'started subagent reviewer' }])
})

test('subagent_spawn: mode fork selects the fork provider and omitted mode is spawn', async () => {
  const { tools, calls, root } = harness()
  await tools.subagent_spawn.execute({ prompt: 'Continue.', description: 'Fork work', mode: 'fork' }, exec(root))
  let start = calls.filter(([name]) => name === 'startActivation').at(-1)[1]
  assert.equal(start.provider, 'fork')
  await tools.subagent_spawn.execute({ prompt: 'Fresh.', description: 'Spawn work' }, exec(root))
  start = calls.filter(([name]) => name === 'startActivation').at(-1)[1]
  assert.equal(start.provider, 'spawn')
  assert.equal('name' in start, false)
})

test('subagent_spawn: globally disabled delegation (maxDepth 0) is refused before any start', async () => {
  const { tools, calls, root, subagents } = harness()
  subagents.maxDepthSetting = 0
  await assert.rejects(
    tools.subagent_spawn.execute({ prompt: 'x', description: 'y' }, exec(root)),
    /disabled by the host setting "subagent\.maxDepth" \(0\)/,
  )
  assert.equal(calls.some(([name]) => name === 'startActivation'), false)
})

test('subagent_spawn: a caller already at the depth limit is refused', async () => {
  const { tools, calls, root, subagents } = harness()
  subagents.maxDepthSetting = 1
  const deep = caller({ options: { subagentDepth: 1 } })
  await assert.rejects(tools.subagent_spawn.execute({ prompt: 'x', description: 'y' }, exec(deep)), /delegation depth limit reached \(current depth 1, maximum 1\)/)
  assert.equal(calls.some(([name]) => name === 'startActivation'), false)
  // The persisted header depth wins over stale runtime options.
  subagents.maxDepthSetting = 2
  const fromHeader = caller({ session: { header: { delegationDepth: 2 } } })
  await assert.rejects(tools.subagent_spawn.execute({ prompt: 'x', description: 'y' }, exec(fromHeader)), /delegation depth limit reached/)
})

test('subagent_spawn: a missing provider is reported; native capacity errors propagate unchanged', async () => {
  const { tools, root, subagents } = harness()
  subagents.getProvider = () => undefined
  await assert.rejects(tools.subagent_spawn.execute({ prompt: 'x', description: 'y' }, exec(root)), /"spawn" subagent provider is not available/)
  const full = harness({ subagents: { startActivation() { throw new Error('subagent limit reached: 8/8') } } })
  await assert.rejects(full.tools.subagent_spawn.execute({ prompt: 'x', description: 'y' }, exec(full.root)), /subagent limit reached: 8\/8/)
})

test('subagent_spawn: invalid or missing arguments are rejected', async () => {
  const { tools, root, calls } = harness()
  await assert.rejects(tools.subagent_spawn.execute({ prompt: 'x' }, exec(root)), /missing required argument "description"/)
  await assert.rejects(tools.subagent_spawn.execute({ prompt: '', description: 'y' }, exec(root)), /must not be empty/)
  await assert.rejects(tools.subagent_spawn.execute({ prompt: 'x', description: 'y', mode: 'weird' }, exec(root)), /must be one of spawn, fork/)
  await assert.rejects(tools.subagent_spawn.execute({ prompt: 'x', description: 'y' }, exec(undefined)), /requires a calling agent/)
  assert.equal(calls.some(([name]) => name === 'startActivation'), false)
})

test('subagent_inject: resolves the name and delivers the prompt text to that exact target', async () => {
  const { tools, calls, root } = harness()
  const result = await tools.subagent_inject.execute({ agent: 'reviewer/checker', message: 'Stop the mock data and use the live call.' }, exec(root))
  assert.deepEqual(result, { messageId: 'msg-1' })
  const resolved = calls.find(([name]) => name === 'resolveName')
  assert.equal(resolved[1], root)
  assert.equal(resolved[2], 'reviewer/checker')
  const sent = calls.find(([name]) => name === 'sendMessage')
  assert.equal(sent[1], root)
  assert.equal(sent[2], 'id-checker')
  assert.deepEqual(sent[3], [{ type: 'text', text: 'Stop the mock data and use the live call.' }])
  assert.equal(typeof sent[4].signal.aborted, 'boolean')
  await assert.rejects(tools.subagent_inject.execute({ agent: 'nobody', message: 'hi' }, exec(root)), /was not found/)
  await assert.rejects(tools.subagent_inject.execute({ agent: 'reviewer' }, exec(root)), /missing required argument "message"/)
})

test('subagent_stop: interrupts with the exact live ancestor authority and returns accepted', async () => {
  const { tools, calls, root } = harness()
  const result = await tools.subagent_stop.execute({ agent: 'reviewer' }, exec(root))
  assert.deepEqual(result, { accepted: true })
  const call = calls.find(([name]) => name === 'interrupt')
  assert.equal(call[1], 'id-reviewer')
  assert.equal(call[2].kind, 'ancestor')
  assert.equal(call[2].agent, root)
  await assert.rejects(tools.subagent_stop.execute({ agent: 'ghost' }, exec(root)), /was not found/)
  await assert.rejects(tools.subagent_stop.execute({}, exec(root)), /missing required argument "agent"/)
})

test('subagent_progress: lists the tree with native statuses, description and capacity', async () => {
  const { tools, root } = harness()
  const value = await tools.subagent_progress.execute({}, exec(root))
  assert.equal(value.running, 1)
  assert.equal(value.limit, 3)
  assert.deepEqual(value.agents, [
    { name: 'lead', status: 'inactive', description: 'root agent' },
    { name: 'reviewer', status: 'running', description: 'code review' },
    { name: 'id-bad', status: 'corrupt' },
  ])
  const text = tools.subagent_progress.output.render({}, value)[0].text
  assert.match(text, /Subagent capacity: running=1, limit=3/)
  assert.match(text, /reviewer \[running\] — code review/)
  assert.equal(value.focus, undefined)
})

test('subagent_progress: focus includes latest assistant output and timing from the observed session', async () => {
  const now = Date.now()
  const observation = {
    inheritedEventCount: 1,
    events: [
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'inherited, must be ignored' }] } } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'old output' }] } } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Found 3 issues so far' }, { type: 'tool-call' }] } } },
    ],
    projections: { values: { subagentTiming: { settledMs: 65000, active: { since: now - 42000, through: now }, lastTurnCompleted: true } } },
  }
  const sessionQuery = { async observeSession(id) { assert.equal(id, 'id-reviewer'); return observation } }
  const { tools, root } = harness({ sessionQuery })
  const value = await tools.subagent_progress.execute({ agent: 'reviewer' }, exec(root))
  assert.equal(value.focus.name, 'reviewer')
  assert.equal(value.focus.status, 'running')
  assert.equal(value.focus.description, 'code review')
  assert.equal(value.focus.latestOutput, 'Found 3 issues so far')
  assert.match(value.focus.timing, /turn has been running for \d+s/)
  assert.match(value.focus.timing, /earlier turns took 1m 05s/)
  const text = tools.subagent_progress.output.render({ agent: 'reviewer' }, value)[0].text
  assert.match(text, /--- reviewer \[running\] — code review/)
  assert.match(text, /latest assistant output:\nFound 3 issues so far/)
  await assert.rejects(tools.subagent_progress.execute({ agent: 'nobody' }, exec(root)), /was not found/)
})

test('subagent_progress: missing sessionQuery leaves the status report intact', async () => {
  const { tools, root } = harness()
  const value = await tools.subagent_progress.execute({ agent: 'reviewer' }, exec(root))
  assert.equal(value.focus.name, 'reviewer')
  assert.equal(value.focus.latestOutput, undefined)
  assert.equal(value.focus.timing, undefined)
  const text = tools.subagent_progress.output.render({}, value)[0].text
  assert.match(text, /latest assistant output: \(none captured yet\)/)
})
