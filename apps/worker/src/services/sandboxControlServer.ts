import { createHmac, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  assertValidSandboxContainerName,
  getSandboxContainerLogs,
  inspectSandboxContainerRunning,
  pruneOrphanSandboxContainers,
  SANDBOX_CONTAINER_NAME_RE,
  spawnSandboxPty,
  startSandboxContainer,
  stopSandboxContainer,
  type WorkerPtyProcess,
} from './sandboxControl';

const StartSandboxBodySchema = z.object({
  projectId: z.string().uuid(),
  branchId: z.string().uuid(),
  primaryPort: z.number().int().min(1024).max(65535).default(5173),
  memoryLimitMb: z.number().int().min(64).max(1024).default(384),
  cpuLimit: z.number().min(0.1).max(2).default(0.5),
  command: z.string().max(1000).optional(),
});

const ContainerNameBodySchema = z.object({
  containerName: z.string().regex(SANDBOX_CONTAINER_NAME_RE),
});

const LogsBodySchema = z.object({
  containerName: z.string().regex(SANDBOX_CONTAINER_NAME_RE),
  tail: z.number().int().min(1).max(2000).default(100),
});

const PruneOrphansBodySchema = z.object({
  activeContainerNames: z.array(z.string().regex(SANDBOX_CONTAINER_NAME_RE)),
});

const TerminalClientFrameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('input'),
    data: z.string().max(32 * 1024),
  }),
  z.object({
    type: z.literal('resize'),
    cols: z.number().int().min(10).max(500),
    rows: z.number().int().min(5).max(200),
  }),
]);

export interface SandboxControlServerHandle {
  port: number;
  close: () => Promise<void>;
}

const KNOWN_INSECURE_DEFAULTS = new Set([
  'devnolith_default_pubsub_secret_min_32_chars_ok',
  'devnolith_default_access_secret_min_32_chars_ok',
]);

const getControlSecret = (): string | null => {
  const raw = process.env.WORKER_CONTROL_SECRET?.trim() ?? '';
  return raw.length > 0 ? raw : null;
};

const hashDigest = (value: string): Buffer =>
  createHmac('sha256', 'codecollab-worker-control-auth').update(value, 'utf8').digest();

export const isWorkerControlRequestAuthorized = (
  headerValue: string | string[] | undefined,
  expectedSecret: string | null
): boolean => {
  if (!expectedSecret) {
    return process.env.NODE_ENV !== 'production';
  }
  const provided = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!provided || typeof provided !== 'string') return false;
  return timingSafeEqual(hashDigest(provided), hashDigest(expectedSecret));
};

const readJsonBody = (req: http.IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const MAX_BODY_BYTES = 64 * 1024;

    req.on('data', (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body exceeds limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });

const sendJson = (
  res: http.ServerResponse,
  statusCode: number,
  body: unknown
): void => {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
};

export interface SandboxControlOps {
  startSandboxContainer: typeof startSandboxContainer;
  stopSandboxContainer: typeof stopSandboxContainer;
  inspectSandboxContainerRunning: typeof inspectSandboxContainerRunning;
  getSandboxContainerLogs: typeof getSandboxContainerLogs;
  pruneOrphanSandboxContainers: typeof pruneOrphanSandboxContainers;
  spawnSandboxPty: typeof spawnSandboxPty;
}

const DEFAULT_OPS: SandboxControlOps = {
  startSandboxContainer,
  stopSandboxContainer,
  inspectSandboxContainerRunning,
  getSandboxContainerLogs,
  pruneOrphanSandboxContainers,
  spawnSandboxPty,
};

/**
 * Starts the internal HTTP + WebSocket control server inside `worker` so `server`
 * never mounts `/var/run/docker.sock` or `/tmp/devnolith-sandboxes`.
 */
export const createSandboxControlServer = async (options?: {
  port?: number;
  ops?: SandboxControlOps;
}): Promise<SandboxControlServerHandle> => {
  const secret = getControlSecret();
  if (
    process.env.NODE_ENV === 'production' &&
    (!secret || secret.length < 32 || KNOWN_INSECURE_DEFAULTS.has(secret))
  ) {
    throw new Error(
      'Dedicated WORKER_CONTROL_SECRET (min 32 chars) is required in production'
    );
  }

  const ops = options?.ops ?? DEFAULT_OPS;
  const activePtys = new Set<WorkerPtyProcess>();
  const wss = new WebSocketServer({ noServer: true });

  const httpServer = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;

    if (req.method === 'GET' && pathname === '/internal/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (!isWorkerControlRequestAuthorized(req.headers['x-worker-auth'], secret)) {
      sendJson(res, 401, { error: 'Unauthorized worker control request' });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 404, { error: 'Not Found' });
      return;
    }

    let rawBody: unknown;
    try {
      rawBody = await readJsonBody(req);
    } catch (err: any) {
      sendJson(res, 400, { error: err?.message || 'Bad Request' });
      return;
    }

    try {
      if (pathname === '/internal/sandboxes/start') {
        const parsed = StartSandboxBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          sendJson(res, 400, { error: parsed.error.issues[0]?.message || 'Invalid input' });
          return;
        }
        const started = await ops.startSandboxContainer(parsed.data);
        sendJson(res, 200, { ok: true, data: started });
        return;
      }

      if (pathname === '/internal/sandboxes/stop') {
        const parsed = ContainerNameBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          sendJson(res, 400, { error: 'Invalid containerName' });
          return;
        }
        await ops.stopSandboxContainer(parsed.data.containerName);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/internal/sandboxes/inspect') {
        const parsed = ContainerNameBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          sendJson(res, 400, { error: 'Invalid containerName' });
          return;
        }
        const running = await ops.inspectSandboxContainerRunning(
          parsed.data.containerName
        );
        sendJson(res, 200, { ok: true, data: { running } });
        return;
      }

      if (pathname === '/internal/sandboxes/logs') {
        const parsed = LogsBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          sendJson(res, 400, { error: 'Invalid logs payload' });
          return;
        }
        const lines = await ops.getSandboxContainerLogs(
          parsed.data.containerName,
          parsed.data.tail
        );
        sendJson(res, 200, { ok: true, data: { lines } });
        return;
      }

      if (pathname === '/internal/sandboxes/prune-orphans') {
        const parsed = PruneOrphansBodySchema.safeParse(rawBody);
        if (!parsed.success) {
          sendJson(res, 400, { error: 'Invalid activeContainerNames payload' });
          return;
        }
        const purgedCount = await ops.pruneOrphanSandboxContainers(
          parsed.data.activeContainerNames
        );
        sendJson(res, 200, { ok: true, data: { purgedCount } });
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err: any) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : 'Worker sandbox error',
      });
    }
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    if (parsedUrl.pathname !== '/internal/terminal') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!isWorkerControlRequestAuthorized(req.headers['x-worker-auth'], secret)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const containerName = parsedUrl.searchParams.get('containerName') || '';
    try {
      assertValidSandboxContainerName(containerName);
    } catch {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const cols = Number(parsedUrl.searchParams.get('cols') || 80);
    const rows = Number(parsedUrl.searchParams.get('rows') || 24);

    wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
      let pty: WorkerPtyProcess | null = null;
      let closed = false;

      const sendFrame = (payload: Record<string, unknown>) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
        }
      };

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (pty) {
          activePtys.delete(pty);
          pty.kill();
          pty = null;
        }
      };

      void ops
        .spawnSandboxPty(containerName, cols, rows)
        .then((spawned) => {
          if (closed || ws.readyState !== WebSocket.OPEN) {
            spawned.kill();
            return;
          }
          pty = spawned;
          activePtys.add(spawned);

          spawned.stdout.on('data', (chunk: Buffer) => {
            sendFrame({ type: 'output', data: chunk.toString('utf8') });
          });

          spawned.onExit((exitCode) => {
            sendFrame({ type: 'exit', exitCode });
            cleanup();
            if (ws.readyState === WebSocket.OPEN) {
              ws.close();
            }
          });

          spawned.onError((err) => {
            sendFrame({ type: 'error', message: err.message });
            cleanup();
            if (ws.readyState === WebSocket.OPEN) {
              ws.close();
            }
          });
        })
        .catch((err) => {
          sendFrame({
            type: 'error',
            message: err instanceof Error ? err.message : 'Failed to spawn PTY',
          });
          if (ws.readyState === WebSocket.OPEN) {
            ws.close();
          }
        });

      ws.on('message', (raw) => {
        if (!pty) return;
        try {
          const parsed = TerminalClientFrameSchema.safeParse(
            JSON.parse(raw.toString())
          );
          if (!parsed.success) return;
          if (parsed.data.type === 'input') {
            if (pty.stdin.writable) {
              pty.stdin.write(parsed.data.data);
            }
          } else if (parsed.data.type === 'resize') {
            void pty.resize(parsed.data.cols, parsed.data.rows);
          }
        } catch {
          // Ignore malformed control frames
        }
      });

      ws.on('close', cleanup);
      ws.on('error', cleanup);
    });
  });

  const listenPort = options?.port ?? Number(process.env.WORKER_CONTROL_PORT || 4001);
  await new Promise<void>((resolve) => {
    httpServer.listen(listenPort, '0.0.0.0', () => resolve());
  });

  const address = httpServer.address();
  const actualPort =
    typeof address === 'object' && address ? address.port : listenPort;

  return {
    port: actualPort,
    close: async () => {
      for (const pty of activePtys) {
        pty.kill();
      }
      activePtys.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
};
