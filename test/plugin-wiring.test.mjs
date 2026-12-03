/**
 * Wiring test for the FreeHand context row: a fake Cordis context drives
 * `apply()`, then a real DSH Session proves that
 *   - the tool restriction is requested on the agent scope,
 *   - the managed `$DSH_FREEHAND_CONTEXT` path is exposed per agent,
 *   - the pre-step sync writes the mirror and adopts model edits,
 *   - event-driven refreshes never clobber an unadopted edit.
 *
 * Run with: node test/plugin-wiring.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const installDir = process.env.DSH_INSTALL_DIR ?? '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh'
const dshSession = await import(pathToFileURL(join(installDir, 'node_modules/@deepseek-ai/dsh-session/lib/index.js')).href)
const { SESSION_FORMAT_VERSION, Session } = dshSession
import { apply } from '../index.js'

const workspace = await mkdtemp(join(tmpdir(), 'freehand-wiring-'))
const restrictions = []
const contributors = []
const variables = new Map()
const handlers = new Map()
const effects = []
let currentAgent = undefined

const fakeCtx = {
  logger: { warn() {} },
  effect(setup) {
    const dispose = typeof setup === 'function' ? setup() : undefined
    effects.push(dispose)
    return dispose
  },
  on(name, handler) {
    handlers.set(name, handler)
    return () => handlers.delete(name)
  },
  get(name) {
    return services[name]
  },
  tools: {
    definitions: () => [
      { name: 'bash' },
      { name: 'read' },
      { name: 'plugin_manager' },
    ],
  },
  shellEnv: {
    register(contributor) {
      contributors.push(contributor)
      return () => {}
    },
  },
  workingDirectory: { get: () => workspace },
  agents: {
    currentInitiator: () => currentAgent,
    get: id => [agent, switchAgent].find(candidate => candidate.id === id),
  },
  systemPrompt: {
    variable(name, provider) {
      variables.set(name, provider)
      return () => variables.delete(name)
    },
  },
}

const services = {}

const agentScope = {
  tools: {
    restrict(filter) {
      restrictions.push(filter)
      return () => {}
    },
  },
}

function message(role, content, extra = {}) {
  return { id: `${role}-${Math.random().toString(16).slice(2)}`, role, content, ...extra }
}

const session = Session.create('wiring-session', [], {
  version: SESSION_FORMAT_VERSION,
  id: 'wiring-session',
  createdAt: Date.now(),
  isSeeded: false,
  cwd: workspace,
})
session.append('system/message', {
  turn: 1,
  step: 1,
  message: message('system', [{ type: 'text', text: 'You are a coding agent.' }], { source: { kind: 'system-prompt' } }),
}, { surfaceOp: 'append' })
session.append('user/message', message('user', [{ type: 'text', text: 'Add word_count.' }], { source: { kind: 'user' } }), {
  surfaceOp: 'append',
})

const agent = { id: 'wiring-session', session, ctx: agentScope }

// A second Agent created under the default preset and switched to FreeHand
// afterwards, which is how the Web UI creates sessions.
const switchWorkspace = await mkdtemp(join(tmpdir(), 'freehand-switch-'))
const switchRestrictions = []
const switchDisposers = []
const switchScope = {
  tools: {
    restrict(filter) {
      switchRestrictions.push(filter)
      const dispose = () => switchDisposers.push(filter)
      return dispose
    },
  },
}
const switchSession = Session.create('switch-session', [], undefined)
switchSession.append('system/message', {
  turn: 1,
  step: 1,
  message: message('system', [{ type: 'text', text: 'standard prompt' }], { source: { kind: 'system-prompt' } }),
}, { surfaceOp: 'append' })
const switchAgent = { id: 'switch-session', session: switchSession, ctx: switchScope }

apply(fakeCtx, { allowTools: ['bash'], meter: true })
currentAgent = agent

// ── tool restriction ────────────────────────────────────────────────────────
handlers.get('agent/created')({ agent })
assert.deepEqual(restrictions, [{ allow: ['bash'] }])

// ── UI flow: preset selected after Session creation ────────────────────────
handlers.get('agent-preset/selected')('switch-session', 'freehand')
assert.deepEqual(switchRestrictions, [{ allow: ['bash'] }], 'selection restricts tools before the first turn')
currentAgent = switchAgent
assert.equal(variables.get('freehand_context')().includes('switch-session'), true, 'first prompt resolves the real path')
currentAgent = agent

// ── managed environment variable ────────────────────────────────────────────
assert.equal(contributors.length, 1)
const env = contributors[0].resolve({ agent })
const contextPath = env.DSH_FREEHAND_CONTEXT
assert.equal(typeof contextPath, 'string')
assert.equal(contextPath.startsWith(workspace), true)
assert.equal(variables.get('freehand_context')(), contextPath)
currentAgent = undefined
assert.equal(variables.get('freehand_context')(), '$DSH_FREEHAND_CONTEXT')
currentAgent = agent
assert.deepEqual(contributors[0].resolve({}), {})
assert.deepEqual(contributors[0].resolve({ agent: {} }), {})

// ── first pre-step writes the mirror ────────────────────────────────────────
const next = async () => ({ kind: 'enter', messages: [] })
await handlers.get('agent/pre-step')({ agent, turn: 1, step: 1 }, next)
const initial = await readFile(contextPath, 'utf8')
assert.match(initial, /## user\nAdd word_count\./u)
assert.match(initial, /\[freehand meter\] turn 1/u)

// ── an event-driven refresh follows new messages ────────────────────────────
session.append('assistant/message', {
  turn: 1,
  step: 1,
  stream: [],
  message: message('assistant', [{ type: 'text', text: 'On it.' }], {
    source: { kind: 'model', provider: 'test', model: 'test' },
  }),
}, { surfaceOp: 'append' })
handlers.get('session/event')(session, session.eventAt(session.seq - 1))
await new Promise(resolve => setTimeout(resolve, 60))
const refreshed = await readFile(contextPath, 'utf8')
assert.match(refreshed, /## assistant\nOn it\./u)

// ── a model edit survives an event refresh and is adopted at the next step ──
const edited = 'Task: add word_count.\n\nPlan: read textkit.py first.'
await writeFile(contextPath, `${edited}\n`, 'utf8')
session.append('tool/result', {
  turn: 1,
  step: 1,
  message: message('tool', [{ type: 'text', text: 'ignored' }], {
    source: { kind: 'tool', callId: 'call-x' },
    toolCallId: 'call-x',
    isError: false,
  }),
}, { surfaceOp: 'append' })
handlers.get('session/event')(session, session.eventAt(session.seq - 1))
await new Promise(resolve => setTimeout(resolve, 60))
assert.equal(await readFile(contextPath, 'utf8'), `${edited}\n`, 'event refresh must not clobber an unadopted edit')

await handlers.get('agent/pre-step')({ agent, turn: 2, step: 1 }, next)
const adoptedDoc = session.deriveMessages()
assert.equal(adoptedDoc.length, 2)
assert.equal(adoptedDoc[1].role, 'user')
assert.equal(adoptedDoc[1].content[0].text, edited)

// ── every bash result carries the meter ─────────────────────────────────────
const postExecute = handlers.get('tools/post-execute')
const decision = await postExecute(
  { agent, name: 'bash' },
  { isError: false, content: [{ type: 'text', text: 'done' }] },
  async () => ({ kind: 'accept' }),
)
assert.equal(decision.kind, 'accept')
assert.match(decision.content.at(-1).text, /\[freehand meter\] turn 2/u)
assert.equal(decision.content.at(-1).type, 'text')
const skipped = await postExecute(
  { agent, name: 'read' },
  { isError: false, content: [{ type: 'text', text: 'done' }] },
  async () => ({ kind: 'accept' }),
)
assert.equal(skipped.content, undefined)

const final = await readFile(contextPath, 'utf8')
assert.equal(final.startsWith(`${edited}\n`), true)
assert.match(final, /\[freehand meter\] turn 2/u)

// ── switching away lifts the restriction again ──────────────────────────────
handlers.get('agent-preset/selected')('switch-session', 'standard')
assert.deepEqual(switchDisposers, [{ allow: ['bash'] }])
currentAgent = switchAgent
assert.equal(variables.get('freehand_context')(), '$DSH_FREEHAND_CONTEXT', 'a switched-away Agent stops resolving a path')
currentAgent = agent

// ── teardown releases the effect-scoped registrations ───────────────────────
for (const dispose of effects) if (typeof dispose === 'function') dispose()

console.log('plugin-wiring: ok')
