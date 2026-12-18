/**
 * Subagent tools exposed by dsh-openrouter-controlled.
 *
 * Four model-facing tools let the calling agent drive its own subagent tree:
 *
 *   subagent_spawn     start a child (fresh `spawn` or context-inheriting `fork`)
 *   subagent_inject    deliver a prompt to a child (steer while running, wake while idle)
 *   subagent_stop      ask a descendant to stop its current work right away
 *   subagent_progress  read the tree state / a child's latest output and timing
 *
 * Nothing here re-implements delegation policy. Every operation goes through
 * the host's `subagents` service, so the native settings still decide:
 *   - the global `subagent.maxDepth` setting (0 disables delegation; a caller
 *     that already reached the limit is refused before anything starts),
 *   - `maxActiveSubagents` (enforced by `startActivation`, which rejects the
 *     start when the tree's shared pool is full),
 *   - ancestry and ownership checks (`resolveName`, `sendMessage`, `interrupt`).
 *
 * The tools are plain DSH tool definitions; this package deliberately has no
 * runtime dependencies, so `defineTool` is not imported. The shapes below are
 * the raw JSON-Schema form a compiled definition would have.
 */

/** Names of the tools this module registers. */
export const SUBAGENT_TOOL_NAMES = Object.freeze([
  'subagent_spawn',
  'subagent_inject',
  'subagent_stop',
  'subagent_progress',
])

/** How much of a child's latest assistant message the progress tool returns. */
const LATEST_OUTPUT_LIMIT = 1500

/** Validate a small, fixed argument shape (required strings / optional enum). */
function checkArgs(toolName, args, rules) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error(`${toolName}: arguments must be an object`)
  }
  const clean = {}
  for (const [key, rule] of Object.entries(rules)) {
    const value = args[key]
    if (value === undefined || value === null) {
      if (rule.required) throw new Error(`${toolName}: missing required argument "${key}"`)
      continue
    }
    if (rule.type === 'string' && typeof value !== 'string') {
      throw new Error(`${toolName}: argument "${key}" must be a string`)
    }
    if (rule.type === 'string' && rule.required && value.trim() === '') {
      throw new Error(`${toolName}: argument "${key}" must not be empty`)
    }
    if (rule.enum !== undefined && !rule.enum.includes(value)) {
      throw new Error(`${toolName}: argument "${key}" must be one of ${rule.enum.join(', ')}`)
    }
    clean[key] = value
  }
  return clean
}

/** Read an agent's delegation depth the same way the subagent runtime does. */
function delegationDepthOf(agent) {
  const runtime = agent?.options?.subagentDepth
  const header = agent?.session?.header?.delegationDepth
  const headerDepth = Number.isSafeInteger(header) && header > 0 ? header : 0
  const runtimeDepth = Number.isSafeInteger(runtime) && runtime > 0 ? runtime : 0
  return Math.max(headerDepth, runtimeDepth)
}

/** Resolve the live calling agent or explain why the tool cannot run. */
function callerOf(toolName, exec) {
  const agent = exec?.agent
  if (!agent) throw new Error(`${toolName} requires a calling agent`)
  return agent
}

/** Resolve an agent reference the same way the built-in subagent tools do. */
async function targetOf(ctx, toolName, caller, name, signal) {
  try {
    return await ctx.subagents.resolveName(caller, name, signal)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`${toolName}: ${message}`)
  }
}

/** Human-friendly elapsed time, e.g. "1m 05s". */
function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return undefined
  const total = Math.round(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes === 0) return `${seconds}s`
  const hours = Math.floor(minutes / 60)
  if (hours === 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`
}

/** Fold one observation into the bounded progress fields. */
function progressFromObservation(observation, now) {
  const result = {}
  if (!observation || typeof observation !== 'object') return result
  const timing = observation.projections?.values?.subagentTiming
  if (timing && typeof timing === 'object') {
    const parts = []
    if (timing.active && Number.isFinite(timing.active.since)) {
      parts.push(`turn has been running for ${formatDuration(Math.max(0, now - timing.active.since)) ?? '?'}`)
    } else if (timing.lastTurnCompleted === true) {
      parts.push('last turn completed')
    } else if (timing.lastTurnCompleted === false) {
      parts.push('last turn ended without completing')
    }
    if (Number.isFinite(timing.settledMs) && timing.settledMs > 0) {
      parts.push(`earlier turns took ${formatDuration(timing.settledMs)}`)
    }
    if (Number.isFinite(timing.lastTurnEndedAt) && timing.active === undefined) {
      parts.push(`last turn ended ${formatDuration(Math.max(0, now - timing.lastTurnEndedAt))} ago`)
    }
    if (parts.length > 0) result.timing = parts.join('; ')
  }

  const events = Array.isArray(observation.events) ? observation.events : []
  const start = Number.isInteger(observation.inheritedEventCount) ? observation.inheritedEventCount : 0
  for (let i = events.length - 1; i >= start; i -= 1) {
    const event = events[i]
    if (event?.type !== 'assistant/message') continue
    const content = event?.data?.message?.content
    if (!Array.isArray(content) || content.length === 0) continue
    const text = content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
      .trim()
    if (text === '') continue
    result.latestOutput = text.length > LATEST_OUTPUT_LIMIT
      ? `${text.slice(0, LATEST_OUTPUT_LIMIT)}… (truncated)`
      : text
    break
  }
  return result
}

/**
 * Build the four tool definitions.
 * @param {any} ctx - a Cordis scope that has `tools`, `subagents` and `agents` injected.
 * @returns {object[]} plain DSH tool definitions, in registration order.
 */
export function createSubagentTools(ctx) {
  const subagents = ctx.subagents
  const agents = ctx.agents

  const statusOf = (id) => (agents.get(id)?.status === 'running' ? 'running' : 'inactive')

  const spawn = {
    name: 'subagent_spawn',
    description:
      'Start an independently managed subagent from the main agent and immediately return its name; it works in the background and you are notified when it finishes. '
      + 'Use subagent_progress to read its progress, subagent_inject to send it another prompt and subagent_stop to stop its current work. '
      + 'Delegation is still governed by the host subagent settings: it is refused when subagent delegation is disabled globally, when your own delegation depth has reached the maximum, or when the native subagent concurrency limit is already full.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'The task for the new subagent. It starts with this as its first message and works independently.',
        },
        description: {
          type: 'string',
          description: 'A short (3-5 word) description of the delegated task, for display. Use the language of the user\'s current request.',
        },
        name: {
          type: 'string',
          description: 'Optional short name, unique among the subagents you create: lower-case letters, digits, and hyphens, starting with a letter, at most 32 characters; `lead` is reserved. Omitted names default to agent-1, agent-2, and so on.',
        },
        mode: {
          type: 'string',
          enum: ['spawn', 'fork'],
          description: '`spawn` (default) starts a fresh child with zero parent context; `fork` starts a child that inherits your completed conversation turns.',
        },
      },
      required: ['prompt', 'description'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          kind: { type: 'string' },
          name: { type: 'string' },
        },
        required: ['kind', 'name'],
      },
      render(_args, value) {
        return [{ type: 'text', text: `started subagent ${value.name}` }]
      },
    },
    async execute(rawArgs, exec) {
      const args = checkArgs('subagent_spawn', rawArgs, {
        prompt: { type: 'string', required: true },
        description: { type: 'string', required: true },
        name: { type: 'string' },
        mode: { type: 'string', enum: ['spawn', 'fork'] },
      })
      const parent = callerOf('subagent_spawn', exec)

      // The global host setting (Plugins → Subagent → 运行限制 → 最大递归深度).
      // 0 means "禁用子智能体"; otherwise a caller may delegate only while its
      // own depth is below the limit. The native provider checks this again.
      const maxDepth = subagents.resolveMaxDepth(undefined)
      if (maxDepth !== undefined) {
        if (maxDepth === 0) {
          throw new Error('subagent_spawn: subagents are disabled by the host setting "subagent.maxDepth" (0)')
        }
        const depth = delegationDepthOf(parent)
        if (depth >= maxDepth) {
          throw new Error(`subagent_spawn: delegation depth limit reached (current depth ${depth}, maximum ${maxDepth}); do the work directly`)
        }
      }

      const provider = args.mode === 'fork' ? 'fork' : 'spawn'
      if (typeof subagents.getProvider !== 'function' || subagents.getProvider(provider) === undefined) {
        throw new Error(`subagent_spawn: the "${provider}" subagent provider is not available`)
      }

      const request = {
        provider,
        label: args.description,
        prompt: [{ type: 'text', text: args.prompt }],
        parent,
        signal: exec.signal,
        delivery: 'parent',
      }
      if (args.name !== undefined) request.name = args.name
      if (maxDepth !== undefined) request.maxDepth = maxDepth

      // Capacity (maxActiveSubagents) is enforced inside startActivation; when
      // the shared pool is full this rejects without starting anything.
      const started = await subagents.startActivation(request)
      return { kind: 'activation', name: started.name }
    },
  }

  const inject = {
    name: 'subagent_inject',
    description:
      'Injects a prompt into a subagent you started (a direct child or a deeper descendant, by name from subagent_progress). '
      + 'A working subagent receives it at its next step; an inactive one starts a new turn with it. '
      + 'Returns once the subagent\'s inbox accepts the message (messageId); it does not wait for or return a reply.',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'The name of the subagent as shown by subagent_progress: `reviewer` for a direct child, or a slash-separated path such as `reviewer/checker` for a deeper descendant.',
        },
        message: {
          type: 'string',
          description: 'The prompt or message to deliver to the subagent.',
        },
      },
      required: ['agent', 'message'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          messageId: { type: 'string' },
        },
        required: ['messageId'],
      },
      render(args) {
        return [{ type: 'text', text: `message delivered to agent ${args.agent}` }]
      },
    },
    async execute(rawArgs, exec) {
      const args = checkArgs('subagent_inject', rawArgs, {
        agent: { type: 'string', required: true },
        message: { type: 'string', required: true },
      })
      const sender = callerOf('subagent_inject', exec)
      const targetId = await targetOf(ctx, 'subagent_inject', sender, args.agent, exec.signal)
      const messageId = await subagents.sendMessage(
        sender,
        targetId,
        [{ type: 'text', text: args.message }],
        { signal: exec.signal },
      )
      return { messageId }
    },
  }

  const stop = {
    name: 'subagent_stop',
    description:
      'Stops a subagent immediately: asks the named descendant to stop its current work now. '
      + 'Returns as soon as the stop request is accepted, without waiting for the subagent to become quiet. '
      + 'A local subagent (spawn/fork) keeps its conversation and can be woken again with subagent_inject; subagents it started keep running. External subagents stop permanently.',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'The name of the subagent to stop, as shown by subagent_progress: your direct child (`reviewer`) or a deeper descendant (`reviewer/checker`).',
        },
      },
      required: ['agent'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          accepted: { type: 'boolean' },
        },
        required: ['accepted'],
      },
      render(args) {
        return [{ type: 'text', text: `stop requested for agent ${args.agent}` }]
      },
    },
    async execute(rawArgs, exec) {
      const args = checkArgs('subagent_stop', rawArgs, {
        agent: { type: 'string', required: true },
      })
      const caller = callerOf('subagent_stop', exec)
      const targetId = await targetOf(ctx, 'subagent_stop', caller, args.agent, exec.signal)
      // Authority is the exact live calling agent; the service verifies that
      // the target really is its descendant before issuing the cancel signal.
      subagents.interrupt(targetId, { kind: 'ancestor', agent: caller })
      return { accepted: true }
    },
  }

  const progress = {
    name: 'subagent_progress',
    description:
      'Reads how your subagents are doing. Without `agent` it lists your whole subagent tree — each member\'s name, activity status (`running` = a turn is executing; `inactive` = no turn is executing, which does not by itself mean success or failure) and description — together with the shared capacity (running/limit) of the native subagent pool; do not start more agents when capacity is limited. '
      + 'With `agent` it also returns that subagent\'s latest assistant output (possibly truncated) and timing when available. '
      + 'While you remain active the runtime notifies you when a direct child finishes, so there is no need to poll.',
    parameters: {
      type: 'object',
      properties: {
        agent: {
          type: 'string',
          description: 'Optional subagent name to inspect in detail (e.g. `reviewer` or `reviewer/checker`). Omit to list the whole tree.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          running: { type: 'integer' },
          limit: { type: 'integer' },
          agents: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                status: { type: 'string' },
                description: { type: 'string' },
              },
              required: ['name', 'status'],
            },
          },
          focus: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              status: { type: 'string' },
              description: { type: 'string' },
              latestOutput: { type: 'string' },
              timing: { type: 'string' },
            },
            required: ['name', 'status'],
          },
        },
        required: ['running', 'limit', 'agents'],
      },
      render(_args, value) {
        const lines = [`Subagent capacity: running=${value.running}, limit=${value.limit}`]
        for (const row of value.agents) {
          lines.push(`${row.name} [${row.status}]${row.description === undefined ? '' : ` — ${row.description}`}`)
        }
        if (value.focus !== undefined) {
          lines.push(`--- ${value.focus.name} [${value.focus.status}]${value.focus.description === undefined ? '' : ` — ${value.focus.description}`}`)
          if (value.focus.timing !== undefined) lines.push(`timing: ${value.focus.timing}`)
          if (value.focus.latestOutput !== undefined) {
            lines.push('latest assistant output:', value.focus.latestOutput)
          } else {
            lines.push('latest assistant output: (none captured yet)')
          }
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute(rawArgs, exec) {
      const args = checkArgs('subagent_progress', rawArgs, { agent: { type: 'string' } })
      const caller = callerOf('subagent_progress', exec)
      const root = subagents.rootOf(caller)
      const entries = await subagents.listDescendants(root.id, exec.signal)
      const capacity = subagents.capacityOf(caller)

      const agentsRows = [{ name: 'lead', status: statusOf(root.id), description: 'root agent' }]
      for (const entry of entries) {
        if (entry.kind === 'diagnostic') {
          agentsRows.push({ name: entry.path ?? entry.id, status: entry.reason })
          continue
        }
        if (entry.mode !== 'continuable') continue
        const name = entry.path ?? entry.id
        const row = { name, status: statusOf(entry.id) }
        if (entry.label !== undefined) row.description = entry.label
        agentsRows.push(row)
      }

      const value = { running: capacity.running, limit: capacity.limit, agents: agentsRows }

      if (args.agent !== undefined) {
        const targetId = await targetOf(ctx, 'subagent_progress', caller, args.agent, exec.signal)
        const isRoot = targetId === root.id
        const entry = isRoot ? undefined : entries.find((candidate) => candidate.kind === 'child' && candidate.id === targetId)
        const focus = {
          name: isRoot ? 'lead' : (entry?.path ?? args.agent),
          status: statusOf(targetId),
        }
        if (isRoot) focus.description = 'root agent'
        else if (entry?.label !== undefined) focus.description = entry.label

        // Optional enrichment: child session projections and last assistant
        // message. Missing service or unreadable history must not fail the
        // status report.
        if (!isRoot) {
          try {
            const query = ctx.get('sessionQuery')
            if (query && typeof query.observeSession === 'function') {
              const observation = await query.observeSession(targetId, { signal: exec.signal })
              const extra = progressFromObservation(observation, Date.now())
              if (extra.latestOutput !== undefined) focus.latestOutput = extra.latestOutput
              if (extra.timing !== undefined) focus.timing = extra.timing
            }
          } catch {
            // Enrichment is best-effort only.
          }
        }
        value.focus = focus
      }

      return value
    },
  }

  return [spawn, inject, stop, progress]
}

/**
 * Register the tools in the given Cordis scope. Each registration is owned by
 * an effect, so unloading the plugin (or losing a required service) removes
 * the tools again.
 * @param {any} ctx - scope carrying `tools`, `subagents` and `agents`.
 */
export function registerSubagentTools(ctx) {
  for (const tool of createSubagentTools(ctx)) {
    ctx.effect(() => ctx.tools.register(tool), `dsh-openrouter: tool ${tool.name}`)
  }
}
