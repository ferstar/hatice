import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Issue, CodexConfig, TrackerConfig } from '../src/types.js';
import type { AgentRunnerOptions } from '../src/agent-runner.js';
import type { SessionLogger } from '../src/session-logger.js';
import type { RateLimitTracker } from '../src/rate-limiter.js';

const mockRunTurn = vi.fn();
let lastClientOptions: any = null;

vi.mock('../src/codex-app-server.js', () => ({
  CodexAppServerClient: vi.fn().mockImplementation((options: any) => {
    lastClientOptions = options;
    return {
      runTurn: (...args: any[]) => mockRunTurn(...args),
    };
  }),
}));

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: 'issue-1',
    identifier: 'MT-42',
    title: 'Fix the login bug',
    description: 'Users cannot log in when password contains special characters.',
    state: 'Todo',
    priority: 2,
    labels: ['bug', 'auth'],
    blockedBy: [],
    createdAt: '2026-03-01T00:00:00Z',
    updatedAt: '2026-03-02T00:00:00Z',
    assignedToWorker: false,
    url: 'https://linear.app/team/MT-42',
    branchName: 'fix/mt-42-login-bug',
    assigneeId: 'user-1',
    ...overrides,
  };
}

function makeCodexConfig(overrides: Partial<CodexConfig> = {}): CodexConfig {
  return {
    model: 'gpt-5.4',
    permissionMode: 'default',
    turnTimeoutMs: 60_000,
    stallTimeoutMs: 30_000,
    allowedTools: null,
    disallowedTools: null,
    systemPrompt: null,
    canUseTool: null,
    codexPath: null,
    autoRespondToInput: false,
    dryRun: false,
    ...overrides,
  };
}

function makeTrackerConfig(overrides: Partial<TrackerConfig> = {}): TrackerConfig {
  return {
    kind: 'linear',
    endpoint: 'https://api.linear.app/graphql',
    apiKey: 'lin_api_test',
    projectSlug: 'TEST',
    activeStates: ['Todo', 'In Progress'],
    terminalStates: ['Done', 'Cancelled'],
    assignee: null,
    ...overrides,
  };
}

function makeOptions(overrides: Partial<AgentRunnerOptions> = {}): AgentRunnerOptions {
  return {
    issue: makeIssue(),
    workspacePath: '/tmp/workspace',
    promptTemplate: 'Fix issue {{ issue.identifier }}: {{ issue.title }}',
    attempt: 1,
    maxTurns: 3,
    codexConfig: makeCodexConfig(),
    trackerConfig: makeTrackerConfig(),
    abortController: new AbortController(),
    ...overrides,
  };
}

function makeSuccessfulTurnResult() {
  return {
    threadId: 'thread-123',
    turnId: 'turn-123',
    status: 'completed',
    usage: {
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      cacheReadInputTokens: 10,
      cacheCreationInputTokens: 0,
      costUsd: 0,
    },
    errorMessage: null,
  };
}

describe('AgentRunner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lastClientOptions = null;
    mockRunTurn.mockResolvedValue(makeSuccessfulTurnResult());
  });

  it('run: returns normal result on successful completion', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions());
    const result = await runner.run();

    expect(result.kind).toBe('normal');
    if (result.kind === 'normal') {
      expect(result.issueId).toBe('issue-1');
      expect(result.turnsCompleted).toBe(1);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(result.usage.inputTokens).toBe(100);
      expect(result.usage.outputTokens).toBe(50);
    }
  });

  it('run: uses rendered prompt template for turn 1', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions());
    await runner.run();

    expect(mockRunTurn).toHaveBeenCalledTimes(1);
    const callArgs = mockRunTurn.mock.calls[0][0];
    expect(callArgs.prompt).toBe('Fix issue MT-42: Fix the login bug');
  });

  it('run: maps codex config into Codex thread options', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      codexConfig: makeCodexConfig({
        permissionMode: 'bypassPermissions',
        allowedTools: ['Read'],
        disallowedTools: ['Edit'],
        systemPrompt: 'Stay focused on the current issue.',
        canUseTool: { Bash: true, Write: false },
        codexPath: '/usr/local/bin/codex',
      }),
    }));
    await runner.run();

    expect(lastClientOptions.codexPath).toBe('/usr/local/bin/codex');
    expect(mockRunTurn).toHaveBeenCalledTimes(1);
    expect(mockRunTurn).toHaveBeenCalledWith(expect.objectContaining({
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
      configOverrides: {
        enabled_tools: ['Read'],
        disabled_tools: ['Edit', 'Write'],
      },
      developerInstructions: expect.stringContaining('Stay focused on the current issue.'),
    }));
    expect(mockRunTurn.mock.calls[0][0].developerInstructions).toContain(
      'Prefer using these tools when applicable: Bash.',
    );
  });

  it('run: defaults Codex thread execution to danger-full-access', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      codexConfig: makeCodexConfig({ permissionMode: 'default' }),
    }));
    await runner.run();

    expect(mockRunTurn).toHaveBeenCalledWith(expect.objectContaining({
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
    }));
  });

  it('run: collects token usage from Codex turn result', async () => {
    const onTokenUsage = vi.fn();

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({ onTokenUsage }));
    const result = await runner.run();

    expect(result.kind).toBe('normal');
    if (result.kind === 'normal') {
      expect(result.usage).toEqual({
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        cacheReadInputTokens: 10,
        cacheCreationInputTokens: 0,
        costUsd: 0,
      });
    }

    expect(onTokenUsage).toHaveBeenCalledWith('issue-1', expect.objectContaining({
      inputTokens: 100,
      outputTokens: 50,
    }));
  });

  it('run: returns error result on agent failure', async () => {
    mockRunTurn.mockRejectedValue(new Error('app-server failed'));

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions());
    const result = await runner.run();

    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.issueId).toBe('issue-1');
      expect(result.error.message).toContain('app-server failed');
      expect(result.attempt).toBe(1);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('run: returns cancelled result when aborted', async () => {
    const abortController = new AbortController();
    abortController.abort();

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({ abortController }));
    const result = await runner.run();

    expect(result.kind).toBe('cancelled');
    if (result.kind === 'cancelled') {
      expect(result.issueId).toBe('issue-1');
      expect(result.reason).toBe('Aborted by controller');
    }
  });

  it('run: calls onEvent callback for Codex notifications', async () => {
    const onEvent = vi.fn();
    mockRunTurn.mockImplementation(async () => {
      lastClientOptions.onNotification({
        method: 'turn/started',
        params: { threadId: 'thread-123', turn: { id: 'turn-123' } },
      });
      lastClientOptions.onNotification({
        method: 'turn/completed',
        params: { threadId: 'thread-123', turn: { id: 'turn-123', status: 'completed' } },
      });
      return makeSuccessfulTurnResult();
    });

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({ onEvent }));
    await runner.run();

    expect(onEvent).toHaveBeenCalled();
    expect(onEvent.mock.calls[0][0]).toBe('issue-1');
    expect(onEvent.mock.calls[0][1]).toBe('turn/started');
    expect(onEvent.mock.calls[1][0]).toBe('issue-1');
    expect(onEvent.mock.calls[1][1]).toBe('turn/completed');
  });

  it('run: registers a linear_graphql dynamic tool when tracker is linear', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      trackerConfig: makeTrackerConfig({ kind: 'linear' }),
    }));
    await runner.run();

    expect(mockRunTurn.mock.calls[0][0].dynamicTools).toEqual([
      expect.objectContaining({ name: 'linear_graphql' }),
    ]);
  });

  it('run: registers a github_graphql dynamic tool when tracker is github', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      trackerConfig: makeTrackerConfig({
        kind: 'github',
        endpoint: 'https://api.github.com/graphql',
        apiKey: 'ghp_test',
      }),
    }));
    await runner.run();

    expect(mockRunTurn.mock.calls[0][0].dynamicTools).toEqual([
      expect.objectContaining({ name: 'github_graphql' }),
    ]);
  });

  it('run: does not register tracker dynamic tools when tracker is memory', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      trackerConfig: makeTrackerConfig({
        kind: 'memory',
        endpoint: '',
        apiKey: '',
      }),
    }));
    const result = await runner.run();

    expect(result.kind).toBe('normal');
    expect(mockRunTurn.mock.calls[0][0].dynamicTools).toEqual([]);
  });

  it('run: creates and closes session log when sessionLogger is provided', async () => {
    const mockSessionLogger = {
      createSessionLog: vi.fn().mockReturnValue({ info: vi.fn(), error: vi.fn() }),
      closeSessionLog: vi.fn(),
    } as unknown as SessionLogger;

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({ sessionLogger: mockSessionLogger }));
    const result = await runner.run();

    expect(result.kind).toBe('normal');
    expect(mockSessionLogger.createSessionLog).toHaveBeenCalledWith('issue-1', 'MT-42');
    expect(mockSessionLogger.closeSessionLog).toHaveBeenCalledWith('issue-1');
  });

  it('run: closes session log even on error when sessionLogger is provided', async () => {
    mockRunTurn.mockRejectedValue(new Error('app-server failed'));

    const mockSessionLogger = {
      createSessionLog: vi.fn().mockReturnValue({ info: vi.fn(), error: vi.fn() }),
      closeSessionLog: vi.fn(),
    } as unknown as SessionLogger;

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({ sessionLogger: mockSessionLogger }));
    const result = await runner.run();

    expect(result.kind).toBe('error');
    expect(mockSessionLogger.closeSessionLog).toHaveBeenCalledWith('issue-1');
  });

  it('run: checks rate limiter before each turn and records success', async () => {
    const mockRateLimiter = {
      isLimited: vi.fn().mockReturnValue(false),
      recordSuccess: vi.fn(),
      recordLimit: vi.fn(),
      getInfo: vi.fn().mockReturnValue({ isLimited: false, retryAfterMs: null, lastLimitedAt: null, limitCount: 0, source: 'codex-api' }),
    } as unknown as RateLimitTracker;

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({ rateLimiter: mockRateLimiter }));
    const result = await runner.run();

    expect(result.kind).toBe('normal');
    expect(mockRateLimiter.isLimited).toHaveBeenCalledWith('codex-api');
    expect(mockRateLimiter.recordSuccess).toHaveBeenCalledWith('codex-api');
  });

  it('run: records Codex rate-limit style notifications', async () => {
    const mockRateLimiter = {
      isLimited: vi.fn().mockReturnValue(false),
      recordSuccess: vi.fn(),
      recordLimit: vi.fn(),
      getInfo: vi.fn().mockReturnValue({ isLimited: false, retryAfterMs: null, lastLimitedAt: null, limitCount: 0, source: 'codex-api' }),
    } as unknown as RateLimitTracker;

    mockRunTurn.mockImplementation(async () => {
      lastClientOptions.onNotification({
        method: 'error',
        params: {
          error: {
            message: 'Rate limited',
            codexErrorInfo: 'usageLimitExceeded',
          },
        },
      });
      return makeSuccessfulTurnResult();
    });

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({ rateLimiter: mockRateLimiter }));
    await runner.run();

    expect(mockRateLimiter.recordLimit).toHaveBeenCalledWith('codex-api', 60_000);
  });

  it('run: auto-responds to item/tool/requestUserInput when autoRespondToInput is enabled', async () => {
    const request = {
      method: 'item/tool/requestUserInput',
      id: 'req-1',
      params: {
        questions: [
          {
            id: 'q1',
            options: null,
          },
          {
            id: 'q2',
            options: [
              { label: 'Continue', description: 'Proceed with the default flow' },
            ],
          },
        ],
      },
    };

    mockRunTurn.mockImplementation(async () => {
      const response = await lastClientOptions.handleServerRequest(request);
      expect(response).toEqual({
        answers: {
          q1: {
            answers: ['This is a non-interactive session. Please proceed with your best judgment.'],
          },
          q2: {
            answers: ['Continue'],
          },
        },
      });
      return makeSuccessfulTurnResult();
    });

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      codexConfig: makeCodexConfig({ autoRespondToInput: true }),
    }));
    const result = await runner.run();

    expect(result.kind).toBe('normal');
  });

  it('run: wraps turn execution with TurnTimeout.withTimeout', async () => {
    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      codexConfig: makeCodexConfig({ turnTimeoutMs: 120_000 }),
    }));
    const result = await runner.run();

    expect(result.kind).toBe('normal');
    if (result.kind === 'normal') {
      expect(result.turnsCompleted).toBe(1);
    }
  });

  it('run: turn timeout produces TimeoutError when exceeded', async () => {
    mockRunTurn.mockImplementation(() => new Promise(() => {}));

    const { AgentRunner } = await import('../src/agent-runner.js');
    const runner = new AgentRunner(makeOptions({
      codexConfig: makeCodexConfig({ turnTimeoutMs: 50 }),
      maxTurns: 1,
    }));
    const result = await runner.run();

    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.error.message).toContain('timed out');
    }
  });
});
