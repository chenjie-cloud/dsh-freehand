# FreeHand harness for DSH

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
  `$DSH_FREEHAND_CONTEXT`（`<cwd>/.freehand/<session>/context.md`）。
  模型用 bash 编辑该文件后，下一次模型请求前，插件会用一个
  `user/message` + `surfaceOp.replace` 把整段对话表面替换成编辑后的文档——
  也就是“你改的版本就是下一次发出去的上下文”。
- **meter**：每次写文件时在末尾附一行 `[freehand meter] turn … · context … · elapsed …`。
- **图片**：在 context 文件里写一行 `@@image <path>`，下一次请求会把该图片作为 image block 附上。

## 测试

### 1. 自动化测试（不需要模型）

```bash
npm test
```

- `test/context-adoption.test.mjs`：用真实 `dsh-session` 验证“编辑文档 → 一条 replace 事件 → 下一次 `deriveMessages()` 恰好是编辑后的内容”，含二次编辑、空编辑、超限。
- `test/plugin-wiring.test.mjs`：用假 Cordis context 验证工具限制参数、`$DSH_FREEHAND_CONTEXT` 按 agent 解析、pre-step 采纳、事件刷新不覆盖未采纳编辑。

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
报告里 `replaces` 是 context 采纳次数，`context` 指向镜像文件；会话日志是逐事件追加的 zstd 多帧文件，脚本会逐帧解码。

> 也可以用 DSH 自带的 Session inspector 面板（已安装 `experimental-inspector`）查看原始事件。

## 与 FreeHand 的差异

- FreeHand 的 transcript 是 provider 原生 items 的 JSON；这里用可读的 Markdown 文档，
  采纳编辑后整段上下文会变成**一条 user 消息**（DSH 的 surface 替换一次只能落一条消息，
  与 compaction checkpoint 相同的机制）。
- 空文件编辑会被忽略（无法把上下文清成 0 条消息）。
- 没有成本（cost）数字；meter 里给 turn/step、context token 和已用时间。

## 文件

| 文件 | 作用 |
|---|---|
| `cordis.patch.yml` | 插入 `preset-freehand` 预设（persona + tool-bash + 本插件） |
| `index.js` | context 镜像、采纳编辑、工具限制、`$DSH_FREEHAND_CONTEXT` |
| `locale/en.json`, `locale/zh.json` | Plugin Manager 展示文案 |
| `icon.svg` | 插件图标 |
| `test/` | 验证脚本（`npm test`） |
| `LICENSE`, `THIRD_PARTY_NOTICES.md` | MIT 许可与上游 FreeHand 归属声明 |

## 配置（`freehand-context` 行）

```yaml
- id: freehand-context
  name: '@local/dsh-freehand'
  config:
    allowTools: [bash]        # 只保留这些继承工具；[] 表示不做限制
    transcriptDir: .freehand  # 会话工作目录下的镜像目录
    meter: true
```

`maxContextBytes`（默认 2 MiB）和 `maxImages`（默认 8）也可配置。

## 限制

- 仅在启用该预设的会话中生效。
- 编辑器写入必须发生在会话工作目录内（bash 沙箱的 workspace-write 范围）；
  `.freehand/` 会自动写入一个 `*` 的 `.gitignore`，避免污染 git 状态。
- 已有会话保留启动时的预设与插件版本；改了插件代码后需要重启 DSH，再新建会话验证。
- 预设的 `agentPreset` 记录在会话 header 里，fork/resume 会沿用同一份预设。
