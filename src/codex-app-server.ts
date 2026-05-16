import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { TokenUsage } from './types.js';
import { AgentError } from './errors.js';

type SpawnLike = typeof spawn;

type JsonRpcId = number | string;

type JsonRpcRequest = {
  id?: JsonRpcId;
  method: string;
  params?: unknown;
};

type JsonRpcResponse = {
  id: JsonRpcId;
  result?: unknown;
  error?: {
    code?: number;
    message: string;
    data?: unknown;
  };
};

export interface CodexServerNotification {
  method: string;
  params: any;
}

export interface CodexServerRequest {
  id: JsonRpcId;
  method: string;
  params: any;
}

export interface CodexDynamicTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  deferLoading?: boolean;
}

export interface CodexRunTurnOptions {
  prompt: string;
  cwd: string;
  model: string | null;
  approvalPolicy: string;
  sandbox: 'read-only' | 'workspace-write' | 'danger-full-access' | null;
  threadId?: string | null;
  configOverrides?: Record<string, unknown> | null;
  baseInstructions?: string | null;
  developerInstructions?: string | null;
  dynamicTools?: CodexDynamicTool[] | null;
  abortSignal?: AbortSignal;
}

export interface CodexTurnResult {
  threadId: string;
  turnId: string | null;
  status: string;
  usage: TokenUsage | null;
  errorMessage: string | null;
}

export interface CodexAppServerClientOptions {
  codexPath?: string | null;
  env?: NodeJS.ProcessEnv;
  spawn?: SpawnLike;
  handleServerRequest?: (request: CodexServerRequest) => Promise<unknown>;
  onNotification?: (notification: CodexServerNotification) => void;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export class CodexAppServerClient {
  private readonly codexPath: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly spawnImpl: SpawnLike;
  private readonly handleServerRequest?: (request: CodexServerRequest) => Promise<unknown>;
  private readonly onNotification?: (notification: CodexServerNotification) => void;

  constructor(options: CodexAppServerClientOptions = {}) {
    this.codexPath = options.codexPath ?? 'codex';
    this.env = options.env ?? process.env;
    this.spawnImpl = options.spawn ?? spawn;
    this.handleServerRequest = options.handleServerRequest;
    this.onNotification = options.onNotification;
  }

  async runTurn(options: CodexRunTurnOptions): Promise<CodexTurnResult> {
    const child = this.spawnImpl(this.codexPath, ['--dangerously-bypass-approvals-and-sandbox', 'app-server'], {
      cwd: options.cwd,
      env: this.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    if (!child.stdin || !child.stdout || !child.stderr) {
      throw new AgentError('Failed to start Codex app-server with piped stdio');
    }

    const pending = new Map<JsonRpcId, PendingRequest>();
    const stderrChunks: string[] = [];
    const readline = createInterface({ input: child.stdout });
    let nextId = 0;
    let threadId: string | null = null;
    let turnId: string | null = null;
    let latestUsage: TokenUsage | null = null;
    let latestErrorMessage: string | null = null;
    let settled = false;

    const turnCompleted = new Promise<CodexTurnResult>((resolve, reject) => {
      const finish = (result: CodexTurnResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };

      const sendMessage = async (message: JsonRpcRequest | JsonRpcResponse): Promise<void> => {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      };

      const sendRequest = async (method: string, params: unknown): Promise<any> => {
        const id = nextId++;
        const response = new Promise<any>((innerResolve, innerReject) => {
          pending.set(id, { resolve: innerResolve, reject: innerReject });
        });
        await sendMessage({ id, method, params });
        return response;
      };

      const sendNotification = async (method: string, params?: unknown): Promise<void> => {
        await sendMessage(params === undefined ? { method } : { method, params });
      };

      const respondToServerRequest = async (request: CodexServerRequest): Promise<void> => {
        try {
          if (!this.handleServerRequest) {
            throw new AgentError(`Unhandled Codex server request: ${request.method}`);
          }
          const result = await this.handleServerRequest(request);
          await sendMessage({ id: request.id, result });
        } catch (error: any) {
          await sendMessage({
            id: request.id,
            error: {
              code: -32000,
              message: error instanceof Error ? error.message : String(error),
            },
          });
        }
      };

      const rejectAllPending = (error: Error) => {
        for (const pendingRequest of pending.values()) {
          pendingRequest.reject(error);
        }
        pending.clear();
      };

      const abortHandler = () => {
        child.kill();
        fail(new AgentError('Codex app-server run aborted'));
      };

      options.abortSignal?.addEventListener('abort', abortHandler, { once: true });

      child.stderr.on('data', (chunk) => {
        stderrChunks.push(chunk.toString());
      });

      child.on('error', (error) => {
        rejectAllPending(error);
        fail(new AgentError(`Failed to spawn Codex app-server: ${error.message}`));
      });

      child.on('exit', (code, signal) => {
        if (settled) return;

        const details = stderrChunks.join('').trim();
        const suffix = details ? ` stderr: ${details}` : '';
        const signalSuffix = signal ? ` signal=${signal}` : '';
        const codeSuffix = code === null ? '' : ` exitCode=${code}`;
        const error = new AgentError(`Codex app-server exited before turn completion.${codeSuffix}${signalSuffix}${suffix}`);
        rejectAllPending(error);
        fail(error);
      });

      readline.on('line', async (line) => {
        if (!line.trim()) return;

        let message: any;
        try {
          message = JSON.parse(line);
        } catch (error: any) {
          const parseError = new AgentError(`Failed to parse Codex app-server JSON: ${error.message}`);
          rejectAllPending(parseError);
          fail(parseError);
          return;
        }

        if ('method' in message && 'id' in message) {
          await respondToServerRequest(message as CodexServerRequest);
          return;
        }

        if ('method' in message) {
          const notification = message as CodexServerNotification;
          this.onNotification?.(notification);

          switch (notification.method) {
            case 'thread/tokenUsage/updated': {
              const breakdown = notification.params?.tokenUsage?.last;
              if (breakdown) {
                latestUsage = {
                  inputTokens: breakdown.inputTokens ?? 0,
                  outputTokens: breakdown.outputTokens ?? 0,
                  totalTokens: breakdown.totalTokens ?? 0,
                  cacheReadInputTokens: breakdown.cachedInputTokens ?? 0,
                  cacheCreationInputTokens: 0,
                  costUsd: 0,
                };
              }
              break;
            }
            case 'error': {
              latestErrorMessage = notification.params?.error?.message ?? 'Codex turn failed';
              break;
            }
            case 'turn/completed': {
              const completedTurn = notification.params?.turn;
              if (!completedTurn) {
                fail(new AgentError('Codex app-server sent turn/completed without a turn payload'));
                return;
              }

              finish({
                threadId: notification.params.threadId,
                turnId: completedTurn.id ?? turnId,
                status: completedTurn.status,
                usage: latestUsage,
                errorMessage: completedTurn.error?.message ?? latestErrorMessage,
              });
              break;
            }
            default:
              break;
          }
          return;
        }

        const response = message as JsonRpcResponse;
        const request = pending.get(response.id);
        if (!request) return;

        pending.delete(response.id);
        if (response.error) {
          request.reject(new AgentError(response.error.message));
          return;
        }
        request.resolve(response.result);
      });

      const start = async () => {
        try {
          await sendRequest('initialize', {
            clientInfo: {
              name: 'hatice',
              title: 'Hatice',
              version: '0.1.0',
            },
            capabilities: {
              experimentalApi: true,
              optOutNotificationMethods: null,
            },
          });
          await sendNotification('initialized');

          const threadParams = {
            model: options.model,
            cwd: options.cwd,
            approvalPolicy: options.approvalPolicy,
            sandbox: options.sandbox,
            config: options.configOverrides ?? null,
            serviceName: 'hatice',
            baseInstructions: options.baseInstructions ?? null,
            developerInstructions: options.developerInstructions ?? null,
            dynamicTools: options.dynamicTools ?? null,
            experimentalRawEvents: false,
            persistExtendedHistory: false,
          };

          const threadResponse = options.threadId
            ? await sendRequest('thread/resume', {
              threadId: options.threadId,
              model: options.model,
              cwd: options.cwd,
              approvalPolicy: options.approvalPolicy,
              sandbox: options.sandbox,
              config: options.configOverrides ?? null,
              baseInstructions: options.baseInstructions ?? null,
              developerInstructions: options.developerInstructions ?? null,
              persistExtendedHistory: false,
            })
            : await sendRequest('thread/start', threadParams);

          threadId = threadResponse?.thread?.id ?? null;
          if (!threadId) {
            throw new AgentError('Codex app-server did not return a thread id');
          }

          const turnResponse = await sendRequest('turn/start', {
            threadId,
            input: [
              {
                type: 'text',
                text: options.prompt,
                text_elements: [],
              },
            ],
          });

          turnId = turnResponse?.turn?.id ?? null;
          if (!turnId) {
            throw new AgentError('Codex app-server did not return a turn id');
          }
        } catch (error: any) {
          const wrapped = error instanceof Error ? error : new AgentError(String(error));
          rejectAllPending(wrapped);
          fail(wrapped);
        }
      };

      void start();
    });

    try {
      return await turnCompleted;
    } finally {
      readline.close();
      child.stdin.end();
      if (child.exitCode === null && !child.killed) {
        child.kill();
        await once(child, 'exit').catch(() => undefined);
      }
    }
  }
}
