# 学习指南

如果你对 Neovim 插件开发和 AI Agent 原理都不太熟悉，这份指南帮你从零开始理解这个项目。

## 你需要的前置知识

- 基本的编程概念（变量、函数、异步）
- 用过 Neovim（知道 `:` 命令、浮动窗口长什么样）
- 用过 ChatGPT 或类似的 AI 工具

不需要：
- Neovim 插件开发经验
- AI Agent 开发经验
- Lua 语言经验

## 第一部分：AI Agent 是什么

### 传统的 AI 对话

```
你：帮我重构这个函数
AI：好的，代码如下：...
```

AI 只动嘴，不动手。它给你代码，你自己去复制粘贴。

### AI Agent

```
你：帮我重构这个函数
AI：让我先读一下这个文件 → 调 read 工具
  → 读完，决定怎么改 → 调 edit 工具
  → 改完了，告诉你结果
```

AI **能动你的文件系统**，能读文件、写文件、执行命令。这就是 Agent。"代理"的意思就是 AI 代理你去操作电脑。

### Agent 的工作循环（ReAct 模式）

这是本插件的核心，也是所有 Agent 的共同模式：

```
1. Reason（推理）：AI 分析你的问题，决定下一步做什么
2. Act（行动）：AI 调用一个工具（读文件、写文件、执行命令）
3. Observe（观察）：工具返回结果
4. Repeat（重复）：AI 观察结果后，可能继续调用工具，或者给出最终答案
```

你在测试输出中看到的 `llm_loop 1`、`llm_loop 2` ... 就是这个循环的一轮轮迭代。

### 本插件用到的工具

AI 可以调用的工具（全部来自 deepcode-cli）：

| 工具 | 作用 | 场景 |
|---|---|---|
| read | 读取文件 | AI 需要看你的代码 |
| write | 写入文件 | AI 创建新文件 |
| edit | 精确替换 | AI 修改已有代码 |
| bash | 执行命令 | AI 需要跑测试、查目录 |
| WebSearch | 联网搜索 | AI 需要查资料 |
| AskUserQuestion | 问你问题 | AI 不确定时要问你 |
| UpdatePlan | 更新任务计划 | AI 展示它的计划 |

## 第二部分：Neovim 插件是怎么回事

一个 Neovim 插件本质上就做三件事：

### 1. 注册命令

```lua
-- 当用户在 Neovim 输入 :DeepCode，执行后面的函数
vim.api.nvim_create_user_command("DeepCode", function()
  -- 打开聊天窗口
end, {})
```

### 2. 创建 UI

```lua
-- 创建一个浮动窗口（悬浮在编辑界面上的独立窗口）
local buf = vim.api.nvim_create_buf(false, true)  -- 创建一个 buffer
local win = vim.api.nvim_open_win(buf, true, {     -- 在浮动窗口中显示
  relative = "editor",
  width = 80,
  height = 20,
  border = "rounded",
})
```

### 3. 启动外部进程并通信

```lua
-- 启动一个 Node.js 子进程
local job_id = vim.fn.jobstart({ "node", "server.js" }, {
  on_stdout = function(_, data)
    -- 收到 Node 进程发来的消息
    -- data 是 JSON 字符串
  end,
})

-- 向 Node 进程发送消息
vim.fn.chansend(job_id, '{"type":"prompt","text":"你好"}')
```

所有 Neovim 插件（包括 Copilot、telescope、LSP）都是这三件事的排列组合。

## 第三部分：项目总览

### 两个仓库的关系

```
deepcode-cli（官方） → 你 fork 了它，加了 21 行 hook → 你的 fork
                                                              │
                                                              ▼
                                              deepcode.nvim（本插件）
                                              ├── Lua 层（UI + 通信）
                                              └── Node 层（核心引擎）
```

你的 fork 只在 `edit-handler` 和 `write-handler` 写文件前加了"停下，问用户同不同意"的钩子。

本插件把 deepcode-cli 的引擎拆出来（不要它的 TUI 界面），装到 Neovim 里。

### 文件结构速览

| 文件 | 做什么 | 重要性 |
|---|---|---|
| `plugin/deepcode.lua` | 插件入口，注册命令 | ⭐ 必读 |
| `node/src/server.ts` | Agent 核心循环 | ⭐ 必读 |
| `lua/deepcode/rpc.lua` | Lua ↔ Node 通信 | ⭐⭐ |
| `lua/deepcode/ui/init.lua` | 浮动窗口 UI | ⭐⭐ |
| `lua/deepcode/init.lua` | 主模块 | ⭐⭐⭐ |
| `node/src/env.d.ts` | 类型声明 | ⭐⭐⭐ |

## 第四部分：推荐阅读顺序

### 第 1 步：看插件入口（2 分钟）

文件：`plugin/deepcode.lua`

只有 16 行，注册了三个命令：

```
:DeepCode      — 打开/关闭聊天窗口
:DeepCodeAsk   — 直接提问
:DeepCodeStop  — 中断 AI 回复
```

读完你就知道怎么调用这个插件了。

### 第 2 步：看核心引擎的入口（5 分钟）

文件：`node/src/server.ts` → 只看最后的 `start()` 函数（约 20 行）

```typescript
function start(): void {
  loadSettings();                    // 1. 读 API Key
  sendMessage({ status: "ready" });  // 2. 告诉 Neovim 我准备好了

  process.stdin.on("data", (chunk) => {
    // 3. 收到 Neovim 的消息 → 解析 JSON
    //    prompt → 调 processPrompt() 开始 Agent 循环
    //    interrupt → 停止
    //    mutation_response → 用户确认了/拒绝了文件修改
  });
}
```

### 第 3 步：看 Agent 循环（10 分钟）

文件：`node/src/server.ts` → `processPrompt()` 函数

这是整个插件的灵魂，大约 60 行。逻辑如下：

```
loop（最多 50 轮）:
  1. 调 AI 接口（带 streaming）
  2. 收集 AI 的回复和工具调用请求
  3. 如果没有工具调用 → 结束
  4. 如果有工具调用 → 逐个执行
     - read → 读文件
     - edit → 改代码（先问你确认）
     - bash → 跑命令
     - ...
  5. 把结果送回 AI
  6. 继续下一轮
```

### 第 4 步：看数据怎么传输（5 分钟）

文件：`lua/deepcode/rpc.lua`

理解了 "Lua 通过 stdin 发 JSON → Node 处理 → Node 通过 stdout 回 JSON → Lua 收到后更新 UI" 这条线。

### 第 5 步：看 UI（5 分钟）

文件：`lua/deepcode/ui/init.lua`

看 `show()` 和 `append_content()` 两个函数，理解浮动窗口怎么创建、内容怎么更新。其他函数暂时略过。

### 第 6 步：回顾架构文档（5 分钟）

看 `docs/architecture.md`，这次应该能看懂大部分内容了。

## 第五部分：关键代码片段解读

### Neovim 浮动窗口

```lua
-- 创建一个空 buffer
local buf = vim.api.nvim_create_buf(false, true)

-- 在浮动窗口中显示这个 buffer
local win = vim.api.nvim_open_win(buf, true, {
  relative = "editor",     -- 相对于编辑器窗口定位
  width = 80,              -- 宽度
  height = 20,             -- 高度
  row = 5,                 -- 位置：行
  col = 10,                -- 位置：列
  border = "rounded",      -- 边框样式
  title = " Deep Code ",   -- 标题
})
```

### Node 子进程通信

```lua
-- Neovim 启动 Node 进程
local job_id = vim.fn.jobstart({ "node", "server.js" }, {
  on_stdout = function(_, data)
    -- data 是字符串数组，每行一个
    for _, line in ipairs(data) do
      local msg = vim.json.decode(line)  -- 解析 JSON
      if msg.type == "content_delta" then
        -- 显示内容
      end
    end
  end,
})

-- 发送消息给 Node 进程
vim.fn.chansend(job_id, '{"type":"prompt","text":"你好"}' .. "\n")
```

### AI 流式响应

```typescript
// Node 端：以流式方式调用 AI
const stream = await openai.chat.completions.create({
  model: "deepseek-v4-flash",
  messages: [...],
  stream: true,  // 启用流式
});

// 逐块读取 AI 的输出
for await (const chunk of stream) {
  const content = chunk.choices[0]?.delta?.content;
  if (content) {
    // 立即发送给 Neovim 显示
    sendMessage({ type: "content_delta", content });
  }
}
```

### tool_calls：AI 要使用工具

当 AI 决定调用工具时，API 返回的不是文本，而是一个特殊的结构：

```typescript
{
  tool_calls: [{
    id: "call_xxx",
    function: {
      name: "read",           // 工具名
      arguments: '{"file_path":"/path/to/file"}'  // 参数
    }
  }]
}
```

Server 收到后解析出工具名和参数，调用对应的 handler。

## 第六部分：常见疑问

### Agent 循环最多 50 轮，会不会很慢？

不会。大多数任务 2-5 轮就完成了。50 轮是防止 AI 陷入死循环的安全措施。

### 为什么不用 SessionManager？

deepcode-cli 的 SessionManager 是给全自动场景设计的（CLI 里不需要用户确认）。
本插件需要在工具调用之间暂停等用户确认，所以自己管理循环更灵活。

### 为什么用 setTimeout 调用 processPrompt？

避免 async 死锁。Node 的 stdin 事件回调里直接 `await` 一个长时间的操作，
会阻塞后续 stdin 数据的读取。用 `setTimeout` 把它移到下一个事件循环周期就好了。

### 为什么需要 fork deepcode-cli？

因为 deepcode-cli 的 edit 和 write handler 默认是直接写盘的，没有"写之前问用户"的机制。
fork 加的 21 行代码就是在这个位置插入了一个可选的确认 hook。
