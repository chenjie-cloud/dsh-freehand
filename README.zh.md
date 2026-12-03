# FreeHand harness for DSH

[English](README.md) | 中文

仓库：https://github.com/chenjie-cloud/dsh-freehand

把 [microsoft/FreeHand](https://github.com/microsoft/FreeHand) 的核心思想移植为一个 DSH bundle：
**一个 bash 工具 + 一段很短的运行时描述 + 由模型自己编辑的 context**。

安装后，在 **新建会话的 agent 预设选择器** 里选择 **FreeHand**；其它预设不受影响。

安装方式：克隆本仓库后，在 DSH 的 **Plugins → Add plugin** 里选择该目录；或直接
`plugin_manager install_bundle` 指向仓库根目录（`package.json` 在根目录）。
预设依赖 Web 侧挂载的 `agent-preset-registry`，因此只在 Web/Desktop profile 中出现；
headless/ACP 之类的 profile 没有预设选择，不会被这个 bundle 改变。

## 它做了什么

- **只有 bash**：预设里只挂载 `bash`，插件再用 `ctx.tools.restrict()` 把 Host 级工具遮掉，
  模型看到的工具列表只有一项。
- **FreeHand 提示词**：`persona` 以 `complete: true` 接管 system prompt，约 200 词，
  不注入运行时上下文。
- **可编辑 context**：会话中可见的消息会镜像到
  `<cwd>/.freehand/<session>/context.md`。提示词里的 `{{freehand_context}}`
  **在每次渲染时解析成该会话的真实绝对路径**（同时保留
  `$DSH_FREEHAND_CONTEXT` 给 bash 用）。模型用 bash 编辑该文件后，下一次模型
  请求前，插件会用一个 `user/message` + `surfaceOp.replace` 把整段对话表面替换成
  编辑后的文档——也就是“你改的版本就是下一次发出去的上下文”。
- **meter**：每个 **bash 结果末尾**追加一行 `[freehand meter] turn … · context … · elapsed …`，
  context 文件末尾也会写一份（标签随 `language` 本地化，`[freehand meter]` 前缀不变）。
  提示词里不会塞动态用量：那会让每个请求的 system 前缀都变，破坏 prefix cache；
  放在工具结果尾巴上，模型在决定下一步之前就能看到最新用量。
- **第一轮就生效**：Web UI 会先按默认预设创建会话、再切到所选预设，`agent/created`
  发生在前。插件在 `agent-preset/selected`（重新组合完成、第一轮之前）完成工具限制
  和路径状态初始化，所以**第一轮** prompt 里就是真实路径，工具也只有 bash。
- **图片**：在 context 文件里写一行 `@@image <path>`，下一次请求会把该图片作为 image block 附上。

## 多语言（i18n）

插件文案和运行期文本都支持多语言，**英文是默认语言，也是所有缺失条目的回退**：

- **展示文案**：`locale/*.json` 覆盖 DSH 内置的 8 种语言（`en`、`zh`、`ja`、`es`、
  `fr`、`de`、`ru`、`pt`），`en.json` 是发现入口。某个语言缺文件或字段时按字段回退
  （标题 → `package.json` 的 `name`，描述 → `package.json` 的 `description`）。
- **运行期文本**：由 `language` 配置决定，默认 `en`；接受 `zh-CN`、`pt_BR` 这类
  BCP 47 标签（只取主语言），不支持的语言在加载时直接报配置错误，不会静默混用。
  `i18n.js` 为每种语言提供完整词表，覆盖 context 文档的标题与标记、meter 行、
  采纳笔记、图片错误信息，以及 `$DSH_FREEHAND_CONTEXT` 的描述。
- **刻意保持英文的部分**（这些是可解析的协议或诊断，不是文案）：
  `[freehand meter]` 前缀、`@@image` 指令、配置校验错误、日志前缀；
  系统提示词由 `cordis.patch.yml` 的 persona 拥有，同样保持英文。

```yaml
language: zh   # 省略时为 en；影响 context 文档、meter 与变量描述
```

## 测试

### 1. 自动化测试（不需要模型）

```bash
npm test
```

- `test/context-adoption.test.mjs`：用真实 `dsh-session` 验证“编辑文档 → 一条 replace 事件 → 下一次 `deriveMessages()` 恰好是编辑后的内容”，含二次编辑、空编辑、超限。
- `test/plugin-wiring.test.mjs`：用假 Cordis context 验证工具限制参数、`{{freehand_context}}` 与 `$DSH_FREEHAND_CONTEXT` 按 agent 解析、bash 结果携带 meter、pre-step 采纳、事件刷新不覆盖未采纳编辑。
- `test/i18n.test.mjs`：验证英文默认与回退、BCP 47 归一化、8 种语言词表键与占位符一致、文档/meter/笔记随 `language` 本地化、`[freehand meter]` 前缀不变，以及 `locale/*.json` 与 `package.json` 的发布声明。
- `test/example-trajectory.test.mjs`：解析 `examples/freehand-session/trajectory.jsonl`，用真实 `dsh-session` 重放，验证工具集、采纳范围（`sourceEventSeqs` 与表面节点一致）、采纳文档与 meter/`context.md` 对得上，并跑一遍 `inspect-session.mjs --check`。

### 2. 真实会话（GUI）

1. 在 Web UI **新建会话**，agent 预设选择 **FreeHand**。
2. 发一条会触发 context 编辑的指令，例如：

   > 先运行 `echo $DSH_FREEHAND_CONTEXT` 并 `cat` 它；然后把该文件改写成只保留两行：任务和下一步；最后创建一个 `proof.txt`，内容写 `done`。

3. 观察三点：
   - 工具卡片里只有 `bash`（没有 read/write/edit 等）；
   - 工作区出现 `.freehand/<session-id>/context.md`；
   - 模型改完文件后，下一次请求使用的是编辑后的文档（会话里会出现一条“被采纳的 context”用户消息，历史被它替换）。

### 3. 检查会话日志

```bash
node scripts/inspect-session.mjs --cwd .        # 人类可读报告
node scripts/inspect-session.mjs --cwd . --json # 机器可读
node scripts/inspect-session.mjs --cwd . --check
```

`--check` 在预设不是 `freehand`、提示词不是 FreeHand、工具集不是仅 `bash` 时退出码为 1。
`--session` 也可以直接指向 `examples/freehand-session/trajectory.jsonl`——仓库里带了一份两轮的示例轨迹，
用来在没跑过真实会话时对照日志长相（见下方“示例轨迹”）。
报告里 `replaces` 是 context 采纳次数，`context` 指向镜像文件；会话日志是逐事件追加的 zstd 多帧文件，脚本会逐帧解码。

> 也可以用 DSH 自带的 Session inspector 面板（已安装 `experimental-inspector`）查看原始事件。

### 4. 示例轨迹

`examples/freehand-session/` 是一份裁剪过的会话轨迹：`trajectory.jsonl`（日志本体，每行一个事件）
与 `context.md`（采纳后镜像出来的文档）。它展示预设选择、只有 `bash` 的工具集、FreeHand 提示词、
带 meter 的工具结果，以及一次 `surfaceOp.replace` 采纳——`sourceEventSeqs` 列出被遮住的 8 个节点，
正文是模型改写后的两行文档。

```bash
node scripts/inspect-session.mjs --session examples/freehand-session/trajectory.jsonl --check
```

逐事件的说明见 `examples/freehand-session/README.zh.md`（英文版是同目录的 `README.md`）。

## 与 FreeHand 的差异

- FreeHand 的 transcript 是 provider 原生 items 的 JSON；这里用可读的 Markdown 文档，
  采纳编辑后整段上下文会变成**一条 user 消息**（DSH 的 surface 替换一次只能落一条消息，
  与 compaction checkpoint 相同的机制）。
- 空文件编辑会被忽略（无法把上下文清成 0 条消息）。
- 没有成本（cost）数字；meter 里给 turn/step、context token 和已用时间。
- 上游 FreeHand 只有英文 transcript；这里的文档标题与 meter 可按 `language` 本地化，
  但默认仍是英文，以保持与上游一致的 section 结构。

## 文件

| 文件 | 作用 |
|---|---|
| `cordis.patch.yml` | 插入 `preset-freehand` 预设（persona + tool-bash + 本插件） |
| `index.js` | context 镜像、采纳编辑、工具限制、`$DSH_FREEHAND_CONTEXT` |
| `i18n.js` | 运行期词表、BCP 47 归一化、`createTranslator`（英文默认 + 回退） |
| `locale/*.json` | Plugin Manager 展示文案：`en`、`zh`、`ja`、`es`、`fr`、`de`、`ru`、`pt` |
| `icon.svg` | 插件图标 |
| `test/` | 验证脚本（`npm test`） |
| `examples/freehand-session/` | 示例轨迹（`trajectory.jsonl` + 采纳后的 `context.md` + 逐事件说明） |
| `README.md`, `README.zh.md` | 英文文档（默认）与本文 |
| `LICENSE`, `THIRD_PARTY_NOTICES.md` | MIT 许可与上游 FreeHand 归属声明 |

## 配置（`freehand-context` 行）

```yaml
- id: freehand-context
  name: '@local/dsh-freehand'
  config:
    allowTools: [bash]        # 只保留这些继承工具；[] 表示不做限制
    transcriptDir: .freehand  # 会话工作目录下的镜像目录
    meter: true               # 在文档和每个 bash 结果末尾追加 meter 行
    language: en              # 运行期文本语言；默认 en
```

`maxContextBytes`（默认 2 MiB）和 `maxImages`（默认 8）也可配置。

## 限制

- 仅在启用该预设的会话中生效。
- 编辑器写入必须发生在会话工作目录内（bash 沙箱的 workspace-write 范围）；
  `.freehand/` 会自动写入一个 `*` 的 `.gitignore`，避免污染 git 状态。
- 已有会话保留启动时的预设与插件版本；改了插件代码后需要重启 DSH，再新建会话验证。
- 预设的 `agentPreset` 记录在会话 header 里，fork/resume 会沿用同一份预设。
