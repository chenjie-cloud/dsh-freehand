# 示例轨迹（trajectory）

[English](README.md) | 中文

一个两轮的 FreeHand 会话轨迹，展示插件在会话日志里留下的全部关键痕迹：
预设、只有 `bash` 的工具集、FreeHand 系统提示词、带 meter 的工具结果，
以及一次 **context 采纳**（模型改写文档 → 整段对话表面被一条 `user/message` 替换）。

| 文件 | 内容 |
|---|---|
| `trajectory.jsonl` | 会话日志（每行一个事件），格式与 `~/.dsh/sessions/<project>/<session>/session.v4.jsonl` 一致 |
| `context.md` | 采纳后 `.freehand/<session>/context.md` 的那份文档（含 meter 行） |

轨迹来自对本机真实 FreeHand 会话日志的裁剪与匿名化：工作目录换成 `/home/dev/notes-app`，
id 与时间戳重排，provider 私有的 `replayState` 字段去掉，事件顺序与字段形状保持原样。
第二轮里模型改写 context 的那一步是补写的，因为本地真实会话没有触发过采纳；
它的事件形状取自 `index.js` 的 `adoptDocument()`。

## 事件地图

| seq | 事件 | 看点 |
|---|---|---|
| — | `session` | 首行是会话头，**不带 `seq`**；`agentPreset` 是创建时的默认值 `standard` |
| 3 | `agent-preset/selected` | Web UI 选中的 `freehand`；此后 header 里的预设不再是权威 |
| 6 | `system/message` | FreeHand 提示词，`{{freehand_context}}` 已解析成**该会话的真实绝对路径** |
| 9 | `request/header` | `tools` 里只有 `bash` |
| 13 | `tool/result` | 第二个 text block 是框架追加的 meter 行 |
| 29 | `user/message` + `surfaceOp.replace` | 采纳：`sourceEventSeqs` 列出被遮住的 8 个节点，正文是模型写的那两行 |

`surfaceOp.replace` 与 `sourceEventSeqs` 的关系是这份文件最值得注意的一点：
替换是**按位置**遮住当前表面（和 compaction checkpoint 同一个机制），
被遮住的事件仍然留在日志里，所以 resume 与 replay 不会失真。

## 用法

```bash
# 人类可读报告 + 断言（预设 / 提示词 / 工具集）
node scripts/inspect-session.mjs --session examples/freehand-session/trajectory.jsonl --check

# 机器可读
node scripts/inspect-session.mjs --session examples/freehand-session/trajectory.jsonl --json
```

输出（`context` 那行指向的路径在示例里是虚构的，所以报 `missing`，这是预期的）：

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

`test/example-trajectory.test.mjs` 会解析这份文件，并用真实的 `dsh-session` 重放，
确认表面替换的范围、采纳文档和 meter 行都对得上；`npm test` 里包含它。

## 与真实会话的差异

- 日志文件里事件的 `seq` 从 0 开始，`dsh-session` 在内存里把首行的会话头算作 0，
  所以重放时内存 seq 比文件 seq 大 1；测试按这个偏移对齐。
- 时间戳统一压到 `2025-01-01T00:00:00Z` 起的几十秒内，meter 的 `elapsed` 据此计算。
- 助手消息里的 `reasoning` 文本是为了可读性保留的短句，不是模型的原始思维链。
