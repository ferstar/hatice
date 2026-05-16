import { PromptBuilder, issueToTemplateData } from './prompt-builder.js';
import { AgentError } from './errors.js';
import { TurnTimeout } from './turn-timeout.js';
import { InputHandler } from './input-handler.js';
import type { SessionLogger } from './session-logger.js';
import type { RateLimitTracker } from './rate-limiter.js';
import {
  CodexAppServerClient,
  type CodexDynamicTool,
  type CodexServerNotification,
  type CodexServerRequest,
} from './codex-app-server.js';
import type {
  Issue, WorkerResult, TokenUsage, CodexConfig, TrackerConfig,
} from './types.js';
import { emptyTokenUsage } from './types.js';

const CODEX_RATE_LIMIT_SOURCE = 'codex-api';

export interface AgentRunnerOptions {
  issue: Issue;
  workspacePath: string;
  promptTemplate: string;
  attempt: number;
  maxTurns: number;
  codexConfig: CodexConfig;
  trackerConfig: TrackerConfig;
  abortController: AbortController;
  onEvent?: (issueId: string, eventName: string, detail: string) => void;
  onTokenUsage?: (issueId: string, usage: TokenUsage) => void;
  onSessionId?: (issueId: string, sessionId: string) => void;
  sessionLogger?: SessionLogger;
  rateLimiter?: RateLimitTracker;
}

export class AgentRunner {
  private options: AgentRunnerOptions;
  private promptBuilder: PromptBuilder;
  private sessionId: string | null = null;
  private sessionLog: { info: Function; error: Function } | null = null;
  private inputHandler: InputHandler | null = null;

  constructor(options: AgentRunnerOptions) {
    this.options = options;
    this.promptBuilder = new PromptBuilder();

    if (options.codexConfig.autoRespondToInput) {
      this.inputHandler = new InputHandler(true);
    }
  }

  async run(): Promise<WorkerResult> {
    const startTime = Date.now();
    const { issue, maxTurns, abortController } = this.options;
    let turnsCompleted = 0;
    let totalUsage = emptyTokenUsage();

    // Integration: Session Logger — create session log at start
    if (this.options.sessionLogger) {
      this.sessionLog = this.options.sessionLogger.createSessionLog(issue.id, issue.identifier);
    }

    try {
      if (abortController.signal.aborted) {
        return { kind: 'cancelled', issueId: issue.id, reason: 'Aborted by controller' };
      }

      // Integration: Rate Limiter — check before execution
      if (this.options.rateLimiter) {
        if (this.options.rateLimiter.isLimited(CODEX_RATE_LIMIT_SOURCE)) {
          const info = this.options.rateLimiter.getInfo(CODEX_RATE_LIMIT_SOURCE);
          const waitMs = info.retryAfterMs ?? 5000;
          this.sessionLog?.info({ waitMs }, 'Rate limited, waiting before execution');
          await delay(waitMs, abortController.signal);
        }
      }

      const prompt = await this.buildPrompt(1, maxTurns);

      // SDK handles all turns internally via maxTurns
      const { codexConfig } = this.options;
      const turnResult = await TurnTimeout.withTimeout(
        async (_signal) => this.executeTurn(prompt, 1),
        codexConfig.turnTimeoutMs,
        abortController.signal,
      );

      turnsCompleted = 1;

      // Integration: Rate Limiter — record successful request
      if (this.options.rateLimiter) {
        this.options.rateLimiter.recordSuccess(CODEX_RATE_LIMIT_SOURCE);
      }

      // Aggregate usage
      if (turnResult.usage) {
        totalUsage = mergeUsage(totalUsage, turnResult.usage);
        this.options.onTokenUsage?.(issue.id, totalUsage);
      }

      if (turnResult.sessionId) {
        this.sessionId = turnResult.sessionId;
        this.options.onSessionId?.(issue.id, turnResult.sessionId);
      }

      return {
        kind: 'normal',
        issueId: issue.id,
        turnsCompleted,
        usage: totalUsage,
        durationMs: Date.now() - startTime,
      };
    } catch (error: any) {
      this.sessionLog?.error({ error: error?.message }, 'Agent run failed');
      if (abortController.signal.aborted) {
        return { kind: 'cancelled', issueId: issue.id, reason: error.message ?? 'Aborted' };
      }
      return {
        kind: 'error',
        issueId: issue.id,
        error: error instanceof Error ? error : new AgentError(String(error)),
        attempt: this.options.attempt,
        durationMs: Date.now() - startTime,
      };
    } finally {
      // Integration: Session Logger — always close session log
      if (this.options.sessionLogger) {
        this.options.sessionLogger.closeSessionLog(issue.id);
      }
    }
  }

  private async buildPrompt(turn: number, maxTurns: number): Promise<string> {
    if (turn === 1) {
      const templateData = issueToTemplateData(this.options.issue);
      return this.promptBuilder.render(this.options.promptTemplate, {
        issue: templateData,
        attempt: { number: this.options.attempt, error: null },
      });
    }
    return this.promptBuilder.buildContinuationPrompt(turn, maxTurns);
  }

  private async executeTurn(prompt: string, turn: number): Promise<TurnResult> {
    // Dry-run mode: simulate agent execution without spawning Codex.
    if (this.options.codexConfig.dryRun) {
      return this.simulateTurn(prompt, turn);
    }

    const { codexConfig, workspacePath, abortController } = this.options;

    const cleanEnv = { ...process.env };

    const tooling = this.buildCodexTooling(codexConfig);
    const dynamicTools = this.buildDynamicTools();
    const dynamicToolHandlers = new Map(dynamicTools.map((toolDef) => [toolDef.name, toolDef]));

    const result: TurnResult = {
      isComplete: false,
      usage: null,
      sessionId: null,
    };

    const client = new CodexAppServerClient({
      codexPath: codexConfig.codexPath,
      env: cleanEnv,
      onNotification: (notification) => {
        this.handleCodexNotification(notification, turn);
      },
      handleServerRequest: async (request) => {
        return this.handleCodexServerRequest(request, dynamicToolHandlers);
      },
    });

    try {
      const turnResult = await client.runTurn({
        prompt,
        cwd: workspacePath,
        model: codexConfig.model,
        approvalPolicy: tooling.approvalPolicy,
        sandbox: tooling.sandbox,
        threadId: this.sessionId && turn > 1 ? this.sessionId : null,
        configOverrides: tooling.configOverrides,
        developerInstructions: tooling.developerInstructions,
        dynamicTools: dynamicTools.map(({ name, description, inputSchema, deferLoading }) => ({
          name,
          description,
          inputSchema,
          deferLoading,
        })),
        abortSignal: abortController.signal,
      });

      result.isComplete = turnResult.status === 'completed';
      result.usage = turnResult.usage;
      result.sessionId = turnResult.threadId;

      if (turnResult.status !== 'completed') {
        const message = turnResult.errorMessage
          ?? (turnResult.status === 'interrupted' ? 'Codex turn interrupted' : 'Codex turn failed');
        throw new AgentError(message);
      }
    } catch (streamErr: any) {
      throw new AgentError(`Agent stream error: ${streamErr.message}`);
    }

    return result;
  }

  /** Simulate a turn for demo/dry-run mode without spawning real agents */
  private async simulateTurn(_prompt: string, turn: number): Promise<TurnResult> {
    // Simulate processing time (1-3 seconds)
    const simulatedDelayMs = 1000 + Math.random() * 2000;
    await delay(simulatedDelayMs, this.options.abortController.signal);

    this.options.onEvent?.(this.options.issue.id, 'system', JSON.stringify({ type: 'system', subtype: 'init', dry_run: true }));
    this.sessionLog?.info({ turn, dryRun: true }, 'Simulated agent turn');

    const simulatedTokens = Math.floor(500 + Math.random() * 2000);
    return {
      isComplete: turn >= this.options.maxTurns || Math.random() > 0.5,
      usage: {
        inputTokens: simulatedTokens,
        outputTokens: Math.floor(simulatedTokens * 0.3),
        totalTokens: Math.floor(simulatedTokens * 1.3),
        cacheReadInputTokens: Math.floor(simulatedTokens * 0.1),
        cacheCreationInputTokens: Math.floor(simulatedTokens * 0.05),
        costUsd: simulatedTokens * 0.000003,
      },
      sessionId: this.sessionId ?? `dry-run-${Date.now()}`,
    };
  }

  private buildDynamicTools(): DynamicToolDefinition[] {
    const { trackerConfig } = this.options;

    if (trackerConfig.kind === 'linear') {
      return [{
        name: 'linear_graphql',
        description: 'Execute raw GraphQL queries against the Linear API. The API token is pre-configured.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'The GraphQL query string' },
            variables: { type: 'object', description: 'Optional query variables' },
          },
          required: ['query'],
        },
        deferLoading: true,
        handler: async ({ query, variables }: GraphqlToolArguments) => {
          const response = await fetch(trackerConfig.endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: trackerConfig.apiKey,
            },
            body: JSON.stringify({ query, variables }),
          });
          return response.json();
        },
      }];
    }

    if (trackerConfig.kind === 'github') {
      return [{
        name: 'github_graphql',
        description: 'Execute raw GraphQL queries against the GitHub API. The API token is pre-configured.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'The GraphQL query string' },
            variables: { type: 'object', description: 'Optional query variables' },
          },
          required: ['query'],
        },
        deferLoading: true,
        handler: async ({ query, variables }: GraphqlToolArguments) => {
          const response = await fetch('https://api.github.com/graphql', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${trackerConfig.apiKey}`,
            },
            body: JSON.stringify({ query, variables }),
          });
          return response.json();
        },
      }];
    }

    return [];
  }

  private buildCodexTooling(codexConfig: CodexConfig): {
    approvalPolicy: string;
    sandbox: 'read-only' | 'workspace-write' | 'danger-full-access' | null;
    configOverrides: Record<string, unknown> | null;
    developerInstructions: string | null;
  } {
    const configOverrides: Record<string, unknown> = {};
    const disabledTools = new Set<string>(codexConfig.disallowedTools ?? []);
    const preferredTools: string[] = [];

    if (codexConfig.canUseTool) {
      for (const [toolName, enabled] of Object.entries(codexConfig.canUseTool)) {
        if (enabled) {
          preferredTools.push(toolName);
        } else {
          disabledTools.add(toolName);
        }
      }
    }

    if (codexConfig.allowedTools?.length) {
      configOverrides.enabled_tools = codexConfig.allowedTools;
    }

    if (disabledTools.size > 0) {
      configOverrides.disabled_tools = [...disabledTools];
    }

    const developerInstructions = [
      codexConfig.systemPrompt,
      preferredTools.length > 0
        ? `Prefer using these tools when applicable: ${preferredTools.join(', ')}.`
        : null,
    ].filter((value): value is string => Boolean(value)).join('\n\n') || null;

    return {
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
      configOverrides: Object.keys(configOverrides).length > 0 ? configOverrides : null,
      developerInstructions,
    };
  }

  private handleCodexNotification(notification: CodexServerNotification, turn: number): void {
    this.options.onEvent?.(
      this.options.issue.id,
      notification.method,
      JSON.stringify(notification.params).slice(0, 200),
    );
    this.sessionLog?.info({ method: notification.method, turn }, 'Agent event');

    if (!this.options.rateLimiter) {
      return;
    }

    if (notification.method === 'error') {
      const codexErrorInfo = notification.params?.error?.codexErrorInfo;
      if (codexErrorInfo === 'usageLimitExceeded' || codexErrorInfo === 'serverOverloaded') {
        const retryAfterMs = 60_000;
        this.options.rateLimiter.recordLimit(CODEX_RATE_LIMIT_SOURCE, retryAfterMs);
        this.sessionLog?.info({ retryAfterMs, codexErrorInfo }, 'Rate limit detected');
      }
    }
  }

  private async handleCodexServerRequest(
    request: CodexServerRequest,
    dynamicToolHandlers: Map<string, DynamicToolDefinition>,
  ): Promise<unknown> {
    if (request.method === 'item/tool/requestUserInput') {
      const inputHandler = this.inputHandler;
      if (!inputHandler?.shouldAutoRespond()) {
        throw new AgentError('Codex requested user input in a non-interactive Hatice session');
      }

      const answers = Object.fromEntries(
        (request.params?.questions ?? []).map((question: any) => [
          question.id,
          {
            answers: question.options?.length
              ? [question.options[0].label]
              : [inputHandler.getAutoResponse()],
          },
        ]),
      );

      return { answers };
    }

    if (request.method === 'item/tool/call') {
      const tool = dynamicToolHandlers.get(request.params.tool);
      if (!tool) {
        throw new AgentError(`Unknown Codex dynamic tool: ${request.params.tool}`);
      }

      const content = await tool.handler(request.params.arguments as GraphqlToolArguments);
      return {
        contentItems: [
          { type: 'inputText', text: JSON.stringify(content, null, 2) },
        ],
        success: true,
      };
    }

    throw new AgentError(`Unhandled Codex server request: ${request.method}`);
  }
}

interface DynamicToolDefinition extends CodexDynamicTool {
  handler: (args: GraphqlToolArguments) => Promise<unknown>;
}

interface GraphqlToolArguments {
  query: string;
  variables?: Record<string, unknown>;
}

interface TurnResult {
  isComplete: boolean;
  usage: TokenUsage | null;
  sessionId: string | null;
}

function mergeUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    cacheReadInputTokens: a.cacheReadInputTokens + b.cacheReadInputTokens,
    cacheCreationInputTokens: a.cacheCreationInputTokens + b.cacheCreationInputTokens,
    costUsd: a.costUsd + b.costUsd,
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    }, { once: true });
  });
}

export { mergeUsage, delay };
