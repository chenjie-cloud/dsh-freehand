# FreeHand harness for DSH

English | [中文](README.zh.md)

Repository: https://github.com/chenjie-cloud/dsh-freehand

The core ideas of [microsoft/FreeHand](https://github.com/microsoft/FreeHand) ported to a DSH bundle:
**one bash tool + a very short runtime description + a context the model edits itself**.

After installing, pick **FreeHand** in the **agent preset selector when creating a session**;
other presets are untouched.

To install, clone this repository and select the directory in DSH under **Plugins → Add plugin**,
or point `plugin_manager install_bundle` at the repository root (`package.json` lives there).
The preset depends on the `agent-preset-registry` mounted by the Web side, so it only shows up in
Web/Desktop profiles; headless/ACP profiles have no preset selector and are not changed by this bundle.

## What it does

- **Bash only**: the preset mounts just `bash`, and the plugin hides host-level tools with
  `ctx.tools.restrict()`, so the model sees exactly one tool.
- **The FreeHand prompt**: `persona` takes over the system prompt with `complete: true` (about 200
  words) and injects no runtime context.
- **An editable context**: the messages visible in the session are mirrored to
  `<cwd>/.freehand/<session>/context.md`. The `{{freehand_context}}` token in the prompt
  **resolves to that session's real absolute path on every render** (the same path also reaches
  bash as `$DSH_FREEHAND_CONTEXT`). When the model edits the file with bash, the plugin replaces
  the whole conversation surface before the next model request with one
  `user/message` + `surfaceOp.replace` carrying the edited document — that is, *your version is
  what gets sent next*.
- **A meter**: every **bash result ends with** a `[freehand meter] turn … · context … · elapsed …`
  line, and the context file ends with one too (labels follow `language`; the `[freehand meter]`
  prefix does not). Usage is deliberately kept out of the prompt: changing the system prefix on
  every request would break the prefix cache. On the tail of a tool result, the model sees the
  latest numbers before deciding what to do next.
- **Works on turn one**: the Web UI creates a session with the default preset first and switches to
  the selected one afterwards, so `agent/created` fires earlier. The plugin finishes tool
  restriction and path setup on `agent-preset/selected` (recomposition done, before the first
  turn), so **turn one** already gets the real path and bash as the only tool.
- **Images**: write a line `@@image <path>` into the context file and the next request attaches that
  image as an image block.

## Internationalization (i18n)

Both the plugin metadata and the runtime text are localized; **English is the default language and
the fallback for every missing entry**:

- **Display text**: `locale/*.json` covers the 8 languages built into DSH (`en`, `zh`, `ja`, `es`,
  `fr`, `de`, `ru`, `pt`); `en.json` is the discovery entry. A missing file or field falls back per
  field (title → `package.json`'s `name`, description → `package.json`'s `description`).
- **Runtime text**: chosen by the `language` config, `en` by default. BCP 47 tags such as `zh-CN`
  or `pt_BR` are accepted (the primary language is used); unsupported languages fail at load time
  with a config error instead of silently mixing. `i18n.js` ships a complete word list per
  language, covering the context document headers and markers, the meter line, adoption notes,
  image errors, and the `$DSH_FREEHAND_CONTEXT` description.
- **Deliberately English** (parsable protocol or diagnostics rather than prose): the
  `[freehand meter]` prefix, the `@@image` directive, config validation errors, log prefixes; the
  system prompt belongs to the persona in `cordis.patch.yml` and stays English as well.

```yaml
language: zh   # en when omitted; affects the context document, the meter and the variable description
```

## Testing

### 1. Automated tests (no model needed)

```bash
npm test
```

- `test/context-adoption.test.mjs`: uses the real `dsh-session` to verify that "edit the document →
  one replace event → the next `deriveMessages()` is exactly the edited content", including a second
  edit, an empty edit, and the size limit.
- `test/plugin-wiring.test.mjs`: uses a fake Cordis context to verify the tool restriction
  arguments, per-agent resolution of `{{freehand_context}}` and `$DSH_FREEHAND_CONTEXT`, the meter
  on bash results, pre-step adoption, and that an event-driven refresh does not overwrite an
  unadopted edit.
- `test/i18n.test.mjs`: verifies the English default and fallback, BCP 47 normalization, identical
  keys and placeholders across all 8 languages, localized document/meter/notes per `language`, the
  unchanged `[freehand meter]` prefix, and the publishing declarations in `locale/*.json` and
  `package.json`.
- `test/example-trajectory.test.mjs`: parses `examples/freehand-session/trajectory.jsonl`, replays
  it through the real `dsh-session`, checks the tool set, the adoption range (`sourceEventSeqs`
  against the surface nodes) and that the adopted document matches the meter and `context.md`, then
  runs `inspect-session.mjs --check`.

### 2. A real session (GUI)

1. In the Web UI, **create a session** and choose the **FreeHand** agent preset.
2. Send an instruction that triggers a context edit, for example:

   > Run `echo $DSH_FREEHAND_CONTEXT` and `cat` it; then rewrite that file down to two lines: the
   > task and the next step; finally create `proof.txt` containing `done`.

3. Watch three things:
   - the tool card shows only `bash` (no read/write/edit);
   - `.freehand/<session-id>/context.md` appears in the workspace;
   - after the model rewrites the file, the next request uses the edited document (the session gains
     an "adopted context" user message that replaces the history).

### 3. Inspecting a session log

```bash
node scripts/inspect-session.mjs --cwd .        # human-readable report
node scripts/inspect-session.mjs --cwd . --json # machine-readable
node scripts/inspect-session.mjs --cwd . --check
```

`--check` exits with code 1 when the preset is not `freehand`, the prompt is not FreeHand's, or the
tool set is not bash-only. `--session` also accepts `examples/freehand-session/trajectory.jsonl` — the
repository ships a two-turn example trajectory so you can compare log shapes without running a real
session (see "Example trajectory" below). In the report, `replaces` counts context adoptions and
`context` points at the mirrored file; session logs are zstd multi-frame files appended event by
event, and the script decodes them frame by frame.

> You can also read raw events in DSH's own Session inspector panel (`experimental-inspector`).

### 4. Example trajectory

`examples/freehand-session/` holds a trimmed session trajectory: `trajectory.jsonl` (the log itself,
one event per line) and `context.md` (the document mirrored after an adoption). It shows the preset
selection, the bash-only tool set, the FreeHand prompt, tool results carrying the meter, and one
`surfaceOp.replace` adoption — `sourceEventSeqs` lists the 8 shadowed nodes and the body is the
two-line document the model wrote.

```bash
node scripts/inspect-session.mjs --session examples/freehand-session/trajectory.jsonl --check
```

The per-event walkthrough lives in `examples/freehand-session/README.md`.

## Differences from FreeHand

- Upstream transcripts are provider-native item JSON; here it is a readable Markdown document, and
  after an adoption the whole context becomes **one user message** (a DSH surface replacement can
  only land one message at a time — the same mechanism as a compaction checkpoint).
- Empty edits are ignored (the context cannot be emptied to zero messages).
- No cost figures; the meter reports turn/step, context tokens and elapsed time.
- Upstream only has English transcripts; here the document headers and the meter follow `language`,
  but the default stays English to keep the same section structure as upstream.

## Files

| File | Purpose |
|---|---|
| `cordis.patch.yml` | Inserts the `preset-freehand` preset (persona + tool-bash + this plugin) |
| `index.js` | Context mirroring, edit adoption, tool restriction, `$DSH_FREEHAND_CONTEXT` |
| `i18n.js` | Runtime word lists, BCP 47 normalization, `createTranslator` (English default + fallback) |
| `locale/*.json` | Plugin Manager display text: `en`, `zh`, `ja`, `es`, `fr`, `de`, `ru`, `pt` |
| `icon.svg` | Plugin icon |
| `test/` | Verification scripts (`npm test`) |
| `examples/freehand-session/` | Example trajectory (`trajectory.jsonl` + the adopted `context.md` + a per-event walkthrough) |
| `README.md`, `README.zh.md` | This document (English default) and its Chinese version |
| `LICENSE`, `THIRD_PARTY_NOTICES.md` | MIT license and upstream FreeHand attribution |

## Configuration (the `freehand-context` row)

```yaml
- id: freehand-context
  name: '@local/dsh-freehand'
  config:
    allowTools: [bash]        # keep only these inherited tools; [] disables the restriction
    transcriptDir: .freehand  # mirror directory inside the session working directory
    meter: true               # append a meter line to the document and to every bash result
    language: en              # runtime text language; en by default
```

`maxContextBytes` (2 MiB by default) and `maxImages` (8 by default) are configurable too.

## Limitations

- Only sessions that enable the preset are affected.
- Edits must happen inside the session working directory (the bash sandbox's workspace-write
  scope); `.freehand/` gets its own `.gitignore` with `*` so it never pollutes git status.
- Existing sessions keep the preset and plugin version they started with; after changing plugin code,
  restart DSH and create a new session to verify.
- The preset's `agentPreset` is recorded in the session header, so fork/resume keep the same preset.
