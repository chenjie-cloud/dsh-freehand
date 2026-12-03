/**
 * FreeHand harness for DeepSeek Harness.
 *
 * FreeHand (https://github.com/microsoft/FreeHand) gives the model a shell, a
 * meter and a transcript file it may rewrite: the model curates its own
 * context instead of a fixed threshold compacting it. This plugin ports that
 * idea onto DSH surfaces:
 *
 * - The session's model-visible surface is mirrored into an editable Markdown
 *   file (`<cwd>/.freehand/<session>/context.md`, exposed to the model as
 *   `$DSH_FREEHAND_CONTEXT`).
 * - Before each model step the file is compared with the copy the plugin last
 *   wrote. If the model edited it, one `user/message` with a positional
 *   `surfaceOp.replace` consumes the current conversation surface, so the
 *   edited document becomes exactly what the next request sends. The session
 *   log stays the source of truth: the replacement is a durable event like a
 *   compaction checkpoint.
 * - After every committed model-visible event the file is refreshed, unless
 *   the model has an unadopted edit (then its version is preserved).
 * - A meter line is appended after the document, mirroring FreeHand's
 *   per-turn meter.
 *
 * The sibling agent preset (`preset-freehand` in `cordis.patch.yml`) mounts
 * this row with only `bash` exposed and the FreeHand system prompt.
 *
 * The row's `language` config localizes the text it writes (document headers,
 * meter line, adoption notes) and the managed variable description; English is
 * the default and fallback. See `i18n.js`.
 *
 * @module @local/dsh-freehand
 */

import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { createTranslator, DEFAULT_LANGUAGE, LANGUAGES, normalizeLanguage } from './i18n.js'

/** Cordis plugin name used in loader diagnostics. */
export const name = 'freehand-context'

/** Translator used by exported helpers and rows that configure no language. */
const defaultTranslator = createTranslator()

/** Host services this row consumes. */
export const inject = ['tools', 'shellEnv', 'workingDirectory', 'systemPrompt', 'agents']

/** Defaults for the row's Config object. */
const DEFAULTS = {
  /** Global tools kept visible to the preset's agents; empty disables the restriction. */
  allowTools: ['bash'],
  /** Directory under the session working directory that holds the context file. */
  transcriptDir: '.freehand',
  /** Append the FreeHand meter line after the document. */
  meter: true,
  /** Reject adopted documents larger than this many bytes. */
  maxContextBytes: 2 * 1024 * 1024,
  /** Maximum images attached from `@@image` directives in one adopted edit. */
  maxImages: 8,
  /** Language of model-facing text; English is the default. */
  language: DEFAULT_LANGUAGE,
}

/** Marker that starts the framework-owned meter line. */
const METER_PREFIX = '[freehand meter]'

/** Directive that attaches an image to the adopted document. */
const IMAGE_DIRECTIVE = /^\s*@@image\s+(.+?)\s*$/

/** Resolve and validate the row's Config object. */
function resolveConfig(config) {
  if (config === undefined || config === null) config = {}
  if (typeof config !== 'object' || Array.isArray(config)) throw new TypeError('freehand-context config must be an object')
  const unknown = Object.keys(config).filter(key => !Object.hasOwn(DEFAULTS, key))
  if (unknown.length > 0) throw new TypeError(`freehand-context config has unknown keys: ${unknown.join(', ')}`)
  const resolved = { ...DEFAULTS, ...config }
  const language = normalizeLanguage(resolved.language)
  if (language === undefined) {
    throw new TypeError(`freehand-context language must be one of: ${LANGUAGES.join(', ')}`)
  }
  resolved.language = language
  if (!Array.isArray(resolved.allowTools) || resolved.allowTools.some(item => typeof item !== 'string' || item.length === 0)) {
    throw new TypeError('freehand-context allowTools must be an array of tool names')
  }
  if (typeof resolved.transcriptDir !== 'string' || resolved.transcriptDir.length === 0) {
    throw new TypeError('freehand-context transcriptDir must be a non-empty string')
  }
  if (typeof resolved.meter !== 'boolean') throw new TypeError('freehand-context meter must be a boolean')
  if (!Number.isSafeInteger(resolved.maxContextBytes) || resolved.maxContextBytes < 1024) {
    throw new TypeError('freehand-context maxContextBytes must be a safe integer >= 1024')
  }
  if (!Number.isSafeInteger(resolved.maxImages) || resolved.maxImages < 0) {
    throw new TypeError('freehand-context maxImages must be a non-negative safe integer')
  }
  // Config diagnostics stay English; every string that reaches a reader or the
  // model goes through this translator.
  resolved.translate = createTranslator(language)
  return resolved
}

/** Format a token count with thousands separators. */
function formatTokens(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US') : undefined
}

/** Format an elapsed millisecond span as a compact, localized string. */
function formatDuration(milliseconds, t) {
  const seconds = Math.max(0, Math.round(milliseconds / 1000))
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (days > 0) return t('duration.days', { days, hours })
  if (hours > 0) return t('duration.hours', { hours, minutes })
  if (minutes > 0) return t('duration.minutes', { minutes, rest })
  return t('duration.seconds', { rest })
}

/** Keep a session id safe to use as one directory name. */
function safeDirectoryName(value) {
  const text = String(value).replace(/[^A-Za-z0-9._-]+/g, '_')
  return text.length > 0 ? text : 'session'
}

/** Join the text blocks of one message. */
function textBlocks(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

/** Render any non-text block as a short marker so a transcript never hides it. */
function blockMarker(block, t) {
  if (block === null || typeof block !== 'object') return undefined
  switch (block.type) {
    case 'image':
      return t('doc.image', { name: block.attachment?.name ?? block.attachment?.attachmentId ?? t('doc.attached') })
    case 'file':
      return t('doc.file', { name: block.attachment?.name ?? t('doc.attached') })
    default:
      return undefined
  }
}

/**
 * Render one model-visible message as a Markdown section of the editable
 * document. System and developer messages are excluded by the caller: the
 * system prompt is owned by the preset and tool-change notices cannot be
 * reproduced in a text document.
 *
 * @param {object} message - the session event's message.
 * @param {(key: string, values?: Record<string, unknown>) => string} [t] -
 *   translator; defaults to English.
 */
export function renderMessage(message, t = defaultTranslator) {
  const blocks = Array.isArray(message.content) ? message.content : []
  if (message.role === 'assistant') {
    const parts = []
    const text = textBlocks(blocks)
    if (text.length > 0) parts.push(text)
    for (const block of blocks) {
      if (block === null || typeof block !== 'object' || block.type !== 'tool-call') continue
      parts.push(`${t('doc.toolCall', { name: block.name })} ${block.arguments ?? ''}`.trimEnd())
    }
    return parts.length === 0 ? '' : `${t('doc.assistant')}\n${parts.join('\n')}`
  }
  if (message.role === 'tool') {
    const text = textBlocks(blocks)
    const markers = blocks.map(block => blockMarker(block, t)).filter(marker => marker !== undefined)
    const body = [text, ...markers].filter(part => part.length > 0).join('\n')
    const header = message.isError === true ? t('doc.toolResultError') : t('doc.toolResult')
    return `${header}\n${body.length > 0 ? body : t('doc.empty')}`
  }
  const text = textBlocks(blocks)
  const markers = blocks.map(block => blockMarker(block, t)).filter(marker => marker !== undefined)
  const body = [text, ...markers].filter(part => part.length > 0).join('\n')
  return `${t('doc.user')}\n${body}`
}

/**
 * The contiguous run of removable surface nodes: the conversation after the
 * leading system message, stopping before a later in-history system or
 * developer message. A positional replacement must cover one contiguous span.
 */
export function replaceableRange(session) {
  const seqs = []
  let started = false
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    const type = event?.type
    if (type === 'system/message' || type === 'developer/message') {
      if (started) break
      continue
    }
    if (type === undefined) continue
    started = true
    seqs.push(seq)
  }
  return seqs
}

/** Read the current model-visible conversation entries in surface order. */
function surfaceEntries(session) {
  const entries = []
  for (const seq of session.surface.nodes) {
    const event = session.eventAt(seq)
    if (event === undefined) continue
    if (event.type === 'system/message' || event.type === 'developer/message') continue
    const message = event.type === 'user/message' ? event.data : event.data?.message
    if (message === undefined) continue
    entries.push({ seq, message })
  }
  return entries
}

/**
 * Render the whole editable document for one state.
 *
 * When the first conversation entry is the plugin's own adopted replacement,
 * its text is emitted verbatim: the adopted document is the context, so
 * re-wrapping it in a `## user` header would nest on every edit.
 */
export function renderDocument(state) {
  const t = state.translate ?? defaultTranslator
  const entries = surfaceEntries(state.session)
  const sections = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    if (index === 0 && entry.seq === state.adoptedSeq) {
      const raw = textBlocks(entry.message.content)
      const directives = Array.isArray(state.adoptedDirectives) ? state.adoptedDirectives : []
      const body = [raw, ...directives].filter(part => part.length > 0).join('\n')
      if (body.length > 0) sections.push(body)
      continue
    }
    const rendered = renderMessage(entry.message, t)
    if (rendered.length > 0) sections.push(rendered)
  }
  const document = sections.join('\n\n')
  const meter = state.meterEnabled ? state.meterLine() : ''
  const body = [document, meter].filter(part => part.length > 0).join('\n\n')
  return body.length > 0 ? `${body}\n` : ''
}

/** Remove framework-owned meter lines before adopting a model edit. */
export function stripMeter(text) {
  return text
    .split('\n')
    .filter(line => !line.startsWith(METER_PREFIX))
    .join('\n')
    .replace(/\n+$/u, '')
}

/** Detect the media type of image bytes from their magic number. */
function sniffImageType(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
  return undefined
}

/**
 * Replace the whole conversation surface with one model-authored document.
 *
 * This is the FreeHand contract: an edited transcript is what the next request
 * sends. DSH expresses it as one durable `user/message` whose positional
 * `surfaceOp.replace` shadows every current conversation node, exactly like a
 * compaction checkpoint. The session log keeps the replaced events, so resume
 * and replay stay truthful.
 *
 * @param {object} session - the DSH Session to rewrite.
 * @param {string} raw - the document as the model wrote it.
 * @param {object} [options] - `maxContextBytes`, a `translate` function for
 *   the returned note, and an optional
 *   `extractImages(text) -> { text, blocks, directives }` hook.
 * @returns {Promise<{ adopted: boolean, seq?: number, directives?: string[], note?: string }>}
 */
export async function adoptDocument(session, raw, options = {}) {
  const t = options.translate ?? defaultTranslator
  const maxContextBytes = options.maxContextBytes ?? DEFAULTS.maxContextBytes
  const text = stripMeter(String(raw))
  if (text.trim().length === 0) return { adopted: false, note: t('note.emptyEdit') }
  if (Buffer.byteLength(text, 'utf8') > maxContextBytes) {
    return { adopted: false, note: t('note.overLimit', { bytes: maxContextBytes }) }
  }
  const range = replaceableRange(session)
  if (range.length === 0) return { adopted: false }
  const extracted = options.extractImages === undefined
    ? { text, blocks: [], directives: [] }
    : await options.extractImages(text)
  if (extracted.text.trim().length === 0 && extracted.blocks.length === 0) {
    return { adopted: false, note: t('note.emptyEdit') }
  }
  const content = []
  if (extracted.text.trim().length > 0) content.push({ type: 'text', text: extracted.text })
  content.push(...extracted.blocks)
  const message = { id: randomUUID(), role: 'user', source: { kind: 'user' }, content }
  const event = session.append('user/message', message, {
    surfaceOp: { op: 'replace', startSeq: range[0], endSeq: range[range.length - 1] },
    sourceEventSeqs: range,
  })
  return { adopted: true, seq: event.seq, directives: extracted.directives }
}

/**
 * Public entry point: mount the row.
 * @param {import('@deepseek-ai/cordis').Context} ctx - the preset scope context.
 * @param {object} [config] - the loader row config.
 */
export function apply(ctx, config) {
  const settings = resolveConfig(config)
  const t = settings.translate
  const logger = ctx.logger
  /** Agent -> per-session state. */
  const states = new WeakMap()
  /** Session -> Agent, so event-driven refreshes can find their state. */
  const agentsBySession = new WeakMap()
  /** Agents created in this preset scope; other scopes never get the file variable. */
  const tracked = new WeakSet()
  /** States to clean up when the plugin unloads. */
  const live = new Set()
  /** Agent -> disposers of the tool restrictions applied for this composition. */
  const restrictions = new Map()
  let disposed = false

  /** Best-effort working directory for one session. */
  function workingDirectory(session) {
    try {
      const directory = ctx.workingDirectory.get(session)
      if (typeof directory === 'string' && directory.length > 0) return directory
    } catch {
      // Fall through to the recorded session directory.
    }
    return session.header?.cwd ?? process.cwd()
  }

  /** Build the meter line for the current turn. */
  function meterLine(state) {
    const session = state.session
    const parts = [t('meter.turn', { turn: state.turn }), t('meter.step', { step: state.step })]
    try {
      const pressure = ctx.get('tokenMeter')?.contextPressure(session)
      const used = formatTokens(pressure?.pressureTokens)
      const window = formatTokens(pressure?.contextWindow)
      if (used !== undefined) {
        parts.push(window === undefined ? t('meter.context', { used }) : t('meter.contextWindow', { used, window }))
      }
    } catch {
      // Token metering is optional; the meter degrades to turn and elapsed time.
    }
    const createdAt = session.header?.createdAt
    if (typeof createdAt === 'number' && Number.isFinite(createdAt)) {
      parts.push(t('meter.elapsed', { duration: formatDuration(Date.now() - createdAt, t) }))
    }
    if (state.note.length > 0) {
      parts.push(state.note)
      state.note = ''
    }
    return `${METER_PREFIX} ${parts.join(' · ')}`
  }

  /** Create or look up the per-agent state. */
  function stateFor(agent) {
    let state = states.get(agent)
    if (state !== undefined) return state
    const session = agent.session
    const directory = resolve(workingDirectory(session), settings.transcriptDir, safeDirectoryName(session.id))
    state = {
      agent,
      session,
      directory,
      file: join(directory, 'context.md'),
      initialized: false,
      running: false,
      directoryPrepared: false,
      lastWritten: undefined,
      version: 0,
      adoptedSeq: undefined,
      adoptedDirectives: [],
      timer: undefined,
      turn: 0,
      step: 0,
      note: '',
      meterEnabled: settings.meter,
      translate: t,
      meterLine: () => meterLine(state),
    }
    states.set(agent, state)
    agentsBySession.set(session, agent)
    live.add(state)
    return state
  }

  /** Warn without ever failing a turn because the context mirror failed. */
  function warn(message) {
    try {
      logger?.warn(`freehand-context: ${message}`)
    } catch {
      // Logging must never affect the session.
    }
  }

  /**
   * Restrict inherited tools for one agent scope to the configured allow list.
   *
   * The web profile disables the global tool rows and mounts tools inside the
   * preset, so `bash` is an ancestor-scope registration; `restrict()` accepts
   * inherited names from the global layer and the scope chain alike. If a
   * configured name is absent, fall back to denying every visible global tool,
   * which still leaves the preset's own scoped tool visible.
   */
  function restrictTools(agent) {
    if (settings.allowTools.length === 0 || restrictions.has(agent)) return
    const scope = agent.ctx
    const applied = []
    try {
      applied.push(scope.tools.restrict({ allow: settings.allowTools }))
    } catch (error) {
      warn(`tool restriction to ${settings.allowTools.join(', ')} failed: ${error instanceof Error ? error.message : String(error)}`)
      try {
        const globals = ctx.tools.definitions().map(definition => definition.name)
        if (globals.length > 0) applied.push(scope.tools.restrict({ deny: globals }))
      } catch (fallbackError) {
        warn(`fallback tool restriction failed: ${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`)
      }
    }
    if (applied.length > 0) restrictions.set(agent, applied)
  }

  /**
   * Join one agent to the FreeHand composition.
   *
   * The Web UI creates a Session with the default preset and then selects the
   * user's preset, so `agent/created` happens under another composition and is
   * never delivered here. `agent-preset/selected` is emitted after the
   * recomposition and before the first turn, which is the reliable moment to
   * restrict tools and make the context path resolvable in the first prompt.
   */
  function activateAgent(agent) {
    if (tracked.has(agent)) return
    tracked.add(agent)
    stateFor(agent)
    restrictTools(agent)
  }

  /** Leave this composition (the user switched presets before the first turn). */
  function deactivateAgent(agent) {
    tracked.delete(agent)
    const applied = restrictions.get(agent)
    if (applied === undefined) return
    restrictions.delete(agent)
    for (const dispose of applied) {
      try {
        dispose()
      } catch {
        // A disposed agent scope already released its restriction.
      }
    }
  }

  /** Write the document, skipping when the model holds an unadopted edit. */
  async function writeDocument(state, force) {
    if (disposed || (!force && state.running)) return
    const document = renderDocument(state)
    const version = state.version
    if (!force) {
      let current
      try {
        current = await readFile(state.file, 'utf8')
      } catch {
        current = undefined
      }
      if (current !== undefined && current !== state.lastWritten) return
      // An adoption or a forced refresh landed while this write was reading;
      // its document is stale, so drop it instead of clobbering the newer file.
      if (state.version !== version || state.running) return
    }
    await mkdir(dirname(state.file), { recursive: true })
    if (!state.directoryPrepared) {
      state.directoryPrepared = true
      // Keep the mirror out of the user's diffs: the directory ignores itself.
      try {
        await writeFile(join(dirname(state.file), '.gitignore'), '*\n', { flag: 'wx' })
      } catch {
        // An existing .gitignore (or a read-only directory) is not a failure.
      }
    }
    await writeFile(state.file, document, 'utf8')
    state.lastWritten = document
    state.version += 1
  }

  /** Schedule an event-driven refresh, coalescing bursts into one write. */
  function scheduleWrite(state) {
    if (disposed || !state.initialized || state.running || state.timer !== undefined) return
    state.timer = setTimeout(() => {
      state.timer = undefined
      writeDocument(state, false).catch(error => warn(`refresh failed: ${error instanceof Error ? error.message : String(error)}`))
    }, 20)
    state.timer.unref?.()
  }

  /** Attach images named by `@@image` directives in an adopted document. */
  async function extractImages(state, text) {
    const attachments = ctx.get('attachments')
    const kept = []
    const blocks = []
    const directives = []
    let attached = 0
    for (const line of text.split('\n')) {
      const match = IMAGE_DIRECTIVE.exec(line)
      if (match === null || attachments === undefined || attached >= settings.maxImages) {
        kept.push(line)
        continue
      }
      const raw = match[1]
      const path = isAbsolute(raw) ? raw : resolve(workingDirectory(state.session), raw)
      try {
        const bytes = await readFile(path)
        const mediaType = sniffImageType(bytes)
        if (mediaType === undefined) throw new Error(t('doc.notImage'))
        const attachment = await attachments.saveImage({ data: new Uint8Array(bytes), mediaType, name: basename(path) })
        blocks.push({ type: 'image', attachment })
        directives.push(`@@image ${raw}`)
        attached += 1
      } catch (error) {
        kept.push(t('doc.imageNotAttached', {
          path: raw,
          reason: error instanceof Error ? error.message : String(error),
        }))
      }
    }
    return { text: kept.join('\n').replace(/\n+$/u, ''), blocks, directives }
  }

  /** Replace the whole conversation surface with the model's edited document. */
  async function adopt(state, raw) {
    const result = await adoptDocument(state.session, raw, {
      maxContextBytes: settings.maxContextBytes,
      translate: t,
      extractImages: text => extractImages(state, text),
    })
    if (result.adopted) {
      state.adoptedSeq = result.seq
      state.adoptedDirectives = result.directives ?? []
      state.note = ''
      // Invalidate any document rendered from the pre-adoption surface.
      state.version += 1
    } else if (result.note !== undefined) {
      state.note = result.note
    }
    return result.adopted
  }

  /** Adopt an edit if present, then refresh the mirror before a model step. */
  async function syncBeforeStep(state, turn, step) {
    state.turn = turn
    state.step = step
    if (disposed || state.running) return
    if (state.timer !== undefined) {
      clearTimeout(state.timer)
      state.timer = undefined
    }
    state.running = true
    try {
      if (!state.initialized) {
        await writeDocument(state, true)
        state.initialized = true
        return
      }
      let current
      try {
        current = await readFile(state.file, 'utf8')
      } catch {
        current = undefined
      }
      if (current !== undefined && current !== state.lastWritten) {
        try {
          await adopt(state, current)
        } catch (error) {
          // A malformed edit must not wedge the mirror: keep the session's
          // previous context and replace the file with its canonical form.
          warn(`edit not adopted: ${error instanceof Error ? error.message : String(error)}`)
          state.note = t('note.rejected')
        }
        await writeDocument(state, true)
      } else {
        await writeDocument(state, false)
      }
    } catch (error) {
      warn(`step sync failed: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      state.running = false
      state.timer = undefined
    }
  }

  // The preset prompt names the file through this variable. It resolves per
  // assembly, so the rendered prompt carries the real absolute path while the
  // session stays stable (and the request prefix cache survives).
  ctx.effect(() => ctx.systemPrompt.variable('freehand_context', () => {
    const agent = ctx.agents.currentInitiator()
    if (agent === undefined || !tracked.has(agent)) return '$DSH_FREEHAND_CONTEXT'
    return stateFor(agent).file
  }), 'freehand-context.variable()')

  // FreeHand's meter, placed where the model can actually use it: appended to
  // every bash result. The tool result is the cache-friendly tail (the stable
  // prefix is untouched), and the model reads the usage right before deciding
  // its next action instead of having to cat the context file.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    if (!settings.meter || decision.kind !== 'accept' || Object.hasOwn(decision, 'value')) return decision
    const agent = exec.agent
    if (agent === undefined || !tracked.has(agent) || exec.name !== 'bash') return decision
    const state = states.get(agent)
    if (state === undefined) return decision
    const content = [...(decision.content ?? result.content), { type: 'text', text: `\n${meterLine(state)}` }]
    return { ...decision, content }
  })

  // The context path also reaches model shells as a trusted managed variable.
  ctx.effect(() => ctx.shellEnv.register({
    name: 'freehand-context',
    variables: {
      DSH_FREEHAND_CONTEXT: {
        description: t('env.description'),
      },
    },
    resolve: (execution) => {
      const agent = execution.agent
      if (agent === undefined || !tracked.has(agent)) return {}
      return { DSH_FREEHAND_CONTEXT: stateFor(agent).file }
    },
  }), 'freehand-context.env()')

  // Per-agent state, tool restriction, and the two sync moments.
  ctx.on('agent/created', ({ agent }) => {
    activateAgent(agent)
  })

  // A preset selected after Session creation recomposes the live Agent; this
  // unfiltered event is the only signal that arrives before its first prompt.
  ctx.on('agent-preset/selected', (sessionId, agentPreset) => {
    const agent = ctx.agents.get(sessionId)
    if (agent === undefined) return
    if (agentPreset === 'freehand') activateAgent(agent)
    else if (tracked.has(agent)) deactivateAgent(agent)
  })

  ctx.on('agent/disposed', ({ agent }) => {
    deactivateAgent(agent)
    const state = states.get(agent)
    if (state === undefined) return
    if (state.timer !== undefined) clearTimeout(state.timer)
    live.delete(state)
  })

  ctx.on('agent/pre-step', async ({ agent, turn, step }, next) => {
    // Belt and braces for a composition joined without a creation or selection
    // event; the first prompt of such an Agent still falls back to the variable.
    activateAgent(agent)
    const state = stateFor(agent)
    await syncBeforeStep(state, turn, step)
    return next()
  })

  ctx.on('session/event', (session, event) => {
    if (event.type !== 'user/message' && event.type !== 'assistant/message'
      && event.type !== 'tool/result' && event.type !== 'system/message') return
    const agent = agentsBySession.get(session)
    if (agent === undefined) return
    const state = states.get(agent)
    if (state === undefined) return
    scheduleWrite(state)
  })

  ctx.effect(() => () => {
    disposed = true
    for (const applied of restrictions.values()) {
      for (const dispose of applied) {
        try {
          dispose()
        } catch {
          // A disposed agent scope already released its restriction.
        }
      }
    }
    restrictions.clear()
    for (const state of live) {
      if (state.timer !== undefined) clearTimeout(state.timer)
    }
    live.clear()
  }, 'freehand-context.teardown()')
}
