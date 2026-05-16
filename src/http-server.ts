import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { secureHeaders } from 'hono/secure-headers';
import { homedir } from 'node:os';
import { open, readdir, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Orchestrator } from './orchestrator.js';
import { createLogger } from './logger.js';
import { SSEBroadcaster } from './sse-broadcaster.js';
import { withTimeout, TimeoutError } from './snapshot-timeout.js';
import type { EventBus } from './event-bus.js';
import type { OrchestratorSnapshot, SnapshotRunningEntry, SnapshotRetryEntry, haticeEvents } from './types.js';
import { renderCodexJsonlViewer, renderLiveDashboard } from './dashboard-template.js';

export interface HttpServerOptions {
  workspaceRootDir?: string | null;
  codexSessionsRoot?: string;
  codexJsonlPollMs?: number;
}

export class HttpServer {
  private app: Hono;
  private orchestrator: Pick<Orchestrator, 'getState' | 'refresh' | 'stopRunningIssue'>;
  private host: string;
  private port: number;
  private log;
  private server: ReturnType<typeof serve> | null = null;
  private sseBroadcaster: SSEBroadcaster | null = null;
  private eventBus: EventBus<haticeEvents> | null = null;
  private workspaceRootDir: string | null;
  private codexSessionsRoot: string;
  private codexJsonlPollMs: number;

  static SNAPSHOT_TIMEOUT_MS = 15000;

  constructor(
    orchestrator: Pick<Orchestrator, 'getState' | 'refresh' | 'stopRunningIssue'>,
    port: number,
    host = '127.0.0.1',
    eventBus?: EventBus<haticeEvents>,
    options: HttpServerOptions = {},
  ) {
    this.orchestrator = orchestrator;
    this.port = port;
    this.host = host;
    this.log = createLogger({ component: 'http-server' });
    this.app = new Hono();
    this.app.use('*', secureHeaders());
    this.workspaceRootDir = options.workspaceRootDir ? resolve(options.workspaceRootDir) : null;
    this.codexSessionsRoot = resolve(options.codexSessionsRoot ?? join(homedir(), '.codex', 'sessions'));
    this.codexJsonlPollMs = Math.max(50, options.codexJsonlPollMs ?? 500);

    if (eventBus) {
      this.eventBus = eventBus;
      this.sseBroadcaster = new SSEBroadcaster();
      this.eventBus.onAny((event: string, ...args: unknown[]) => {
        this.sseBroadcaster!.broadcast(event, args);
      });
    }

    this.setupRoutes();
  }

  private setupRoutes(): void {
    // HTML dashboard — uses Tailwind-based live template
    this.app.get('/', (c) => {
      const snapshot = this.orchestrator.getState().snapshot();
      return c.html(renderLiveDashboard(snapshot));
    });

    this.app.get('/codex-jsonl/view', (c) => {
      const identifier = c.req.query('identifier')?.trim();
      if (!identifier) {
        return c.text('identifier query parameter is required', 400);
      }

      return c.html(renderCodexJsonlViewer(identifier));
    });

    // SSE endpoint — real-time events
    if (this.sseBroadcaster) {
      const broadcaster = this.sseBroadcaster;
      this.app.get('/api/v1/events', (_c) => {
        let clientId: string;
        const stream = new ReadableStream({
          start(controller) {
            clientId = crypto.randomUUID();
            const encoder = new TextEncoder();
            const writer = new WritableStream({
              write(chunk) {
                try {
                  controller.enqueue(encoder.encode(chunk));
                } catch {
                  // Stream closed
                }
              },
            }).getWriter();
            broadcaster.addClient(clientId, writer);
          },
          cancel() {
            broadcaster.removeClient(clientId);
          },
        });

        return new Response(stream, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
          },
        });
      });
    }

    // JSON API — full state
    this.app.get('/api/v1/state', async (c) => {
      try {
        const snapshot = await withTimeout(
          () => this.orchestrator.getState().snapshot(),
          HttpServer.SNAPSHOT_TIMEOUT_MS,
        );
        return c.json(snapshot);
      } catch (err) {
        if (err instanceof TimeoutError) {
          return c.json({ error: 'Snapshot timeout' }, 503);
        }
        throw err;
      }
    });

    this.app.get('/api/v1/codex-jsonl', async (c) => {
      const identifier = c.req.query('identifier')?.trim();
      if (!identifier) {
        return c.json({ error: 'identifier query parameter is required' }, 400);
      }

      const rolloutPath = await this.findLatestCodexRollout(identifier);
      if (!rolloutPath) {
        return c.json({ error: 'Codex rollout not found' }, 404);
      }

      const follow = c.req.query('follow') !== '0';
      const headers = {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache',
      };

      if (!follow) {
        const content = await readFile(rolloutPath, 'utf8');
        return new Response(content, { headers });
      }

      return new Response(this.streamCodexJsonl(rolloutPath, identifier), {
        headers: {
          ...headers,
          'Connection': 'keep-alive',
        },
      });
    });

    // JSON API — single issue lookup
    this.app.get('/api/v1/:id', async (c) => {
      const id = c.req.param('id');
      let snapshot: OrchestratorSnapshot;
      try {
        snapshot = await withTimeout(
          () => this.orchestrator.getState().snapshot(),
          HttpServer.SNAPSHOT_TIMEOUT_MS,
        );
      } catch (err) {
        if (err instanceof TimeoutError) {
          return c.json({ error: 'Snapshot timeout' }, 503);
        }
        throw err;
      }
      const entry = snapshot.running.find((r: SnapshotRunningEntry) => r.issueId === id);
      if (!entry) {
        const retrying = snapshot.retrying.find((r: SnapshotRetryEntry) => r.issueId === id);
        if (retrying) return c.json(retrying);
        return c.json({ error: 'Issue not found' }, 404);
      }
      return c.json(entry);
    });

    // JSON API — force refresh
    this.app.post('/api/v1/refresh', async (c) => {
      await this.orchestrator.refresh();
      return c.json({ ok: true });
    });

    this.app.post('/api/v1/stop', async (c) => {
      const payload: { identifier?: unknown; issueId?: unknown } = await c.req.json().catch(() => ({}));
      const identifier = typeof payload.identifier === 'string' ? payload.identifier.trim() : '';
      const issueId = typeof payload.issueId === 'string' ? payload.issueId.trim() : '';
      const target = identifier || issueId;

      if (!target) {
        return c.json({ error: 'identifier or issueId is required' }, 400);
      }

      const stopped = await this.orchestrator.stopRunningIssue(target);
      if (!stopped) {
        return c.json({ error: 'Running issue not found' }, 404);
      }

      return c.json({ ok: true });
    });
  }

  getApp(): Hono {
    return this.app;
  }

  async start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = serve({ fetch: this.app.fetch, port: this.port, hostname: this.host }, () => {
        this.log.info({ port: this.port, host: this.host }, 'HTTP server started');
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.log.info('HTTP server stopped');
  }

  private async findLatestCodexRollout(identifier: string): Promise<string | null> {
    const workspaceRootDir = this.workspaceRootDir;
    if (!workspaceRootDir) {
      return null;
    }

    const workspacePath = resolve(workspaceRootDir, sanitizeWorkspaceIdentifier(identifier));
    const candidateWorkspaces = [workspacePath];
    try {
      const realWorkspacePath = await realpath(workspacePath);
      if (!candidateWorkspaces.includes(realWorkspacePath)) {
        candidateWorkspaces.push(realWorkspacePath);
      }
    } catch {
      // Workspace may not exist yet; the logical path is still the primary lookup key.
    }

    const rolloutFiles = await this.collectRolloutFiles(this.codexSessionsRoot);
    const cwdMarkers = candidateWorkspaces.map((candidate) => `"cwd":${JSON.stringify(candidate)}`);

    for (const file of rolloutFiles) {
      try {
        const header = await readFirstChunk(file.path, 8192);
        if (!header.includes('"originator":"hatice"')) continue;
        if (cwdMarkers.some((marker) => header.includes(marker))) {
          return file.path;
        }
      } catch {
        // Ignore unreadable or concurrently-rotated files.
      }
    }

    return null;
  }

  private async collectRolloutFiles(dir: string): Promise<Array<{ path: string; mtimeMs: number }>> {
    const entries = await readdir(dir, { withFileTypes: true });
    const files: Array<{ path: string; mtimeMs: number }> = [];

    for (const entry of entries) {
      const entryPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...await this.collectRolloutFiles(entryPath));
        continue;
      }
      if (!entry.isFile() || !entry.name.startsWith('rollout-') || !entry.name.endsWith('.jsonl')) {
        continue;
      }
      try {
        const file = await open(entryPath, 'r');
        try {
          const stat = await file.stat();
          files.push({ path: entryPath, mtimeMs: stat.mtimeMs });
        } finally {
          await file.close();
        }
      } catch {
        // Ignore files that disappear mid-scan.
      }
    }

    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return files;
  }

  private streamCodexJsonl(rolloutPath: string, identifier: string): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | null = null;
    let position = 0;
    let closed = false;

    const flushChunk = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
      const file = await open(rolloutPath, 'r');
      try {
        const stat = await file.stat();
        if (stat.size > position) {
          const nextChunkSize = stat.size - position;
          const buffer = Buffer.alloc(nextChunkSize);
          const { bytesRead } = await file.read(buffer, 0, nextChunkSize, position);
          if (bytesRead > 0) {
            position += bytesRead;
            controller.enqueue(encoder.encode(buffer.subarray(0, bytesRead).toString('utf8')));
          }
        }
      } finally {
        await file.close();
      }
    };

    const closeStream = (controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (closed) return;
      closed = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      controller.close();
    };

    return new ReadableStream<Uint8Array>({
      start: async (controller) => {
        try {
          await flushChunk(controller);
          if (!this.isIdentifierRunning(identifier)) {
            closeStream(controller);
            return;
          }

          timer = setInterval(() => {
            void (async () => {
              try {
                await flushChunk(controller);
                if (!this.isIdentifierRunning(identifier)) {
                  closeStream(controller);
                }
              } catch (err) {
                if (timer) {
                  clearInterval(timer);
                  timer = null;
                }
                if (!closed) {
                  closed = true;
                  controller.error(err);
                }
              }
            })();
          }, this.codexJsonlPollMs);
        } catch (err) {
          closed = true;
          controller.error(err);
        }
      },
      cancel: () => {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      },
    });
  }

  private isIdentifierRunning(identifier: string): boolean {
    const snapshot = this.orchestrator.getState().snapshot();
    return snapshot.running.some((entry) => entry.identifier === identifier || entry.issueId === identifier);
  }
}

async function readFirstChunk(filePath: string, byteLength: number): Promise<string> {
  const file = await open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(byteLength);
    const { bytesRead } = await file.read(buffer, 0, byteLength, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await file.close();
  }
}

function sanitizeWorkspaceIdentifier(identifier: string): string {
  return identifier.replace(/[^A-Za-z0-9._-]/g, '_') || '_';
}
