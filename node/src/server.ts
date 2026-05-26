import OpenAI from "openai";
import * as fs from "fs";
import * as path from "path";
import { getTools } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/prompt.ts";
import { handleBashTool } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/bash-handler.ts";
import { handleReadTool } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/read-handler.ts";
import { handleWriteTool } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/write-handler.ts";
import { handleEditTool } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/edit-handler.ts";
import { handleAskUserQuestionTool } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/ask-user-question-handler.ts";
import { handleUpdatePlanTool } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/update-plan-handler.ts";
import { handleWebSearchTool } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/web-search-handler.ts";
import type { ToolExecutionContext } from "/home/xuan/workspace/code/my/deepcode-cli-my/deepcode-cli/src/tools/executor.ts";

let openaiClient: OpenAI | null = null;
let currentModel = "deepseek-v4-flash";
let aborted = false;
let pendingMutation: ((accepted: boolean) => void) | null = null;
let processing = false;
const sessionId = "nvim-session";
const projectRoot = process.argv[2] || process.cwd();

function sendMessage(msg: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function loadSettings(): void {
  for (const p of [
    path.join(process.env.HOME || "~", ".deepcode", "settings.json"),
    path.join(projectRoot, ".deepcode", "settings.json"),
  ]) {
    try {
      const s = JSON.parse(fs.readFileSync(p, "utf-8"));
      const env = (s.env || {}) as Record<string, string>;
      const key = env.API_KEY || process.env.DEEPSEEK_API_KEY || "";
      currentModel = env.MODEL || "deepseek-v4-flash";
      if (key) openaiClient = new OpenAI({ apiKey: key, baseURL: env.BASE_URL || "https://api.deepseek.com" });
      return;
    } catch { /* skip */ }
  }
}

async function handleToolCall(name: string, args: Record<string, unknown>) {
  const ctx: ToolExecutionContext = {
    sessionId, projectRoot,
    toolCall: { id: "", type: "function", function: { name, arguments: JSON.stringify(args) } },
    onConfirmFileMutation: async (fp, _o, _n, d) => {
      sendMessage({ type: "confirm_mutation", file_path: fp, diff_preview: d });
      return new Promise(r => { pendingMutation = r; });
    },
  };
  const h: Record<string, (a: Record<string, unknown>, c: ToolExecutionContext) => Promise<any>> = {
    bash: handleBashTool, read: handleReadTool, write: handleWriteTool, edit: handleEditTool,
    AskUserQuestion: handleAskUserQuestionTool, UpdatePlan: handleUpdatePlanTool, WebSearch: handleWebSearchTool,
  };
  const fn = h[name];
  if (!fn) return { ok: false, error: `Unknown tool: ${name}` };
  try { return await fn(args, ctx); } catch (e: any) { return { ok: false, error: e.message || String(e) }; }
}

async function processPrompt(text: string): Promise<void> {
  if (!openaiClient) { sendMessage({ type: "error", message: "No API key configured" }); return; }
  if (!text.trim()) return;
  aborted = false;
  processing = true;

  const messages: any[] = [
    { role: "system", content: "You are Deep Code, an AI coding assistant in Neovim. Use tools to help the user." },
    { role: "user", content: text },
  ];
  const tools = getTools({ model: currentModel, webSearchEnabled: true });

  for (let loop = 0; loop < 50 && !aborted; loop++) {
    sendMessage({ type: "llm_loop", iteration: loop + 1 });

    try {
      const stream = await openaiClient.chat.completions.create({
        model: currentModel,
        messages: messages as any,
        tools,
        stream: true,
      });

      let content = "";
      let reasoning = "";
      const tcMap = new Map<number, any>();

      for await (const chunk of stream) {
        if (aborted) break;
        const d = chunk.choices?.[0]?.delta;
        if (!d) continue;
        if (d.content) { content += d.content; sendMessage({ type: "content_delta", content: d.content }); }
        if ((d as any).reasoning_content) { reasoning += (d as any).reasoning_content; }
        if (d.tool_calls) for (const tc of d.tool_calls) {
          const idx = tc.index ?? 0;
          const e = tcMap.get(idx) || {};
          if (tc.id) e.id = tc.id;
          if (tc.function?.name) e.name = (e.name || "") + tc.function.name;
          if (tc.function?.arguments) e.args = (e.args || "") + tc.function.arguments;
          tcMap.set(idx, e);
        }
      }
      if (aborted) { processing = false; sendMessage({ type: "status", status: "interrupted" }); return; }

      const toolCalls = [...tcMap.values()].filter(tc => tc.name);
      const am: any = { role: "assistant", content: content || null };
      if (reasoning) { am.reasoning_content = reasoning; }
      if (toolCalls.length) {
        am.tool_calls = toolCalls.map(tc => ({ id: tc.id || `c_${Date.now()}`, type: "function", function: { name: tc.name, arguments: tc.args || "{}" } }));
      }
      messages.push(am);
      if (reasoning) { sendMessage({ type: "reasoning", content: reasoning }); }
      if (!toolCalls.length) { sendMessage({ type: "content_done" }); processing = false; return; }

      for (const tc of toolCalls) {
        if (aborted) break;
        let args: any = {};
        try { args = JSON.parse(tc.args || "{}"); } catch {}
        sendMessage({ type: "tool_start", name: tc.name });
        const r = await handleToolCall(tc.name, args);
        if (aborted) break;
        messages.push({ role: "tool", tool_call_id: tc.id, content: r.error ? `Error: ${r.error}` : (r.output || "Done.") });
        sendMessage({ type: "tool_result", name: tc.name, ok: r.ok, error: r.error });
      }
    } catch (e: any) {
      sendMessage({ type: "error", message: e.message || String(e) });
      processing = false;
      return;
    }
  }
  sendMessage({ type: "content_done" });
  processing = false;
}

function start(): void {
  loadSettings();
  sendMessage({ type: "status", status: "ready", has_key: !!openaiClient });

  let buf = "";
  process.stdin.on("data", (chunk: Buffer) => {
    buf += chunk.toString("utf-8");
    while (true) {
      const idx = buf.indexOf("\n");
      if (idx === -1) break;
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const req = JSON.parse(line);
        if (req.type === "prompt" && !processing) {
          sendMessage({ type: "status", status: "thinking" });
          setTimeout(() => processPrompt(req.text || "").catch(e => sendMessage({ type: "error", message: e.message })), 0);
        } else if (req.type === "interrupt") {
          aborted = true; pendingMutation = null;
          sendMessage({ type: "status", status: "interrupted" });
        } else if (req.type === "mutation_response" && pendingMutation) {
          const r = pendingMutation; pendingMutation = null;
          r(req.accepted ?? false);
        }
      } catch (e: any) { sendMessage({ type: "error", message: e.message }); }
    }
  });
}

start();
