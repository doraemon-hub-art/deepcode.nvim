# 架构

deepcode.nvim 是一个 Neovim 插件，将 AI 编码助手带入你的编辑器。
它复用了 [deepcode-cli](https://github.com/lessweb/deepcode-cli) 的工具执行核心
（特别是 `edit` 和 `write` handler 以及我们添加的自定义确认 hook），
同时自己管理 LLM 交互循环，而不是通过 CLI 的 SessionManager。

## 项目结构

```
deepcode.nvim/
├── plugin/
│   └── deepcode.lua              # Neovim 入口 — 注册 :DeepCode 等命令
│
├── lua/deepcode/
│   ├── init.lua                  # 主模块 — setup、toggle、ask、stop
│   ├── rpc.lua                   # stdio JSON-RPC 客户端，与 Node 进程通信
│   └── ui/
│       └── init.lua              # 浮动窗口聊天 UI 和 diff 确认对话框
│
├── node/
│   ├── package.json              # 依赖（deepcode-cli fork、openai、tsx 等）
│   ├── tsconfig.json             # TypeScript 配置
│   └── src/
│       ├── server.ts             # stdio JSON-RPC 服务 — 核心 Agent 循环
│       └── env.d.ts              # deepcode-cli 模块的类型声明
│
└── docs/
    └── architecture.md           # 本文档
```

## 两个仓库

本插件依赖 deepcode-cli 的一个 **fork**，该 fork 只添加了一个 hook：

| 仓库 | 用途 | 改动 |
|---|---|---|
| `github.com/doraemon-hub-art/deepcode-cli` | 带 `onConfirmFileMutation` hook 的 fork | 3 个文件 +31 行 |
| `github.com/doraemon-hub-art/deepcode.nvim` | Neovim 插件 — 本仓库 | 完整插件 |

### Fork: `onConfirmFileMutation`

在 `deepcode-cli/src/tools/executor.ts` 中，向 `ToolExecutionContext` 新增了一个可选 hook：

```typescript
export type ToolExecutionContext = {
  // ...已有字段...
  onConfirmFileMutation?: (
    filePath: string,
    oldContent: string | null,
    newContent: string,
    diffPreview: string | null
  ) => Promise<boolean>;
};
```

`edit-handler.ts` 和 `write-handler.ts` 在写入磁盘前都会调用这个 hook。
如果 hook 返回 `false`，则放弃修改并向 LLM 返回错误结果。
当 hook 不存在时（CLI 使用场景），行为与原来完全一致。

## 数据流

```
  Neovim
    │ :DeepCode "帮我重构这个函数"
    │
    ▼
  lua/deepcode/rpc.lua
    │ 通过 stdin 发送 JSON: {"type":"prompt","text":"..."}
    │
    ▼
  node/src/server.ts  (stdio JSON-RPC 服务)
    │
    │  ┌──────────────────────────────────────────────────────┐
    │  │  processPrompt(text)                                 │
    │  │                                                      │
    │  │  for 每轮 LLM 循环:                                   │
    │  │   1. openai.chat.completions.create({stream:true})   │
    │  │   2. 收集 content、reasoning、tool_calls              │
    │  │   3. 将 content_delta 实时发送给 Neovim               │
    │  │   4. 如果没有 tool_calls → 结束                       │
    │  │   5. 执行每个 tool call:                              │
    │  │      ├─ read   → handleReadTool()                    │
    │  │      ├─ bash   → handleBashTool()                    │
    │  │      ├─ edit   → handleEditTool(                     │
    │  │      │              { onConfirmFileMutation } )      │
    │  │      ├─ write  → handleWriteTool(                    │
    │  │      │              { onConfirmFileMutation } )      │
    │  │      ├─ AskUserQuestion → handleAskUserQuestion()    │
    │  │      ├─ UpdatePlan      → handleUpdatePlanTool()     │
    │  │      └─ WebSearch       → handleWebSearchTool()      │
    │  │   6. 将结果放回 messages                              │
    │  │   7. 进入下一轮循环                                    │
    │  └──────────────────────────────────────────────────────┘
    │
    │  当 edit/write 触发 onConfirmFileMutation 时:
    │    ├─ 发送 {"type":"confirm_mutation","diff_preview":...}
    │    ├─ 等待 {"type":"mutation_response","accepted":bool}
    │    └─ 将 true/false 返回给 handler
    │
    ▼
  lua/deepcode/ui/init.lua
    │ 在浮动窗口中渲染 content_delta
    │ 显示确认/拒绝对话框
    │
    ▼
  用户阅读输出，做出决策
```

## Agent 循环（processPrompt）

核心 Agent 循环位于 `node/src/server.ts`：

```
loadSettings()          → 读取 ~/.deepcode/settings.json（API key、model 等）

processPrompt(text):
  messages = [system_prompt, user_prompt]

  loop（最多 50 轮）:
    1. 调用: openai.chat.completions.create({stream:true, tools})
    2. 流式遍历:
       - 收集 content、reasoning_content、tool_calls delta
       - 实时发送 content_delta 给 Neovim
    3. 构建 assistant 消息（包含 reasoning_content，DeepSeek 兼容需要）
    4. 如果没有 tool_calls → 发送 content_done，退出
    5. 对每个 tool_call:
       a. 分发给对应的 handler
       b. handler 在真实文件系统上执行读/写/命令
       c. 对于 edit/write: onConfirmFileMutation 可能暂停等待用户输入
       d. 将 tool 结果推回 messages
    6. 进入下一轮循环
```

关键设计决策：

- **`setTimeout(() => processPrompt(), 0)`** — 通过 setTimeout 将 prompt 处理调出 stdin `data` 回调，
  防止流式迭代和 stdin 读取之间的异步死锁。
- **`reasoning_content` 往返** — DeepSeek 的思考模式要求后续请求中携带 assistant 的
  `reasoning_content`。在处理流式响应时收集它，并包含在下一轮循环的 assistant 消息中。
- **不使用 SessionManager** — 与 deepcode-cli 不同，本服务不使用 CLI 的 `SessionManager`。
  它自己管理消息数组和工具执行循环，从而完全控制在工具调用之间暂停等待用户确认。

## 通信协议

Lua 客户端和 Node 服务端通过 stdin/stdout 使用换行符分隔的 JSON 通信
（每行一个 JSON 对象）。

### 消息: Lua → Node

```typescript
// 提交提示词
{ "type": "prompt", "text": "重构这个函数" }

// 中断当前响应
{ "type": "interrupt" }

// 回复文件变更确认
{ "type": "mutation_response", "file_path": "/path/to/file", "accepted": true }
```

### 消息: Node → Lua

```typescript
// 服务就绪
{ "type": "status", "status": "ready", "has_key": true }

// 流式内容块
{ "type": "content_delta", "content": "这个函数" }

// AI 推理（思考）内容
{ "type": "reasoning", "content": "我需要先读取文件..." }

// 流式传输完成
{ "type": "content_done" }

// 工具调用开始
{ "type": "tool_start", "name": "read" }

// 工具调用完成
{ "type": "tool_result", "name": "read", "ok": true, "error": null }

// LLM 循环迭代计数
{ "type": "llm_loop", "iteration": 3 }

// 请求用户确认文件变更
{ "type": "confirm_mutation", "file_path": "/path/to/file", "diff_preview": "--- a/...\n+++ b/..." }

// 错误
{ "type": "error", "message": "API key 未配置" }
```

## 工具 Handlers

所有 tool handler 都直接从 fork 的 deepcode-cli 中导入。
服务端提供了一个最小化的 `ToolExecutionContext`，只包含 handler 实际需要的字段：

| Handler | 来源 | 用途 |
|---|---|---|
| `handleBashTool` | `deepcode-cli/src/tools/bash-handler.ts` | 执行 shell 命令 |
| `handleReadTool` | `deepcode-cli/src/tools/read-handler.ts` | 读取文件（文本、图片、PDF、notebook） |
| `handleWriteTool` | `deepcode-cli/src/tools/write-handler.ts` | 写入/创建文件 |
| `handleEditTool` | `deepcode-cli/src/tools/edit-handler.ts` | 带模糊匹配的范围字符串替换 |
| `handleAskUserQuestionTool` | `deepcode-cli/src/tools/ask-user-question-handler.ts` | 向用户提问 |
| `handleUpdatePlanTool` | `deepcode-cli/src/tools/update-plan-handler.ts` | 更新任务计划显示 |
| `handleWebSearchTool` | `deepcode-cli/src/tools/web-search-handler.ts` | 通过自然语言查询进行网页搜索 |

`onConfirmFileMutation` hook 被传递给 edit 和 write handler，使它们在写入磁盘前暂停，
让 Neovim UI 显示 diff 预览并等待用户批准。

## 关键概念

### AI Agent 循环

该系统实现了 **ReAct**（Reason + Act，推理 + 行动）模式：

1. **推理** — LLM 分析用户请求并决定做什么
2. **行动** — 它发出 `tool_calls` 来读取文件、运行命令或编辑代码
3. **观察** — 工具结果被反馈回对话
4. **重复** — LLM 检查结果，可能调用更多工具或生成最终答案

这与 Claude Code、GitHub Copilot、Cursor 和 AutoGPT 使用的模式相同。

### 人在回路中（Human-in-the-Loop）

文件变更（edit/write）在应用前需要用户确认。
这是通过 deepcode-cli fork 中添加的 `onConfirmFileMutation` hook 强制实现的。
该 hook 向 Neovim 发送 `confirm_mutation` 消息，并等待 `mutation_response`，
然后才允许 handler 继续执行写操作。

### 流式传输（Streaming）

内容和推理过程都通过 `content_delta` 和 `reasoning` 消息逐字地流式传输到 Neovim，
在 LLM 还在生成时就给用户即时反馈。
