import { SessionManager } from "deepcode-cli/dist/session.js";
import { ToolExecutor, type CreateOpenAIClient } from "deepcode-cli/dist/tools/executor.js";
import OpenAI from "openai";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";

type RpcRequest = {
  type: "prompt" | "interrupt" | "mutation_response";
  text?: string;
  file_path?: string;
  accepted?: boolean;
};

type RpcResponse = {
  type: string;
  [key: string]: unknown;
};

let sessionManager: SessionManager | null = null;
let pendingMutationResolve: ((accepted: boolean) => void) | null = null;

function sendMessage(msg: RpcResponse): void {
  const json = JSON.stringify(msg);
  const size = Buffer.byteLength(json, "utf-8");
  process.stdout.write(`Content-Length: ${size}\r\n\r\n${json}`);
}

function createOpenAIClientFactory(settingsPath: string): CreateOpenAIClient {
  return () => {
    let settings: Record<string, unknown> = {};
    try {
      const raw = fs.readFileSync(settingsPath, "utf-8");
      settings = JSON.parse(raw);
    } catch {
      // Use defaults
    }

    const env = settings.env as Record<string, string> | undefined;
    const apiKey = env?.API_KEY || process.env.DEEPSEEK_API_KEY || "";
    const baseURL = env?.BASE_URL || "https://api.deepseek.com";
    const model = env?.MODEL || "deepseek-v4-pro";

    const client = apiKey
      ? new OpenAI({
          apiKey,
          baseURL,
        })
      : null;

    return {
      client: client as unknown as OpenAI,
      model,
      baseURL,
      thinkingEnabled: settings.thinkingEnabled !== false,
      reasoningEffort: (settings.reasoningEffort as "low" | "medium" | "high") ?? "medium",
      debugLogEnabled: false,
    };
  };
}

async function handlePrompt(text: string): Promise<void> {
  if (!sessionManager || !text.trim()) return;

  try {
    const startedAt = Date.now();
    sendMessage({ type: "status", status: "thinking" });

    await sessionManager.handleUserPrompt({
      text: text.trim(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendMessage({ type: "error", message });
  }
}

async function handleMutationResponse(filePath: string, accepted: boolean): Promise<void> {
  if (pendingMutationResolve) {
    pendingMutationResolve(accepted);
    pendingMutationResolve = null;
    if (accepted) {
      sendMessage({ type: "status", status: "mutation_accepted", filePath });
    } else {
      sendMessage({ type: "status", status: "mutation_rejected", filePath });
    }
  }
}

function createSessionManager(projectRoot: string): SessionManager {
  const settingsPath = path.join(process.env.HOME || "~", ".deepcode", "settings.json");
  const createClient = createOpenAIClientFactory(settingsPath);

  const sessionManager = new SessionManager({
    projectRoot,
    createOpenAIClient: createClient,
    getResolvedSettings: () => {
      const { client, model, ...rest } = createClient();
      return {
        model,
        permissions: {
          ask: [],
          allow: ["read-in-cwd", "read-out-cwd", "network", "query-git-log"],
          deny: [],
        },
      };
    },
    renderMarkdown: (text: string) => text,
    onAssistantMessage: (message, shouldConnect) => {
      if (message.role === "assistant" && message.content) {
        sendMessage({ type: "content_delta", content: message.content });
      }
      if (message.role === "assistant" && message.meta?.permissions) {
        sendMessage({ type: "content_done" });
      }
    },
    onSessionEntryUpdated: (entry) => {
      if (entry.status === "completed" || entry.status === "failed" || entry.status === "interrupted") {
        sendMessage({ type: "content_done" });
        sendMessage({ type: "status", status: entry.status });
      }
    },
    onLlmStreamProgress: (progress) => {
      // Could send streaming progress updates here
    },
    onMcpStatusChanged: () => {
      // Not used for now
    },
    onProcessStdout: (pid, chunk) => {
      sendMessage({ type: "process_stdout", pid, chunk });
    },
  });

  // Initialize MCP if configured
  const settingsPath2 = path.join(process.env.HOME || "~", ".deepcode", "settings.json");
  try {
    const raw = fs.readFileSync(settingsPath2, "utf-8");
    const settings = JSON.parse(raw);
    const mcpServers = settings.mcpServers as Record<string, unknown> | undefined;
    if (mcpServers) {
      sessionManager.initMcpServers(mcpServers).catch(() => {});
    }
  } catch {
    // No MCP config
  }

  return sessionManager;
}

function startServer(projectRoot: string): void {
  sessionManager = createSessionManager(projectRoot);

  const rl = readline.createInterface({
    input: process.stdin,
    terminal: false,
  });

  rl.on("line", async (line: string) => {
    try {
      const request: RpcRequest = JSON.parse(line);

      switch (request.type) {
        case "prompt":
          await handlePrompt(request.text || "");
          break;
        case "interrupt":
          sessionManager?.interruptActiveSession();
          sendMessage({ type: "status", status: "interrupted" });
          break;
        case "mutation_response":
          if (request.file_path && request.accepted !== undefined) {
            await handleMutationResponse(request.file_path, request.accepted);
          }
          break;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendMessage({ type: "error", message });
    }
  });

  rl.on("close", () => {
    sessionManager?.dispose();
    process.exit(0);
  });

  sendMessage({ type: "status", status: "ready" });
}

const projectRoot = process.argv[2] || process.cwd();
startServer(projectRoot);
