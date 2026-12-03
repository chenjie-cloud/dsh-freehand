#!/usr/bin/env node
/**
 * Inspect one DeepSeek Harness session log for FreeHand behavior.
 *
 * It answers the three questions a FreeHand test needs:
 *   1. did the session use the `freehand` agent preset?
 *   2. which tools reached the model (expected: only `bash`)?
 *   3. did a model edit replace the conversation surface, and where is the
 *      editable context file?
 *
 * Usage:
 *   node scripts/inspect-session.mjs [--cwd <dir>] [--session <id|dir|file>] [--json] [--check]
 *
 * `--session` accepts a full session id, an id prefix, a session directory, or
 * a JSONL(.zstd) file. Without it the newest session under the working
 * directory's project folder is inspected. `--check` exits non-zero when the
 * preset, prompt, or tool set is not FreeHand's.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

function parseArgs(argv) {
  const options = { cwd: process.cwd(), session: undefined, json: false, check: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--json') options.json = true
    else if (arg === '--check') options.check = true
    else if (arg === '--cwd') options.cwd = argv[++index]
    else if (arg === '--session') options.session = argv[++index]
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

function logFiles(root) {
  if (!existsSync(root)) return []
  const files = []
  for (const projectName of readdirSync(root)) {
    const projectPath = join(root, projectName)
    if (!statSync(projectPath).isDirectory()) continue
    for (const sessionName of readdirSync(projectPath)) {
      const sessionPath = join(projectPath, sessionName)
      if (!statSync(sessionPath).isDirectory()) continue
      for (const name of readdirSync(sessionPath)) {
        if (!name.startsWith('session.') || !name.includes('.jsonl')) continue
        const file = join(sessionPath, name)
        files.push({ file, sessionPath, projectPath, sessionName, mtime: statSync(file).mtimeMs })
      }
    }
  }
  return files.sort((left, right) => right.mtime - left.mtime)
}

function projectKey(cwd) {
  const slug = cwd.replace(/^\/+/, '').replaceAll('/', '-')
  return `--${slug}--`
}

function locateSession(root, cwd, wanted) {
  const all = logFiles(root)
  if (wanted !== undefined) {
    if (existsSync(wanted)) {
      const stats = statSync(wanted)
      if (stats.isDirectory()) {
        const file = readdirSync(wanted).filter(name => name.startsWith('session.') && name.includes('.jsonl'))
          .map(name => join(wanted, name))[0]
        if (file === undefined) throw new Error(`no session log in ${wanted}`)
        return file
      }
      return wanted
    }
    const match = all.find(entry => entry.sessionName.includes(wanted) || basename(entry.file).includes(wanted))
    if (match === undefined) throw new Error(`no session matching "${wanted}" under ${root}`)
    return match.file
  }

  const projectDir = join(root, projectKey(cwd))
  const inProject = all.find(entry => entry.projectPath === projectDir)
  if (inProject !== undefined) return inProject.file

  // Fallback: match the project by its trailing path segment.
  const tail = basename(cwd)
  return (all.find(entry => entry.projectPath.includes(tail)) ?? all[0])?.file
}

/**
 * Decode a session log: `.jsonl` is read as-is, and `.zstd` is decoded frame by
 * frame. The JSONL writer appends one zstd frame per commit, and Node's
 * `zstdDecompressSync` stops at the first frame, so concatenated frames are
 * walked explicitly. A trailing partial frame (a live session) is ignored.
 */
function decodeLog(file) {
  const raw = readFileSync(file)
  if (!file.endsWith('.zstd')) return raw
  const chunks = []
  let offset = 0
  while (offset + 4 <= raw.length) {
    const magic = raw.readUInt32LE(offset)
    if ((magic & 0xFFFFFFF0) === 0x184D2A50) {
      offset += 8 + raw.readUInt32LE(offset + 4)
      continue
    }
    if (magic !== 0xFD2FB528) throw new Error(`unexpected zstd frame magic at byte ${offset}`)
    const end = zstdFrameEnd(raw, offset)
    try {
      chunks.push(zstdDecompressSync(raw.subarray(offset, end)))
    } catch {
      break // Incomplete final frame while the session is still appending.
    }
    offset = end
  }
  return Buffer.concat(chunks)
}

/** Return the exclusive end offset of one zstd frame starting at `start`. */
function zstdFrameEnd(raw, start) {
  let offset = start + 4
  const descriptor = raw[offset++]
  const contentSizeFlag = descriptor >> 6
  const singleSegment = (descriptor >> 5) & 1
  const checksum = (descriptor >> 2) & 1
  const dictionaryFlag = descriptor & 3
  if (singleSegment === 0) offset += 1
  offset += [0, 1, 2, 4][dictionaryFlag]
  offset += contentSizeFlag === 0 ? (singleSegment === 1 ? 1 : 0) : 1 << contentSizeFlag
  for (;;) {
    const header = raw.readUIntLE(offset, 3)
    offset += 3
    const last = header & 1
    const type = (header >> 1) & 3
    const size = header >>> 3
    if (type === 3) throw new Error('reserved zstd block type')
    offset += type === 1 ? 1 : size
    if (last === 1) break
  }
  return checksum === 1 ? offset + 4 : offset
}

function parseLines(file) {
  const raw = decodeLog(file)
  return raw.toString('utf8').split('\n').filter(line => line.trim().length > 0).map(line => JSON.parse(line))
}

function textOf(message) {
  if (!Array.isArray(message?.content)) return ''
  return message.content.filter(block => block?.type === 'text').map(block => block.text).join('\n')
}

function inspect(file) {
  const events = parseLines(file)
  const header = events[0]
  if (header?.type !== 'session') throw new Error(`${file} is not a session log (first line is not a session header)`)

  const toolNames = new Set()
  const calls = new Map()
  const replacements = []
  let prompt = ''
  let assistantMessages = 0
  // The header records the creation-time default; the Web UI selects the
  // user's preset afterwards, and that committed selection is authoritative.
  let preset = header.agentPreset ?? null

  for (const event of events) {
    if (event.type === 'request/header') {
      for (const tool of event.data?.header?.tools ?? []) if (typeof tool?.name === 'string') toolNames.add(tool.name)
    } else if (event.type === 'tool/call') {
      calls.set(event.data.name, (calls.get(event.data.name) ?? 0) + 1)
    } else if (event.type === 'assistant/message') {
      assistantMessages += 1
    } else if (event.type === 'agent-preset/selected') {
      preset = event.data?.agentPreset ?? preset
    } else if (event.type === 'system/message' && prompt.length === 0) {
      prompt = textOf(event.data?.message)
    } else if (event.type === 'user/message' && event.surfaceOp?.op === 'replace') {
      replacements.push({
        seq: event.seq,
        shadowed: Array.isArray(event.sourceEventSeqs) ? event.sourceEventSeqs.length : 0,
        bytes: Buffer.byteLength(textOf(event.data), 'utf8'),
      })
    }
  }

  const contextFile = join(header.cwd ?? '', '.freehand', header.id, 'context.md')
  return {
    file,
    id: header.id,
    cwd: header.cwd,
    preset,
    events: events.length,
    prompt: prompt.slice(0, 160),
    tools: [...toolNames].sort(),
    toolCalls: Object.fromEntries([...calls.entries()].sort()),
    assistantMessages,
    replacements,
    contextFile,
    contextFileExists: existsSync(contextFile),
    freehandPrompt: prompt.startsWith('You are a coding agent. You run inside a minimal framework'),
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log('usage: node scripts/inspect-session.mjs [--cwd <dir>] [--session <id|dir|file>] [--json] [--check]')
    return 0
  }
  const root = process.env.DSH_HOME === undefined
    ? join(homedir(), '.dsh', 'sessions')
    : join(process.env.DSH_HOME, 'sessions')
  const file = locateSession(root, options.cwd, options.session)
  const report = inspect(file)

  if (options.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`session   ${report.id}`)
    console.log(`cwd       ${report.cwd}`)
    console.log(`preset    ${report.preset}`)
    console.log(`events    ${report.events} (assistant messages ${report.assistantMessages})`)
    console.log(`prompt    ${report.freehandPrompt ? 'FreeHand' : 'NOT FreeHand'}: ${report.prompt.replaceAll('\n', ' ').slice(0, 120)}…`)
    console.log(`tools     ${report.tools.join(', ') || '(none)'}`)
    console.log(`calls     ${Object.entries(report.toolCalls).map(([name, count]) => `${name}×${count}`).join(', ') || '(none)'}`)
    console.log(`replaces  ${report.replacements.length}`)
    for (const replacement of report.replacements) {
      console.log(`          seq ${replacement.seq}: shadowed ${replacement.shadowed} nodes, adopted ${replacement.bytes} bytes`)
    }
    console.log(`context   ${report.contextFile} ${report.contextFileExists ? '(exists)' : '(missing — no adoption yet, or another cwd)'}`)
  }

  if (!options.check) return 0
  const failures = []
  if (report.preset !== 'freehand') failures.push(`preset is ${report.preset}, expected freehand`)
  if (!report.freehandPrompt) failures.push('system prompt is not the FreeHand prompt')
  if (report.tools.length !== 1 || report.tools[0] !== 'bash') failures.push(`tools are ${report.tools.join(', ') || '(none)'}, expected only bash`)
  if (failures.length > 0) {
    console.error(`\nfreehand check failed:\n- ${failures.join('\n- ')}`)
    return 1
  }
  console.log('\nfreehand check ok')
  return 0
}

process.exitCode = main()
