/**
 * Verifies the FreeHand row's i18n contract:
 *   - English is the default and the fallback for absent, unknown, or
 *     incomplete entries,
 *   - BCP 47 tags normalize onto the catalog,
 *   - every catalog language covers the same keys with placeholders intact,
 *   - the model-facing document, adoption notes and managed variable
 *     description follow the configured language,
 *   - the `[freehand meter]` marker stays language-neutral,
 *   - the plugin metadata ships every DSH language and declares its files.
 *
 * Run with: node test/i18n.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const installDir = process.env.DSH_INSTALL_DIR ?? '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh'
const dshSession = await import(pathToFileURL(join(installDir, 'node_modules/@deepseek-ai/dsh-session/lib/index.js')).href)
const { Session } = dshSession
import {
  apply,
  adoptDocument,
  renderDocument,
  renderMessage,
  stripMeter,
} from '../index.js'
import {
  createTranslator,
  DEFAULT_LANGUAGE,
  LANGUAGES,
  MESSAGES,
  normalizeLanguage,
  translate,
} from '../i18n.js'

// ── default language and fallback ──────────────────────────────────────────
assert.equal(DEFAULT_LANGUAGE, 'en')
const defaultTranslator = createTranslator()
assert.equal(defaultTranslator.language, 'en')
assert.equal(defaultTranslator('doc.user'), '## user')
assert.equal(translate(undefined, 'doc.user'), '## user')
assert.equal(translate('ko', 'doc.user'), '## user', 'unsupported languages fall back to English')
assert.equal(translate('en', 'missing.key'), 'missing.key', 'unknown keys surface instead of undefined')

// ── BCP 47 normalization ───────────────────────────────────────────────────
assert.equal(normalizeLanguage('zh-CN'), 'zh')
assert.equal(normalizeLanguage('zh_TW'), 'zh')
assert.equal(normalizeLanguage('PT-br'), 'pt')
assert.equal(normalizeLanguage('de-AT'), 'de')
assert.equal(normalizeLanguage('ko'), undefined)
assert.equal(normalizeLanguage(42), undefined)
assert.equal(createTranslator('ja-JP').language, 'ja')

// ── catalog completeness and placeholder preservation ──────────────────────
const enKeys = Object.keys(MESSAGES.en).sort()
assert.deepEqual(Object.keys(MESSAGES).sort(), [...LANGUAGES].sort(), 'every catalog language is declared')
for (const language of LANGUAGES) {
  assert.deepEqual(Object.keys(MESSAGES[language]).sort(), enKeys, `${language} covers every English key`)
  for (const key of enKeys) {
    const value = MESSAGES[language][key]
    assert.equal(typeof value, 'string', `${language}.${key} is a string`)
    assert.ok(value.trim().length > 0, `${language}.${key} is non-empty`)
    const placeholders = [...MESSAGES.en[key].matchAll(/\{(\w+)\}/gu)].map(match => match[1]).sort()
    const translated = [...value.matchAll(/\{(\w+)\}/gu)].map(match => match[1]).sort()
    assert.deepEqual(translated, placeholders, `${language}.${key} keeps its placeholders`)
  }
}
assert.notEqual(MESSAGES.zh['doc.user'], MESSAGES.en['doc.user'])
assert.equal(translate('zh', 'doc.image', { name: 'shot.png' }), '[图片 shot.png]')

// ── model-facing document text ─────────────────────────────────────────────
function message(role, content, extra = {}) {
  return { id: `${role}-${Math.random().toString(16).slice(2)}`, role, content, ...extra }
}

const content = [
  { type: 'text', text: 'Screenshot attached.' },
  { type: 'image', attachment: { name: 'shot.png' } },
]
const zh = createTranslator('zh')
assert.equal(renderMessage(message('user', content), zh), '## 用户\nScreenshot attached.\n[图片 shot.png]')
assert.equal(renderMessage(message('tool', [], { isError: true }), zh), '## 工具结果（出错）\n（空）')
assert.equal(
  renderMessage(message('assistant', [{ type: 'tool-call', name: 'bash', arguments: '{"command":"ls"}' }]), zh),
  '## 助手\n[工具调用 bash] {"command":"ls"}',
)
assert.equal(renderMessage(message('user', content)), '## user\nScreenshot attached.\n[image shot.png]', 'defaults stay English')

// ── rendered document follows the state's translator ───────────────────────
const session = Session.create('i18n-session', [], undefined)
session.append('system/message', {
  turn: 1,
  step: 1,
  message: message('system', [{ type: 'text', text: 'You are a coding agent.' }], { source: { kind: 'system-prompt' } }),
}, { surfaceOp: 'append' })
session.append('user/message', message('user', [{ type: 'text', text: 'Add word_count.' }], { source: { kind: 'user' } }), {
  surfaceOp: 'append',
})

const state = {
  session,
  adoptedSeq: undefined,
  adoptedDirectives: [],
  meterEnabled: true,
  translate: zh,
  meterLine: () => '[freehand meter] 轮次 1 · 步骤 1 · 上下文 ~100 tokens · 已用 5秒',
}
const document = renderDocument(state)
assert.match(document, /^## 用户\nAdd word_count\./u)
assert.match(document, /\[freehand meter\] 轮次 1 · 步骤 1 · 上下文 ~100 tokens · 已用 5秒/u)
assert.equal(stripMeter(document), '## 用户\nAdd word_count.', 'the neutral meter prefix is still stripped')

// ── adoption notes follow the translator ───────────────────────────────────
const empty = await adoptDocument(session, '\n', { translate: zh })
assert.equal(empty.adopted, false)
assert.equal(empty.note, '已忽略空编辑')
const huge = await adoptDocument(session, 'x'.repeat(4096), { translate: zh, maxContextBytes: 1024 })
assert.equal(huge.adopted, false)
assert.equal(huge.note, '已忽略编辑（超过 1024 字节）')
const english = await adoptDocument(session, '\n')
assert.equal(english.note, 'empty edit ignored', 'adoption notes default to English')

// ── configuration ──────────────────────────────────────────────────────────
assert.throws(() => apply({}, { language: 'ko' }), /language must be one of: en, zh, ja, es, fr, de, ru, pt/u)
assert.throws(() => apply({}, { language: '' }), /language must be one of/u)

// ── plugin display metadata ────────────────────────────────────────────────
const localeDir = new URL('../locale/', import.meta.url)
for (const language of LANGUAGES) {
  const raw = await readFile(new URL(`${language}.json`, localeDir), 'utf8')
  const meta = JSON.parse(raw).meta
  assert.equal(typeof meta.title, 'string', `${language}.json has a title`)
  assert.ok(meta.title.trim().length > 0, `${language}.json title is non-empty`)
  assert.equal(typeof meta.description, 'string', `${language}.json has a description`)
  assert.ok(meta.description.trim().length > 0, `${language}.json description is non-empty`)
  assert.match(meta.description, /[.。]$/u, `${language}.json description ends with sentence punctuation`)
}

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
assert.equal(manifest.files.includes('locale/*.json'), true)
assert.equal(manifest.files.includes('i18n.js'), true)
assert.equal(manifest.exports['./i18n'], './i18n.js')

// ── a configured row writes a localized mirror and variable description ────
const workspace = await mkdtemp(join(tmpdir(), 'freehand-i18n-'))
const contributors = []
const handlers = new Map()
const fakeCtx = {
  logger: { warn() {} },
  effect(setup) {
    const dispose = typeof setup === 'function' ? setup() : undefined
    return dispose
  },
  on(name, handler) {
    handlers.set(name, handler)
    return () => handlers.delete(name)
  },
  get() {
    return undefined
  },
  tools: { definitions: () => [] },
  shellEnv: {
    register(contributor) {
      contributors.push(contributor)
      return () => {}
    },
  },
  workingDirectory: { get: () => workspace },
  agents: { currentInitiator: () => undefined },
  systemPrompt: { variable() { return () => {} } },
}
const agentScope = { tools: { restrict() { return () => {} } } }
const zhSession = Session.create('i18n-apply-session', [], undefined)
zhSession.append('system/message', {
  turn: 1,
  step: 1,
  message: message('system', [{ type: 'text', text: 'You are a coding agent.' }], { source: { kind: 'system-prompt' } }),
}, { surfaceOp: 'append' })
zhSession.append('user/message', message('user', [{ type: 'text', text: 'Add word_count.' }], { source: { kind: 'user' } }), {
  surfaceOp: 'append',
})
const zhAgent = { id: 'i18n-apply-session', session: zhSession, ctx: agentScope }
apply(fakeCtx, { language: 'zh' })
handlers.get('agent/created')({ agent: zhAgent })
const zhEnv = contributors[0].resolve({ agent: zhAgent })
assert.equal(contributors[0].variables.DSH_FREEHAND_CONTEXT.description, '本会话可编辑 FreeHand context 文件的绝对路径。')
await handlers.get('agent/pre-step')({ agent: zhAgent, turn: 1, step: 1 }, async () => ({}))
const zhMirror = await readFile(zhEnv.DSH_FREEHAND_CONTEXT, 'utf8')
assert.match(zhMirror, /^## 用户\nAdd word_count\./u)
assert.match(zhMirror, /\[freehand meter\] 轮次 1 · 步骤 1/u)

console.log('i18n: ok')
