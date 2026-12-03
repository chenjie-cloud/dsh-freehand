/**
 * Verifies the risky half of the FreeHand port against a real DSH session log:
 * a model edit must become one durable positional replacement, and the next
 * derived request must contain exactly the edited document.
 *
 * Run with: node test/context-adoption.test.mjs
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const installDir = process.env.DSH_INSTALL_DIR ?? '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh'
const dshSession = await import(pathToFileURL(join(installDir, 'node_modules/@deepseek-ai/dsh-session/lib/index.js')).href)
const { Session } = dshSession
import { adoptDocument, renderDocument, stripMeter } from '../index.js'

function message(role, content, extra = {}) {
  return { id: `${role}-${Math.random().toString(16).slice(2)}`, role, content, ...extra }
}

function buildSession() {
  const session = Session.create('test-session', [], undefined)
  session.append('system/message', {
    turn: 1,
    step: 1,
    message: message('system', [{ type: 'text', text: 'You are a coding agent.' }], { source: { kind: 'system-prompt' } }),
  }, { surfaceOp: 'append' })
  session.append('user/message', message('user', [{ type: 'text', text: 'Add a word_count function.' }], {
    source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  session.append('assistant/message', {
    turn: 1,
    step: 1,
    stream: [],
    message: message('assistant', [
      { type: 'text', text: 'Reading the module.' },
      { type: 'tool-call', id: 'call-1', name: 'bash', arguments: '{"command":"cat textkit.py"}' },
    ], { source: { kind: 'model', provider: 'test', model: 'test' } }),
  }, { surfaceOp: 'append' })
  session.append('tool/result', {
    turn: 1,
    step: 1,
    message: message('tool', [{ type: 'text', text: 'def greet(): ...' }], {
      source: { kind: 'tool', callId: 'call-1' },
      toolCallId: 'call-1',
      isError: false,
    }),
  }, { surfaceOp: 'append' })
  return session
}

const session = buildSession()

const state = {
  session,
  adoptedSeq: undefined,
  adoptedDirectives: [],
  meterEnabled: true,
  meterLine: () => '[freehand meter] turn 1 · step 1 · context ~100 tokens',
}

const before = renderDocument(state)
assert.match(before, /^## user\nAdd a word_count function\./u)
assert.match(before, /## assistant\nReading the module\./u)
assert.match(before, /\[tool call bash\] \{"command":"cat textkit\.py"\}/u)
assert.match(before, /## tool result\ndef greet\(\): \.\.\./u)
assert.match(before, /\[freehand meter\] turn 1/u)
assert.equal(stripMeter(before).endsWith('def greet(): ...'), true)

// The model rewrites the document: drop the tool round-trip, keep the facts.
const edited = [
  '# Context',
  '',
  'Task: add word_count to textkit.py.',
  '',
  'Done: read textkit.py (only greet() exists).',
].join('\n')

const result = await adoptDocument(session, `${edited}\n\n[freehand meter] stale line`, undefined)
assert.equal(result.adopted, true)
assert.equal(typeof result.seq, 'number')

// One system node plus the replacement: the whole conversation was shadowed.
assert.equal(session.surface.nodes.length, 2)
assert.equal(session.eventAt(result.seq)?.type, 'user/message')
assert.equal(session.eventAt(result.seq)?.data.content[0].text, edited)

const derived = session.deriveMessages()
assert.equal(derived.length, 2)
assert.equal(derived[0].role, 'system')
assert.equal(derived[1].role, 'user')
assert.equal(derived[1].content[0].text, edited)

// Rendering after adoption keeps the model's document verbatim (no nested
// `## user` header), then appends the fresh meter line.
state.adoptedSeq = result.seq
const after = renderDocument(state)
assert.equal(after.startsWith(`${edited}\n`), true)
assert.match(after, /\[freehand meter\] turn 1/u)

// A second edit replaces the first replacement: still two surface nodes.
const second = await adoptDocument(session, 'Only this remains.', undefined)
assert.equal(second.adopted, true)
assert.equal(session.surface.nodes.length, 2)
assert.deepEqual(session.deriveMessages()[1].content, [{ type: 'text', text: 'Only this remains.' }])

// Empty edits are refused and change nothing.
const empty = await adoptDocument(session, '  \n[freehand meter] turn 2\n', undefined)
assert.equal(empty.adopted, false)
assert.equal(empty.note, 'empty edit ignored')
assert.deepEqual(session.deriveMessages()[1].content, [{ type: 'text', text: 'Only this remains.' }])

// A span larger than the cap is refused before any append.
const huge = await adoptDocument(session, 'x'.repeat(4096), { maxContextBytes: 1024 })
assert.equal(huge.adopted, false)

console.log('context-adoption: ok')
