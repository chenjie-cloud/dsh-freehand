# Example trajectory

English | [中文](README.zh.md)

A two-turn FreeHand session trajectory showing every trace the plugin leaves in a session log: the
preset, the bash-only tool set, the FreeHand system prompt, tool results carrying the meter, and one
**context adoption** (the model rewrites the document → the whole conversation surface is replaced by
a single `user/message`).

| File | Contents |
|---|---|
| `trajectory.jsonl` | The session log, one event per line, in the same format as `~/.dsh/sessions/<project>/<session>/session.v4.jsonl` |
| `context.md` | The `.freehand/<session>/context.md` document after that adoption (including its meter line) |

The trajectory is a trimmed and anonymized copy of a real FreeHand session log from this machine: the
working directory became `/home/dev/notes-app`, ids and timestamps were rearranged, provider-private
`replayState` fields were dropped, and the order and shape of the events were kept. The model's
context rewrite in turn two is written by hand, because no local session ever triggered an adoption;
its event shape comes from `adoptDocument()` in `index.js`.

## Event map

| seq | Event | What to look at |
|---|---|---|
| — | `session` | The first line is the session header and carries **no `seq`**; its `agentPreset` is the creation-time default `standard` |
| 3 | `agent-preset/selected` | The `freehand` preset chosen in the Web UI; the header's preset is not authoritative afterwards |
| 6 | `system/message` | The FreeHand prompt with `{{freehand_context}}` already resolved to **that session's real absolute path** |
| 9 | `request/header` | `tools` contains `bash` and nothing else |
| 13 | `tool/result` | The second text block is the meter line the framework appends |
| 29 | `user/message` + `surfaceOp.replace` | The adoption: `sourceEventSeqs` names the 8 shadowed nodes, and the body is the two lines the model wrote |

The relationship between `surfaceOp.replace` and `sourceEventSeqs` is the most important part of this
file: a replacement **shadows the current surface by position** (the same mechanism as a compaction
checkpoint), and the shadowed events stay in the log, so resume and replay stay truthful.

## Usage

```bash
# Human-readable report plus assertions (preset / prompt / tool set)
node scripts/inspect-session.mjs --session examples/freehand-session/trajectory.jsonl --check

# Machine-readable
node scripts/inspect-session.mjs --session examples/freehand-session/trajectory.jsonl --json
```

Output (the path on the `context` line is fictional in the example, so it reports `missing` — that is
expected):

```
session   session-7c3e0a52-1f4b-4d39-9c88-0b6d2e5a1f47
cwd       /home/dev/notes-app
preset    freehand
events    36 (assistant messages 4)
prompt    FreeHand: You are a coding agent. You run inside a minimal framework: …
tools     bash
calls     bash×2
replaces  1
          seq 29: shadowed 8 nodes, adopted 130 bytes
context   /home/dev/notes-app/.freehand/session-7c3e0a52-…/context.md (missing — no adoption yet, or another cwd)

freehand check ok
```

`test/example-trajectory.test.mjs` parses this file and replays it through a real `dsh-session` to
confirm the replacement range, the adopted document and the meter line; `npm test` runs it.

## Differences from a real session

- Event `seq` values in the log file start at 0, while `dsh-session` counts the header line as entry 0
  in memory, so replayed in-memory seqs are the file's seqs plus one; the test aligns on that offset.
- Timestamps are compressed into a few dozen seconds from `2025-01-01T00:00:00Z`, which is what the
  meter's `elapsed` is computed from.
- The assistant `reasoning` text is a short readable stand-in, not the model's original reasoning.
