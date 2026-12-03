/**
 * Verifies the committed example trajectory (`examples/freehand-session/`):
 *   - the file is a well-formed session log (header line, contiguous seqs),
 *   - it is a FreeHand session: `freehand` preset, only `bash`, FreeHand prompt,
 *   - it contains exactly one surface replacement whose range matches the
 *     replaceable run of surface nodes, and whose document is meter-free,
 *   - `context.md` is that adopted document plus one meter line,
 *   - a real `dsh-session` replays the log and ends with the expected surface,
 *   - `scripts/inspect-session.mjs --check` accepts it.
 *
 * Run with: node test/example-trajectory.test.mjs
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const installDir = process.env.DSH_INSTALL_DIR ?? '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh'
const { Session } = await import(pathToFileURL(join(installDir, 'node_modules/@deepseek-ai/dsh-session/lib/index.js')).href)

const trajectoryFile = join(root, 'examples/freehand-session/trajectory.jsonl')
const contextFile = join(root, 'examples/freehand-session/context.md')
const lines = readFileSync(trajectoryFile, 'utf8').split('\n').filter(line => line.trim().length > 0)
const events = lines.map(line => JSON.parse(line))
const [header, ...rest] = events

// ── log shape ──────────────────────────────────────────────────────────────
assert.equal(header.type, 'session')
assert.equal(header.version, 4)
assert.equal(header.seq, undefined, 'the header line carries no seq')
assert.deepEqual(rest.map(event => event.seq), rest.map((_, index) => index), 'seqs are 0..n-1 in order')

// ── it is a FreeHand session ───────────────────────────────────────────────
const preset = rest.find(event => event.type === 'agent-preset/selected')
assert.equal(preset.data.agentPreset, 'freehand', 'header default is overridden by the committed selection')
const tools = new Set(rest.filter(event => event.type === 'request/header')
  .flatMap(event => event.data.header.tools.map(tool => tool.name)))
assert.deepEqual([...tools], ['bash'], 'only bash reaches the model')
const system = rest.find(event => event.type === 'system/message')
const prompt = system.data.message.content.map(block => block.text).join('\n')
assert.ok(prompt.startsWith('You are a coding agent. You run inside a minimal framework'), 'FreeHand prompt')
assert.ok(prompt.includes(`${header.cwd}/.freehand/${header.id}/context.md`), 'prompt carries the real context path')

// ── tool results carry the meter ───────────────────────────────────────────
const meterLine = /^\[freehand meter\] turn \d+ · step \d+ · context ~[\d,]+ \/ [\d,]+ tokens · elapsed \d+s$/
const results = rest.filter(event => event.type === 'tool/result')
assert.equal(results.length, 2)
for (const result of results) {
  const texts = result.data.message.content.map(block => block.text)
  assert.equal(texts.length, 2, 'tool result is output plus the meter block')
  const meter = texts[1].replace(/^\n/u, '')
  assert.match(meter, meterLine)
}

// ── the adoption ───────────────────────────────────────────────────────────
const replacements = rest.filter(event => event.surfaceOp?.op === 'replace')
assert.equal(replacements.length, 1)
const [replacement] = replacements
const adopted = replacement.data.content.map(block => block.text).join('\n')
assert.equal(replacement.data.source.kind, 'user')
assert.ok(!adopted.includes('[freehand meter]'), 'adoption strips the meter line')

// The range is the contiguous run of surface nodes after the leading system
// message, stopping before a later system/developer message (see index.js).
const MESSAGE = new Set(['system/message', 'developer/message', 'user/message', 'assistant/message', 'tool/result'])
const expected = []
let started = false
for (const event of rest) {
  if (event.seq >= replacement.seq) break
  if (!MESSAGE.has(event.type)) continue
  if (event.type === 'system/message' || event.type === 'developer/message') {
    if (started) break
    continue
  }
  started = true
  expected.push(event.seq)
}
assert.deepEqual(replacement.sourceEventSeqs, expected, 'sourceEventSeqs is the replaceable run')
assert.equal(replacement.surfaceOp.startSeq, expected[0])
assert.equal(replacement.surfaceOp.endSeq, expected[expected.length - 1])

// ── the mirror document ────────────────────────────────────────────────────
const mirror = readFileSync(contextFile, 'utf8')
const mirrorLines = mirror.replace(/\n+$/u, '').split('\n')
const mirrorMeter = mirrorLines.pop()
assert.match(mirrorMeter, meterLine, 'the mirror ends with a meter line')
assert.equal(mirrorLines.join('\n').trimEnd(), adopted, 'the mirror is the adopted document')

// ── the log replays through dsh-session ────────────────────────────────────
// In memory `dsh-session` counts the header record as the first log entry, so
// every replayed seq is the file's seq plus one.
const toMemory = seq => seq + 1
const session = Session.create(header.id, [], undefined)
for (const event of rest) {
  const options = {}
  if (event.surfaceOp !== undefined) {
    options.surfaceOp = event.surfaceOp.op === 'replace'
      ? { ...event.surfaceOp, startSeq: toMemory(event.surfaceOp.startSeq), endSeq: toMemory(event.surfaceOp.endSeq) }
      : event.surfaceOp
  }
  if (event.sourceEventSeqs !== undefined) options.sourceEventSeqs = event.sourceEventSeqs.map(toMemory)
  session.append(event.type, event.data, options)
}
const nodes = [...session.surface.nodes]
assert.deepEqual(nodes.slice(0, 2), [toMemory(system.seq), toMemory(replacement.seq)],
  'the surface is the system message, then the adopted document')
assert.ok(nodes.slice(2).every(seq => seq > toMemory(replacement.seq)), 'only later messages survive the replacement')
const surfaceText = session.surface.nodes
  .filter(seq => seq === toMemory(replacement.seq))
  .map(seq => session.eventAt(seq).data.content.map(block => block.text).join('\n'))
assert.deepEqual(surfaceText, [adopted])

// ── the inspector accepts the example ──────────────────────────────────────
const output = execFileSync(process.execPath, [join(root, 'scripts/inspect-session.mjs'), '--session', trajectoryFile, '--check'], {
  encoding: 'utf8',
})
assert.match(output, /preset {4}freehand/u)
assert.match(output, /tools {5}bash$/mu)
assert.match(output, /replaces {2}1/u)
assert.match(output, /freehand check ok/u)

console.log('example trajectory: ok')
