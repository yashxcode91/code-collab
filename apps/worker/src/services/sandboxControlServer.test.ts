import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import {
  createSandboxControlServer,
  type SandboxControlOps,
  type SandboxControlServerHandle,
} from './sandboxControlServer';

describe('Worker Sandbox & PTY Control Server', () => {
  const prevSecret = process.env.WORKER_CONTROL_SECRET;
  const testSecret = 'worker_control_test_secret_min_32_characters_ok';
  let serverHandle: SandboxControlServerHandle | null = null;
  let fakeOps: SandboxControlOps;
  let lastPtyStdin: PassThrough;
  let lastPtyStdout: PassThrough;
  let resizeSpy: ReturnType<typeof vi.fn>;
  let exitListeners: Array<(code: number) => void>;

  beforeEach(async () => {
    process.env.WORKER_CONTROL_SECRET = testSecret;
    exitListeners = [];
    resizeSpy = vi.fn().mockResolvedValue(undefined);

    fakeOps = {
      startSandboxContainer: vi.fn().mockResolvedValue({
        containerId: 'abc123def456',
        containerName: 'cc-sbx-11111111-22222222',
        internalIp: '172.28.0.9',
        ports: [5173],
      }),
      stopSandboxContainer: vi.fn().mockResolvedValue(undefined),
      inspectSandboxContainerRunning: vi.fn().mockResolvedValue(true),
      getSandboxContainerLogs: vi.fn().mockResolvedValue(['ready on 5173']),
      pruneOrphanSandboxContainers: vi.fn().mockResolvedValue(1),
      spawnSandboxPty: vi.fn().mockImplementation(async () => {
        lastPtyStdin = new PassThrough();
        lastPtyStdout = new PassThrough();
        lastPtyStdin.on('data', (chunk: Buffer) => {
          lastPtyStdout.push(Buffer.from(`echo:${chunk.toString('utf8')}`, 'utf8'));
        });
        return {
          stdin: lastPtyStdin,
          stdout: lastPtyStdout,
          resize: resizeSpy,
          kill: vi.fn(),
          onExit: (listener) => exitListeners.push(listener),
          onError: vi.fn(),
        };
      }),
    };

    serverHandle = await createSandboxControlServer({ port: 0, ops: fakeOps });
  });

  afterEach(async () => {
    if (serverHandle) {
      await serverHandle.close();
      serverHandle = null;
    }
    if (prevSecret === undefined) {
      delete process.env.WORKER_CONTROL_SECRET;
    } else {
      process.env.WORKER_CONTROL_SECRET = prevSecret;
    }
  });

  it('rejects unauthenticated HTTP control calls and non-sandbox container names', async () => {
    const baseUrl = `http://127.0.0.1:${serverHandle!.port}`;

    const unauthRes = await fetch(`${baseUrl}/internal/sandboxes/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ containerName: 'cc-sbx-11111111-22222222' }),
    });
    expect(unauthRes.status).toBe(401);

    const badContainerRes = await fetch(`${baseUrl}/internal/sandboxes/stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-auth': testSecret,
      },
      body: JSON.stringify({ containerName: 'devnolith-prod-postgres' }),
    });
    expect(badContainerRes.status).toBe(400);
    expect(fakeOps.stopSandboxContainer).not.toHaveBeenCalled();
  });

  it('dispatches authenticated sandbox lifecycle operations cleanly', async () => {
    const baseUrl = `http://127.0.0.1:${serverHandle!.port}`;

    const startRes = await fetch(`${baseUrl}/internal/sandboxes/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-auth': testSecret,
      },
      body: JSON.stringify({
        projectId: '11111111-1111-4111-8111-111111111111',
        branchId: '22222222-2222-4222-8222-222222222222',
        primaryPort: 5173,
        memoryLimitMb: 384,
        cpuLimit: 0.5,
      }),
    });
    expect(startRes.status).toBe(200);
    const startJson = (await startRes.json()) as any;
    expect(startJson.ok).toBe(true);
    expect(startJson.data.containerName).toBe('cc-sbx-11111111-22222222');

    const logsRes = await fetch(`${baseUrl}/internal/sandboxes/logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-worker-auth': testSecret,
      },
      body: JSON.stringify({
        containerName: 'cc-sbx-11111111-22222222',
        tail: 50,
      }),
    });
    expect(logsRes.status).toBe(200);
    const logsJson = (await logsRes.json()) as any;
    expect(logsJson.data.lines).toEqual(['ready on 5173']);
  });

  it('rejects unauthorized or arbitrary-container WebSocket PTY upgrades and relays sandbox PTY I/O', async () => {
    const port = serverHandle!.port;

    const unauthStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${port}/internal/terminal?containerName=cc-sbx-11111111-22222222`
      );
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws.on('error', () => undefined);
    });
    expect(unauthStatus).toBe(401);

    const forbiddenStatus = await new Promise<number>((resolve) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${port}/internal/terminal?containerName=devnolith-prod-server`,
        { headers: { 'x-worker-auth': testSecret } }
      );
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode || 0));
      ws.on('error', () => undefined);
    });
    expect(forbiddenStatus).toBe(403);

    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/internal/terminal?containerName=cc-sbx-11111111-22222222&cols=100&rows=30`,
      { headers: { 'x-worker-auth': testSecret } }
    );

    const frames: any[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'resize', cols: 120, rows: 40 }));
        ws.send(JSON.stringify({ type: 'input', data: 'ls\n' }));
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        frames.push(msg);
        if (msg.type === 'output' && msg.data.includes('echo:ls')) {
          resolve();
        }
      });
      ws.on('error', reject);
    });

    expect(resizeSpy).toHaveBeenCalledWith(120, 40);
    expect(frames.some((f) => f.type === 'output' && f.data.includes('echo:ls'))).toBe(
      true
    );
    ws.close();
  });

  it('requires dedicated non-default WORKER_CONTROL_SECRET in production and never falls back to EXECUTION_PUBSUB_SECRET', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevPubSub = process.env.EXECUTION_PUBSUB_SECRET;

    try {
      process.env.NODE_ENV = 'production';
      process.env.EXECUTION_PUBSUB_SECRET = 'some_other_valid_pubsub_secret_min_32_chars_ok';
      delete process.env.WORKER_CONTROL_SECRET;

      await expect(
        createSandboxControlServer({ port: 0, ops: fakeOps })
      ).rejects.toThrow(/WORKER_CONTROL_SECRET/);

      process.env.WORKER_CONTROL_SECRET = 'devnolith_default_pubsub_secret_min_32_chars_ok';
      await expect(
        createSandboxControlServer({ port: 0, ops: fakeOps })
      ).rejects.toThrow(/WORKER_CONTROL_SECRET/);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevPubSub === undefined) delete process.env.EXECUTION_PUBSUB_SECRET;
      else process.env.EXECUTION_PUBSUB_SECRET = prevPubSub;
    }
  });
});
