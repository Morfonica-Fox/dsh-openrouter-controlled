/**
 * Offline checks for provider priority ordering:
 *  - wire: provider.order follows the panel's arrangement of ticked providers
 *    only, in base-slug form, and never lists unticked providers;
 *  - client: ticked rows always come first, drag order decides the order inside
 *    a group, and the GUI copy describes that truthfully.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

import { buildRequestBody, providerOrder } from '../lib/wire.js'
import { defaultState, mergeState } from '../lib/state.js'

const fakeCtx = { get: () => undefined }

function request(overrides = {}) {
  return {
    provider: 'openrouter',
    model: 'a/one',
    system: 'You are terse.',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    ...overrides,
  }
}

test('providerOrder: with an allow-list only allowed providers travel, in arranged order', () => {
  // c/three is not allowed and must not leak into provider.order even when it
  // comes first in the stored arrangement.
  assert.deepEqual(providerOrder(['c/three', 'a/one', 'c/flash', 'b/two'], ['b/two', 'a/one']), ['a', 'b'])
  assert.deepEqual(providerOrder(['c/three', 'b/two'], ['b/two']), ['b'])
})

test('providerOrder: allowed providers missing from the arrangement follow in allow-list order', () => {
  assert.deepEqual(providerOrder(['b/two'], ['a/one', 'b/two']), ['b', 'a'])
  assert.deepEqual(providerOrder([], ['b/two', 'a/one']), ['b', 'a'])
  assert.deepEqual(providerOrder([], ['google-vertex/global/priority', 'openai']), ['google-vertex', 'openai'])
})

test('providerOrder: with no allow-list the arranged slugs travel; with neither nothing is returned', () => {
  assert.deepEqual(providerOrder(['c/three', 'b/two', 'a/one'], null), ['c', 'b', 'a'])
  // base slugs are de-duplicated, first occurrence wins
  assert.deepEqual(providerOrder(['b/two', 'b/alt', 'a/one'], null), ['b', 'a'])
  assert.deepEqual(providerOrder([], null), [])
  assert.deepEqual(providerOrder(undefined, undefined), [])
})

test('wire: dragging a ticked provider row changes provider.order in the real request body', async () => {
  const arranged = mergeState(defaultState(), {
    routing: { models: ['a/one'] },
    perModel: {
      'a/one': {
        allowed: ['a/one', 'b/two', 'c/three'],
        // What the panel stores after dragging a ticked b/two above a/one; c/three
        // is unticked and stays in the list after the ticked group.
        order: ['b/two', 'a/one', 'c/three'],
      },
    },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state: arranged, options: request() })
  assert.deepEqual(body.provider.only, ['a/one', 'b/two', 'c/three'])
  assert.deepEqual(body.provider.order, ['b', 'a', 'c'], 'ticked providers in dragged order, base slugs')

  // Moving a/one above b/two swaps only those two positions.
  const swapped = mergeState(defaultState(), {
    routing: { models: ['a/one'] },
    perModel: { 'a/one': { allowed: ['a/one', 'b/two', 'c/three'], order: ['a/one', 'b/two', 'c/three'] } },
  })
  const second = await buildRequestBody({ ctx: fakeCtx, state: swapped, options: request() })
  assert.deepEqual(second.provider.order, ['a', 'b', 'c'])
})

test('wire: unticked providers never enter provider.order, even when they lead the stored order', async () => {
  const state = mergeState(defaultState(), {
    routing: { models: ['a/one'] },
    perModel: {
      'a/one': {
        allowed: ['b/two', 'a/one'],
        order: ['c/three', 'a/one', 'c/flash', 'b/two'],
      },
    },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request() })
  assert.deepEqual(body.provider.only, ['b/two', 'a/one'])
  assert.deepEqual(body.provider.order, ['a', 'b'], 'c is unticked: excluded; first occurrence of each ticked base slug wins')
})

test('wire: a restricted allow-list without any drag still orders by the allow-list row order', async () => {
  const state = mergeState(defaultState(), {
    routing: { models: ['a/one'] },
    perModel: { 'a/one': { allowed: ['b/two', 'a/one'] } },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request() })
  assert.deepEqual(body.provider.only, ['b/two', 'a/one'])
  assert.deepEqual(body.provider.order, ['b', 'a'])
})

test('wire: every provider ticked sends the dragged order alone, and an untouched config sends no provider', async () => {
  const dragged = mergeState(defaultState(), {
    routing: { models: ['a/one'] },
    perModel: { 'a/one': { order: ['c/three', 'b/two', 'a/one'] } },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state: dragged, options: request() })
  assert.equal(body.provider.only, undefined, 'all ticked: no allow-list field')
  assert.deepEqual(body.provider.order, ['c', 'b', 'a'])

  const untouched = mergeState(defaultState(), { routing: { models: ['a/one'] } })
  const open = await buildRequestBody({ ctx: fakeCtx, state: untouched, options: request() })
  assert.equal(open.provider, undefined)
})

test('wire: endpoint-level allow-list narrows order by base provider slug', async () => {
  const state = mergeState(defaultState(), {
    routing: { models: ['a/one'] },
    perModel: {
      'a/one': {
        allowed: ['google-vertex/global/priority', 'openai/ultrafast', 'openai'],
        order: ['google-vertex/global', 'openai/ultrafast', 'x/unlisted'],
      },
    },
  })
  const body = await buildRequestBody({ ctx: fakeCtx, state, options: request() })
  assert.deepEqual(body.provider.only, ['google-vertex/global/priority', 'openai/ultrafast', 'openai'])
  assert.deepEqual(body.provider.order, ['google-vertex', 'openai'])
})

/** Pull one standalone function declaration out of the client factory source. */
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start > 0, `function ${name} exists in client.js`)
  let depth = 0
  let begun = false
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '{') {
      depth += 1
      begun = true
    } else if (ch === '}') {
      depth -= 1
      if (begun && depth === 0) return source.slice(start, i + 1)
    }
  }
  throw new Error(`unterminated function ${name}`)
}

const clientSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const clientHelpers = new Function(
  `${extractFunction(clientSource, 'reorder')}\n${extractFunction(clientSource, 'selectedFirst')}\nreturn { reorder, selectedFirst };`,
)()

test('client: ticked providers always come first, preserving the arranged order inside each group', () => {
  const { selectedFirst } = clientHelpers
  const allowed = new Set(['a', 'b'])
  // Arrangement mixes ticked and unticked rows; display must put ticked first.
  assert.deepEqual(selectedFirst(['c', 'a', 'd', 'b'], (tag) => allowed.has(tag)), ['a', 'b', 'c', 'd'])
  // Unticking a provider that was first moves it below all ticked ones.
  assert.deepEqual(selectedFirst(['a', 'b', 'c', 'd'], (tag) => tag === 'b'), ['b', 'a', 'c', 'd'])
  // Ticking an unticked provider puts it into the ticked group at its arranged position.
  assert.deepEqual(selectedFirst(['a', 'b', 'c', 'd'], (tag) => tag === 'b' || tag === 'd'), ['b', 'd', 'a', 'c'])
  // Identity, empty and all-selected keep their order.
  assert.deepEqual(selectedFirst(['x', 'y'], () => false), ['x', 'y'])
  assert.deepEqual(selectedFirst([], () => true), [])
  assert.deepEqual(selectedFirst(['x', 'y'], () => true), ['x', 'y'])
})

test('client: the drag handler rearranges the shown order and re-partitions ticked rows first', () => {
  const { reorder, selectedFirst } = clientHelpers
  const allowed = new Set(['a', 'b'])
  const shown = selectedFirst(['a', 'b', 'c', 'd'], (tag) => allowed.has(tag))
  // Drag ticked b before ticked a → both stay on top, b first.
  const moved = selectedFirst(reorder(shown, shown.indexOf('b'), 'a'), (tag) => allowed.has(tag))
  assert.deepEqual(moved, ['b', 'a', 'c', 'd'])
  // Drag ticked a onto unticked c → a stops at the bottom of the ticked group, still above unticked rows.
  const dropped = selectedFirst(reorder(shown, shown.indexOf('a'), 'c'), (tag) => allowed.has(tag))
  assert.deepEqual(dropped, ['b', 'a', 'c', 'd'])
  // Drag unticked d onto ticked a → d becomes the first unticked row, never above a ticked one.
  const upward = selectedFirst(reorder(shown, shown.indexOf('d'), 'a'), (tag) => allowed.has(tag))
  assert.deepEqual(upward, ['a', 'b', 'd', 'c'])
})

test('client: the provider table groups by the allowed set and the drag handler persists the grouped order', () => {
  assert.match(clientSource, /return selectedFirst\(head\.concat\(rest\), \(row\) => allowedSet\.has\(row\.tag\)\)/, 'ordered rows use the selected-first partition')
  assert.match(clientSource, /\[rows, orderKey, allowedSet\]/, 'the ordered memo depends on the allowed set too')
  assert.match(clientSource, /const shown = selectedFirst\(base, \(tag\) => allowedSet\.has\(tag\)\)/, 'drag builds from the shown grouped arrangement')
  assert.match(clientSource, /const next = selectedFirst\(reorder\(shown, at, targetTag\), \(tag\) => allowedSet\.has\(tag\)\)/, 'drop result is re-partitioned before it is stored')
})

test('client: the allow-list hint mentions provider.order from ticked rows and no longer claims drag is display-only', () => {
  const allowLines = clientSource.split('\n').filter((line) => /^\s*allowHint: /.test(line))
  assert.equal(allowLines.length, 2, 'one allowHint per locale')
  for (const line of allowLines) {
    assert.match(line, /provider\.order/)
    assert.match(line, /provider\.only/)
    assert.doesNotMatch(line, /拖动只改变这里的显示顺序/)
    assert.doesNotMatch(line, /Dragging only changes the order shown here/)
  }
  const zh = allowLines.find((line) => line.includes('勾选='))
  const en = allowLines.find((line) => line.includes('Tick a provider'))
  assert.ok(zh !== undefined && en !== undefined)
  assert.match(zh, /选中供应商的排列顺序会作为 provider\.order 发送/)
  assert.match(zh, /总排在未选中的之上/)
  assert.match(en, /ticked providers always sit above unticked ones/)
  assert.match(en, /order of the ticked providers is sent as provider\.order/)
})
