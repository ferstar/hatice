import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, it, expect, vi } from 'vitest';

class FakeChildProcess extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  kill = vi.fn(() => {
    this.emit('exit', 0, null);
    return true;
  });
}

function createHarness() {
  const child = new FakeChildProcess();
  const outgoing: any[] = [];
  let buffer = '';

  child.stdin.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      if (!line.trim()) continue;
      outgoing.push(JSON.parse(line));
    }
  });

  function send(message: Record<string, unknown>) {
    child.stdout.write(`${JSON.stringify(message)}\n`);
  }

  async function waitForOutgoing(
    predicate: (message: any) => boolean,
    timeoutMs: number = 1_000,
  ): Promise<any> {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
      const found = outgoing.find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    throw new Error('Timed out waiting for outgoing message');
  }

  return { child, outgoing, send, waitForOutgoing };
}

describe('CodexAppServerClient', () => {
  it('runs initialize -> thread/start -> turn/start and returns usage from turn notifications', async () => {
    const harness = createHarness();
    const spawn = vi.fn(() => harness.child as any);

    const { CodexAppServerClient } = await import('../src/codex-app-server.js');
    const client = new CodexAppServerClient({ spawn });

    const runPromise = client.runTurn({
      prompt: 'Summarize this repository.',
      cwd: '/tmp/workspace',
      model: 'gpt-5.4',
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
    });

    const init = await harness.waitForOutgoing((message) => message.method === 'initialize');
    expect(init.params.capabilities.experimentalApi).toBe(true);
    harness.send({
      id: init.id,
      result: {
        userAgent: 'codex-test',
        codexHome: '/tmp/codex-home',
        platformFamily: 'unix',
        platformOs: 'macos',
      },
    });

    await harness.waitForOutgoing((message) => message.method === 'initialized');

    const threadStart = await harness.waitForOutgoing((message) => message.method === 'thread/start');
    expect(threadStart.params.cwd).toBe('/tmp/workspace');
    expect(threadStart.params.model).toBe('gpt-5.4');
    harness.send({
      id: threadStart.id,
      result: {
        thread: {
          id: 'thr-1',
          sessionId: 'sess-1',
          forkedFromId: null,
          preview: 'Summarize this repository.',
          ephemeral: false,
          modelProvider: 'openai',
          createdAt: 1,
          updatedAt: 1,
          status: 'idle',
          path: null,
          cwd: '/tmp/workspace',
          cliVersion: '0.130.0',
          source: 'appServer',
          threadSource: null,
          agentNickname: null,
          agentRole: null,
          gitInfo: null,
          name: null,
          turns: [],
        },
        model: 'gpt-5.4',
        modelProvider: 'openai',
        serviceTier: null,
        cwd: '/tmp/workspace',
        instructionSources: [],
        approvalPolicy: 'never',
        approvalsReviewer: 'user',
        sandbox: { type: 'workspaceWrite', writableRoots: ['/tmp/workspace'], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
        reasoningEffort: null,
      },
    });

    const turnStart = await harness.waitForOutgoing((message) => message.method === 'turn/start');
    expect(turnStart.params.threadId).toBe('thr-1');
    expect(turnStart.params.input).toEqual([
      { type: 'text', text: 'Summarize this repository.', text_elements: [] },
    ]);

    harness.send({
      id: turnStart.id,
      result: {
        turn: {
          id: 'turn-1',
          items: [],
          itemsView: 'full',
          status: 'inProgress',
          error: null,
          startedAt: 1,
          completedAt: null,
          durationMs: null,
        },
      },
    });
    harness.send({ method: 'turn/started', params: { threadId: 'thr-1', turn: { id: 'turn-1', items: [], itemsView: 'full', status: 'inProgress', error: null, startedAt: 1, completedAt: null, durationMs: null } } });
    harness.send({
      method: 'thread/tokenUsage/updated',
      params: {
        threadId: 'thr-1',
        turnId: 'turn-1',
        tokenUsage: {
          total: {
            totalTokens: 150,
            inputTokens: 100,
            cachedInputTokens: 10,
            outputTokens: 50,
            reasoningOutputTokens: 0,
          },
          last: {
            totalTokens: 150,
            inputTokens: 100,
            cachedInputTokens: 10,
            outputTokens: 50,
            reasoningOutputTokens: 0,
          },
          modelContextWindow: null,
        },
      },
    });
    harness.send({
      method: 'turn/completed',
      params: {
        threadId: 'thr-1',
        turn: {
          id: 'turn-1',
          items: [],
          itemsView: 'full',
          status: 'completed',
          error: null,
          startedAt: 1,
          completedAt: 2,
          durationMs: 100,
        },
      },
    });

    const result = await runPromise;

    expect(spawn).toHaveBeenCalledWith(
      'codex',
      ['--dangerously-bypass-approvals-and-sandbox', 'app-server'],
      expect.objectContaining({
        stdio: ['pipe', 'pipe', 'pipe'],
      }),
    );
    expect(result.threadId).toBe('thr-1');
    expect(result.turnId).toBe('turn-1');
    expect(result.usage).toEqual({
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      cacheReadInputTokens: 10,
      cacheCreationInputTokens: 0,
      costUsd: 0,
    });
  });

  it('responds to server-side dynamic tool calls through the request handler', async () => {
    const harness = createHarness();
    const spawn = vi.fn(() => harness.child as any);

    const { CodexAppServerClient } = await import('../src/codex-app-server.js');
    const client = new CodexAppServerClient({
      spawn,
      handleServerRequest: vi.fn(async (request) => {
        if (request.method === 'item/tool/call') {
          return {
            contentItems: [
              { type: 'inputText', text: '{"ok":true}' },
            ],
            success: true,
          };
        }

        throw new Error(`Unexpected request: ${request.method}`);
      }),
    });

    const runPromise = client.runTurn({
      prompt: 'Use the ticket lookup tool.',
      cwd: '/tmp/workspace',
      model: 'gpt-5.4',
      approvalPolicy: 'never',
      sandbox: 'workspace-write',
      dynamicTools: [
        {
          name: 'lookup_ticket',
          description: 'Fetch a ticket by id',
          inputSchema: {
            type: 'object',
            properties: { id: { type: 'string' } },
            required: ['id'],
          },
          deferLoading: true,
        },
      ],
    });

    const init = await harness.waitForOutgoing((message) => message.method === 'initialize');
    harness.send({
      id: init.id,
      result: {
        userAgent: 'codex-test',
        codexHome: '/tmp/codex-home',
        platformFamily: 'unix',
        platformOs: 'macos',
      },
    });
    await harness.waitForOutgoing((message) => message.method === 'initialized');

    const threadStart = await harness.waitForOutgoing((message) => message.method === 'thread/start');
    expect(threadStart.params.dynamicTools).toEqual([
      {
        name: 'lookup_ticket',
        description: 'Fetch a ticket by id',
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
        deferLoading: true,
      },
    ]);
    harness.send({
      id: threadStart.id,
      result: {
        thread: {
          id: 'thr-2',
          sessionId: 'sess-2',
          forkedFromId: null,
          preview: 'Use the ticket lookup tool.',
          ephemeral: false,
          modelProvider: 'openai',
          createdAt: 1,
          updatedAt: 1,
          status: 'idle',
          path: null,
          cwd: '/tmp/workspace',
          cliVersion: '0.130.0',
          source: 'appServer',
          threadSource: null,
          agentNickname: null,
          agentRole: null,
          gitInfo: null,
          name: null,
          turns: [],
        },
        model: 'gpt-5.4',
        modelProvider: 'openai',
        serviceTier: null,
        cwd: '/tmp/workspace',
        instructionSources: [],
        approvalPolicy: 'never',
        approvalsReviewer: 'user',
        sandbox: { type: 'workspaceWrite', writableRoots: ['/tmp/workspace'], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
        reasoningEffort: null,
      },
    });

    const turnStart = await harness.waitForOutgoing((message) => message.method === 'turn/start');
    harness.send({
      id: turnStart.id,
      result: {
        turn: {
          id: 'turn-2',
          items: [],
          itemsView: 'full',
          status: 'inProgress',
          error: null,
          startedAt: 1,
          completedAt: null,
          durationMs: null,
        },
      },
    });

    harness.send({
      id: 'srv-1',
      method: 'item/tool/call',
      params: {
        threadId: 'thr-2',
        turnId: 'turn-2',
        callId: 'call-1',
        namespace: null,
        tool: 'lookup_ticket',
        arguments: { id: 'MT-42' },
      },
    });

    const toolResponse = await harness.waitForOutgoing((message) => message.id === 'srv-1' && 'result' in message);
    expect(toolResponse.result).toEqual({
      contentItems: [
        { type: 'inputText', text: '{"ok":true}' },
      ],
      success: true,
    });

    harness.send({
      method: 'turn/completed',
      params: {
        threadId: 'thr-2',
        turn: {
          id: 'turn-2',
          items: [],
          itemsView: 'full',
          status: 'completed',
          error: null,
          startedAt: 1,
          completedAt: 2,
          durationMs: 100,
        },
      },
    });

    const result = await runPromise;
    expect(result.threadId).toBe('thr-2');
    expect(result.turnId).toBe('turn-2');
  });
});
