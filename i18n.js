/**
 * Translation catalog for the FreeHand context row.
 *
 * English is both the default language and the fallback for every missing
 * entry, so a row that configures no `language` behaves exactly like the
 * upstream FreeHand transcript format. The catalog covers text that reaches a
 * reader or the model:
 *
 * - the Markdown headers and markers of the editable context document,
 * - the meter line appended after it,
 * - adoption notes, image errors and the managed `$DSH_FREEHAND_CONTEXT`
 *   description.
 *
 * Deliberately language-neutral: the `[freehand meter]` marker, the `@@image`
 * directive, config-validation diagnostics and logger prefixes. They are
 * parseable protocol, not prose.
 *
 * @module @local/dsh-freehand/i18n
 */

/** Language used when a row configures none, and the fallback for every key. */
export const DEFAULT_LANGUAGE = 'en'

/** Languages with a complete catalog, mirroring DSH's built-in locale set. */
export const LANGUAGES = Object.freeze(['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])

/**
 * One flat namespace per language. Keys are shared across every language; a
 * value may reference `{placeholders}` that the translator interpolates.
 */
const CATALOG = Object.freeze({
  en: Object.freeze({
    'doc.user': '## user',
    'doc.assistant': '## assistant',
    'doc.toolResult': '## tool result',
    'doc.toolResultError': '## tool result (error)',
    'doc.toolCall': '[tool call {name}]',
    'doc.empty': '(empty)',
    'doc.image': '[image {name}]',
    'doc.file': '[file {name}]',
    'doc.attached': 'attached',
    'doc.imageNotAttached': '[image not attached: {path} ({reason})]',
    'doc.notImage': 'not a PNG, JPEG, WebP or GIF file',
    'meter.turn': 'turn {turn}',
    'meter.step': 'step {step}',
    'meter.context': 'context ~{used} tokens',
    'meter.contextWindow': 'context ~{used} / {window} tokens',
    'meter.elapsed': 'elapsed {duration}',
    'duration.days': '{days}d {hours}h',
    'duration.hours': '{hours}h {minutes}m',
    'duration.minutes': '{minutes}m {rest}s',
    'duration.seconds': '{rest}s',
    'note.emptyEdit': 'empty edit ignored',
    'note.overLimit': 'edit ignored (over {bytes} bytes)',
    'note.rejected': 'edit rejected',
    'env.description': "Absolute path of this session's editable FreeHand context file.",
  }),
  zh: Object.freeze({
    'doc.user': '## 用户',
    'doc.assistant': '## 助手',
    'doc.toolResult': '## 工具结果',
    'doc.toolResultError': '## 工具结果（出错）',
    'doc.toolCall': '[工具调用 {name}]',
    'doc.empty': '（空）',
    'doc.image': '[图片 {name}]',
    'doc.file': '[文件 {name}]',
    'doc.attached': '已附加',
    'doc.imageNotAttached': '[图片未附加：{path}（{reason}）]',
    'doc.notImage': '不是 PNG、JPEG、WebP 或 GIF 文件',
    'meter.turn': '轮次 {turn}',
    'meter.step': '步骤 {step}',
    'meter.context': '上下文 ~{used} tokens',
    'meter.contextWindow': '上下文 ~{used} / {window} tokens',
    'meter.elapsed': '已用 {duration}',
    'duration.days': '{days}天 {hours}小时',
    'duration.hours': '{hours}小时 {minutes}分',
    'duration.minutes': '{minutes}分 {rest}秒',
    'duration.seconds': '{rest}秒',
    'note.emptyEdit': '已忽略空编辑',
    'note.overLimit': '已忽略编辑（超过 {bytes} 字节）',
    'note.rejected': '编辑被拒绝',
    'env.description': '本会话可编辑 FreeHand context 文件的绝对路径。',
  }),
  ja: Object.freeze({
    'doc.user': '## ユーザー',
    'doc.assistant': '## アシスタント',
    'doc.toolResult': '## ツール結果',
    'doc.toolResultError': '## ツール結果（エラー）',
    'doc.toolCall': '[ツール呼び出し {name}]',
    'doc.empty': '（空）',
    'doc.image': '[画像 {name}]',
    'doc.file': '[ファイル {name}]',
    'doc.attached': '添付済み',
    'doc.imageNotAttached': '[画像を添付できません: {path} ({reason})]',
    'doc.notImage': 'PNG、JPEG、WebP、GIF のいずれでもありません',
    'meter.turn': 'ターン {turn}',
    'meter.step': 'ステップ {step}',
    'meter.context': 'コンテキスト ~{used} トークン',
    'meter.contextWindow': 'コンテキスト ~{used} / {window} トークン',
    'meter.elapsed': '経過 {duration}',
    'duration.days': '{days}日 {hours}時間',
    'duration.hours': '{hours}時間 {minutes}分',
    'duration.minutes': '{minutes}分 {rest}秒',
    'duration.seconds': '{rest}秒',
    'note.emptyEdit': '空の編集は無視されました',
    'note.overLimit': '編集を無視しました（{bytes} バイトを超過）',
    'note.rejected': '編集は拒否されました',
    'env.description': 'このセッションの編集可能な FreeHand コンテキストファイルの絶対パス。',
  }),
  es: Object.freeze({
    'doc.user': '## usuario',
    'doc.assistant': '## asistente',
    'doc.toolResult': '## resultado de herramienta',
    'doc.toolResultError': '## resultado de herramienta (error)',
    'doc.toolCall': '[llamada a herramienta {name}]',
    'doc.empty': '(vacío)',
    'doc.image': '[imagen {name}]',
    'doc.file': '[archivo {name}]',
    'doc.attached': 'adjunto',
    'doc.imageNotAttached': '[imagen no adjuntada: {path} ({reason})]',
    'doc.notImage': 'no es un archivo PNG, JPEG, WebP o GIF',
    'meter.turn': 'turno {turn}',
    'meter.step': 'paso {step}',
    'meter.context': 'contexto ~{used} tokens',
    'meter.contextWindow': 'contexto ~{used} / {window} tokens',
    'meter.elapsed': 'transcurrido {duration}',
    'duration.days': '{days} d {hours} h',
    'duration.hours': '{hours} h {minutes} min',
    'duration.minutes': '{minutes} min {rest} s',
    'duration.seconds': '{rest} s',
    'note.emptyEdit': 'edición vacía ignorada',
    'note.overLimit': 'edición ignorada (supera {bytes} bytes)',
    'note.rejected': 'edición rechazada',
    'env.description': 'Ruta absoluta del archivo de contexto FreeHand editable de esta sesión.',
  }),
  fr: Object.freeze({
    'doc.user': '## utilisateur',
    'doc.assistant': '## assistant',
    'doc.toolResult': '## résultat d’outil',
    'doc.toolResultError': '## résultat d’outil (erreur)',
    'doc.toolCall': '[appel d’outil {name}]',
    'doc.empty': '(vide)',
    'doc.image': '[image {name}]',
    'doc.file': '[fichier {name}]',
    'doc.attached': 'joint',
    'doc.imageNotAttached': '[image non jointe : {path} ({reason})]',
    'doc.notImage': 'n’est pas un fichier PNG, JPEG, WebP ou GIF',
    'meter.turn': 'tour {turn}',
    'meter.step': 'étape {step}',
    'meter.context': 'contexte ~{used} tokens',
    'meter.contextWindow': 'contexte ~{used} / {window} tokens',
    'meter.elapsed': 'écoulé {duration}',
    'duration.days': '{days} j {hours} h',
    'duration.hours': '{hours} h {minutes} min',
    'duration.minutes': '{minutes} min {rest} s',
    'duration.seconds': '{rest} s',
    'note.emptyEdit': 'édition vide ignorée',
    'note.overLimit': 'édition ignorée (plus de {bytes} octets)',
    'note.rejected': 'édition refusée',
    'env.description': 'Chemin absolu du fichier de contexte FreeHand modifiable de cette session.',
  }),
  de: Object.freeze({
    'doc.user': '## Benutzer',
    'doc.assistant': '## Assistent',
    'doc.toolResult': '## Werkzeugergebnis',
    'doc.toolResultError': '## Werkzeugergebnis (Fehler)',
    'doc.toolCall': '[Werkzeugaufruf {name}]',
    'doc.empty': '(leer)',
    'doc.image': '[Bild {name}]',
    'doc.file': '[Datei {name}]',
    'doc.attached': 'angehängt',
    'doc.imageNotAttached': '[Bild nicht angehängt: {path} ({reason})]',
    'doc.notImage': 'keine PNG-, JPEG-, WebP- oder GIF-Datei',
    'meter.turn': 'Runde {turn}',
    'meter.step': 'Schritt {step}',
    'meter.context': 'Kontext ~{used} Tokens',
    'meter.contextWindow': 'Kontext ~{used} / {window} Tokens',
    'meter.elapsed': 'vergangen {duration}',
    'duration.days': '{days} T {hours} Std.',
    'duration.hours': '{hours} Std. {minutes} Min.',
    'duration.minutes': '{minutes} Min. {rest} Sek.',
    'duration.seconds': '{rest} Sek.',
    'note.emptyEdit': 'leere Bearbeitung ignoriert',
    'note.overLimit': 'Bearbeitung ignoriert (über {bytes} Bytes)',
    'note.rejected': 'Bearbeitung abgelehnt',
    'env.description': 'Absoluter Pfad der bearbeitbaren FreeHand-Kontextdatei dieser Sitzung.',
  }),
  ru: Object.freeze({
    'doc.user': '## пользователь',
    'doc.assistant': '## ассистент',
    'doc.toolResult': '## результат инструмента',
    'doc.toolResultError': '## результат инструмента (ошибка)',
    'doc.toolCall': '[вызов инструмента {name}]',
    'doc.empty': '(пусто)',
    'doc.image': '[изображение {name}]',
    'doc.file': '[файл {name}]',
    'doc.attached': 'прикреплено',
    'doc.imageNotAttached': '[изображение не прикреплено: {path} ({reason})]',
    'doc.notImage': 'это не файл PNG, JPEG, WebP или GIF',
    'meter.turn': 'ход {turn}',
    'meter.step': 'шаг {step}',
    'meter.context': 'контекст ~{used} токенов',
    'meter.contextWindow': 'контекст ~{used} / {window} токенов',
    'meter.elapsed': 'прошло {duration}',
    'duration.days': '{days} д {hours} ч',
    'duration.hours': '{hours} ч {minutes} мин',
    'duration.minutes': '{minutes} мин {rest} с',
    'duration.seconds': '{rest} с',
    'note.emptyEdit': 'пустая правка проигнорирована',
    'note.overLimit': 'правка проигнорирована (больше {bytes} байт)',
    'note.rejected': 'правка отклонена',
    'env.description': 'Абсолютный путь к редактируемому файлу контекста FreeHand этой сессии.',
  }),
  pt: Object.freeze({
    'doc.user': '## usuário',
    'doc.assistant': '## assistente',
    'doc.toolResult': '## resultado da ferramenta',
    'doc.toolResultError': '## resultado da ferramenta (erro)',
    'doc.toolCall': '[chamada de ferramenta {name}]',
    'doc.empty': '(vazio)',
    'doc.image': '[imagem {name}]',
    'doc.file': '[arquivo {name}]',
    'doc.attached': 'anexado',
    'doc.imageNotAttached': '[imagem não anexada: {path} ({reason})]',
    'doc.notImage': 'não é um arquivo PNG, JPEG, WebP ou GIF',
    'meter.turn': 'turno {turn}',
    'meter.step': 'etapa {step}',
    'meter.context': 'contexto ~{used} tokens',
    'meter.contextWindow': 'contexto ~{used} / {window} tokens',
    'meter.elapsed': 'decorrido {duration}',
    'duration.days': '{days} d {hours} h',
    'duration.hours': '{hours} h {minutes} min',
    'duration.minutes': '{minutes} min {rest} s',
    'duration.seconds': '{rest} s',
    'note.emptyEdit': 'edição vazia ignorada',
    'note.overLimit': 'edição ignorada (mais de {bytes} bytes)',
    'note.rejected': 'edição rejeitada',
    'env.description': 'Caminho absoluto do arquivo de contexto FreeHand editável desta sessão.',
  }),
})

/**
 * The complete catalog, keyed by language. Exposed for tooling and tests that
 * verify key parity; treat it as read-only.
 */
export const MESSAGES = CATALOG

/**
 * Normalize one BCP 47-style tag to a catalog language.
 *
 * `zh-CN`, `zh_TW` and `ZH` all resolve to `zh`; an absent, malformed or
 * unsupported tag resolves to `undefined` so callers can decide between the
 * default and a diagnostic.
 *
 * @param {unknown} language - the configured or environment tag.
 * @returns {string | undefined} a member of {@link LANGUAGES}.
 */
export function normalizeLanguage(language) {
  if (typeof language !== 'string') return undefined
  const base = language.trim().toLowerCase().replaceAll('_', '-').split('-')[0]
  return LANGUAGES.includes(base) ? base : undefined
}

/** Interpolate `{name}` placeholders, leaving unknown ones untouched. */
function interpolate(template, values) {
  if (values === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key) => (Object.hasOwn(values, key) ? String(values[key]) : match))
}

/**
 * Translate one key.
 *
 * @param {string} language - catalog language or BCP 47 tag; anything
 *   unsupported falls back to {@link DEFAULT_LANGUAGE}.
 * @param {string} key - a catalog key.
 * @param {Record<string, unknown>} [values] - placeholder values.
 * @returns {string} the translated template, the English fallback, or the key
 *   itself when no language defines it.
 */
export function translate(language, key, values) {
  const base = normalizeLanguage(language) ?? DEFAULT_LANGUAGE
  const template = CATALOG[base][key] ?? CATALOG[DEFAULT_LANGUAGE][key]
  return template === undefined ? key : interpolate(template, values)
}

/**
 * Build a translator bound to one language.
 *
 * The returned function also exposes `language`, the resolved catalog id.
 *
 * @param {string} [language] - catalog language or BCP 47 tag.
 * @returns {((key: string, values?: Record<string, unknown>) => string) & { language: string }}
 */
export function createTranslator(language = DEFAULT_LANGUAGE) {
  const base = normalizeLanguage(language) ?? DEFAULT_LANGUAGE
  const translator = (key, values) => translate(base, key, values)
  translator.language = base
  return translator
}
