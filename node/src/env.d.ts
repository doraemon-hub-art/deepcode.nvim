declare module "deepcode-cli/dist/session.js" {
  import type OpenAI from "openai";

  export type SkillInfo = {
    name: string;
    path: string;
    description: string;
    isLoaded?: boolean;
  };

  export type UserPromptContent = {
    text?: string;
    imageUrls?: string[];
    skills?: SkillInfo[];
    permissions?: unknown[];
    alwaysAllows?: unknown[];
  };

  export type SessionEntry = {
    id: string;
    summary: string | null;
    assistantReply: string | null;
    assistantThinking: string | null;
    assistantRefusal: string | null;
    toolCalls: unknown[] | null;
    status: string;
    failReason: string | null;
    usage: unknown | null;
    usagePerModel: Record<string, unknown> | null;
    activeTokens: number;
    createTime: string;
    updateTime: string;
    processes: unknown | null;
    askPermissions?: unknown[];
  };

  export type SessionMessage = {
    id: string;
    sessionId: string;
    role: string;
    content: string | null;
    contentParams: unknown | null;
    messageParams: unknown | null;
    compacted: boolean;
    visible: boolean;
    createTime: string;
    updateTime: string;
    meta?: Record<string, unknown>;
    html?: string;
    checkpointHash?: string;
  };

  export type LlmStreamProgress = {
    requestId: string;
    sessionId?: string;
    startedAt: string;
    estimatedTokens: number;
    formattedTokens: string;
    phase: "start" | "update" | "end";
  };

  export type SessionManagerOptions = {
    projectRoot: string;
    createOpenAIClient: () => {
      client: OpenAI | null;
      model: string;
      baseURL?: string;
      thinkingEnabled: boolean;
      reasoningEffort?: string;
      debugLogEnabled?: boolean;
      notify?: string;
      webSearchTool?: string;
      env?: Record<string, string>;
      machineId?: string;
    };
    getResolvedSettings: () => {
      model: string;
      webSearchTool?: string;
      mcpServers?: Record<string, unknown>;
      permissions?: unknown;
    };
    renderMarkdown: (text: string) => string;
    onAssistantMessage: (message: SessionMessage, shouldConnect: boolean) => void;
    onSessionEntryUpdated?: (entry: SessionEntry) => void;
    onLlmStreamProgress?: (progress: LlmStreamProgress) => void;
    onMcpStatusChanged?: () => void;
    onProcessStdout?: (pid: number, chunk: string) => void;
  };

  export class SessionManager {
    constructor(options: SessionManagerOptions);
    handleUserPrompt(prompt: UserPromptContent): Promise<void>;
    interruptActiveSession(): void;
    initMcpServers(servers?: Record<string, unknown>): Promise<void>;
    dispose(): void;
    getActiveSessionId(): string | null;
  }
}

declare module "deepcode-cli/dist/tools/executor.js" {
  import type OpenAI from "openai";

  export type CreateOpenAIClient = () => {
    client: OpenAI | null;
    model: string;
    baseURL?: string;
    thinkingEnabled: boolean;
    reasoningEffort?: string;
    debugLogEnabled?: boolean;
    notify?: string;
    webSearchTool?: string;
    env?: Record<string, string>;
    machineId?: string;
  };

  export type ToolCall = {
    id: string;
    type: "function";
    function: {
      name: string;
      arguments: string;
    };
  };

  export type ToolExecutionHooks = {
    onProcessStart?: (processId: string | number, command: string) => void;
    onProcessExit?: (processId: string | number) => void;
    onProcessStdout?: (processId: string | number, chunk: string) => void;
    onProcessTimeoutControl?: (processId: string | number, control: unknown) => void;
    onBeforeFileMutation?: (filePath: string) => void;
    onAfterFileMutation?: (filePath: string) => void;
    shouldStop?: () => boolean;
  };

  export type ToolExecutionResult = {
    ok: boolean;
    name: string;
    output?: string;
    error?: string;
    metadata?: Record<string, unknown>;
    awaitUserResponse?: boolean;
    followUpMessages?: unknown[];
  };

  export class ToolExecutor {
    constructor(projectRoot: string, createOpenAIClient?: CreateOpenAIClient, mcpManager?: unknown);
    executeToolCalls(sessionId: string, toolCalls: unknown[], hooks?: ToolExecutionHooks): Promise<unknown[]>;
  }
}
