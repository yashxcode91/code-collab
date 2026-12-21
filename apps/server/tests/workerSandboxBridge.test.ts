import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { prisma } from '@codecollab/database';
import { SandboxManagerService } from '../src/modules/sandbox/sandboxManager.service';
import {
  getWorkerControlAuthHeaders,
  validateWorkerControlConfig,
} from '../src/modules/sandbox/workerControlClient';
import { RemoteWorkerTerminalSpawner } from '../src/modules/terminal/terminal.service';

describe('Remote Worker Sandbox & PTY Bridge (Server -> Worker RPC)', () => {
  const prevUrl = process.env.WORKER_CONTROL_URL;
  const prevSecret = process.env.WORKER_CONTROL_SECRET;
  const testSecret = 'bridge_test_secret_min_32_characters_long_ok';

  let mockWorkerServer: http.Server;
  let mockPort = 0;
  let userId: string;
  let projectId: string;
  let branchId: string;
  const calls: Array<{ url: string; auth: string | undefined; body: any }> = [];
  let receivedPtyInput = '';
  let receivedResize: { cols: number; rows: number } | null = null;

  beforeAll(async () => {
    const suffix = String(Date.now()).slice(-6);
    const user = await prisma.user.create({
      data: {
        email: `bridge_${suffix}@vitest-bridge.codecollab.test`,
        username: `bridge_${suffix}`,
        passwordHash: 'dummy_hash',
      },
    });
    userId = user.id;

    const project = await prisma.project.create({
      data: { name: `Bridge Proj ${suffix}`, ownerId: userId },
    });
    projectId = project.id;

    const branch = await prisma.projectBranch.create({
      data: { projectId, name: 'main', isDefault: true },
    });
    branchId = branch.id;

    const wss = new WebSocketServer({ noServer: true });
    mockWorkerServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = chunks.length
          ? JSON.parse(Buffer.concat(chunks).toString('utf8'))
          : {};
        calls.push({
          url: req.url || '/',
          auth: req.headers['x-worker-auth'] as string | undefined,
          body,
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url === '/internal/sandboxes/start') {
          res.end(
            JSON.stringify({
              ok: true,
              data: {
                containerId: 'deadbeef1234',
                containerName: `cc-sbx-${projectId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}-${branchId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}`,
                internalIp: '172.28.0.42',
                ports: [5173],
              },
            })
          );
          return;
        }
        if (req.url === '/internal/sandboxes/inspect') {
          res.end(JSON.stringify({ ok: true, data: { running: true } }));
          return;
        }
        if (req.url === '/internal/sandboxes/logs') {
          res.end(JSON.stringify({ ok: true, data: { lines: ['worker-log-line'] } }));
          return;
        }
        res.end(JSON.stringify({ ok: true, data: { purgedCount: 0 } }));
      });
    });

    mockWorkerServer.on('upgrade', (req, socket, head) => {
      if (req.headers['x-worker-auth'] !== testSecret) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.send(JSON.stringify({ type: 'output', data: 'sh-5.2$ ' }));
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'input') {
            receivedPtyInput += msg.data;
            ws.send(JSON.stringify({ type: 'output', data: `ran:${msg.data}` }));
          } else if (msg.type === 'resize') {
            receivedResize = { cols: msg.cols, rows: msg.rows };
          }
        });
      });
    });

    await new Promise<void>((resolve) => {
      mockWorkerServer.listen(0, '127.0.0.1', () => {
        mockPort = (mockWorkerServer.address() as any).port;
        resolve();
      });
    });

    process.env.WORKER_CONTROL_URL = `http://127.0.0.1:${mockPort}`;
    process.env.WORKER_CONTROL_SECRET = testSecret;
  });

  afterAll(async () => {
    if (prevUrl === undefined) delete process.env.WORKER_CONTROL_URL;
    else process.env.WORKER_CONTROL_URL = prevUrl;

    if (prevSecret === undefined) delete process.env.WORKER_CONTROL_SECRET;
    else process.env.WORKER_CONTROL_SECRET = prevSecret;

    await new Promise<void>((resolve) => mockWorkerServer.close(() => resolve()));

    await prisma.previewSandbox.deleteMany({ where: { projectId } });
    await prisma.projectBranch.deleteMany({ where: { projectId } });
    await prisma.project.deleteMany({ where: { id: projectId } });
    await prisma.user.deleteMany({ where: { id: userId } });
  });

  it('delegates sandbox start, logs, and stop to worker control server when WORKER_CONTROL_URL is set', async () => {
    const manager = new SandboxManagerService();
    manager.stopReaper();

    const started = await manager.startSandbox({
      projectId,
      branchId,
      userId,
      primaryPort: 5173,
    });
    expect(started.status).toBe('RUNNING');
    expect(started.internalIp).toBe('172.28.0.42');

    const logs = await manager.getSandboxLogs(projectId, branchId, 20);
    expect(logs).toEqual(['worker-log-line']);

    const stopped = await manager.stopSandbox(projectId, branchId);
    expect(stopped.status).toBe('STOPPED');

    expect(calls.every((c) => c.auth === testSecret)).toBe(true);
    expect(
      calls
        .map((c) => c.url)
        .filter((url) => url !== '/internal/sandboxes/prune-orphans')
    ).toEqual([
      '/internal/sandboxes/start',
      '/internal/sandboxes/logs',
      '/internal/sandboxes/stop',
    ]);
  });

  it('spawns and interacts with remote worker PTY over authenticated WebSocket', async () => {
    const spawner = new RemoteWorkerTerminalSpawner();
    const containerName = 'cc-sbx-11111111-22222222';
    const proc = await spawner.spawn(containerName, 80, 24);

    let output = '';
    await new Promise<void>((resolve) => {
      proc.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
        if (output.includes('ran:pwd\r')) {
          resolve();
        }
      });
      proc.stdin.write('pwd\r');
    });

    await spawner.resize(containerName, 140, 42);
    await new Promise((r) => setTimeout(r, 30));

    expect(receivedPtyInput).toBe('pwd\r');
    expect(receivedResize).toEqual({ cols: 140, rows: 42 });
    proc.kill();
  });

  it('requires dedicated non-default WORKER_CONTROL_SECRET in production and ignores EXECUTION_PUBSUB_SECRET fallback', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecretBackup = process.env.WORKER_CONTROL_SECRET;
    const prevPubSub = process.env.EXECUTION_PUBSUB_SECRET;

    try {
      process.env.NODE_ENV = 'production';
      process.env.EXECUTION_PUBSUB_SECRET = 'some_other_valid_pubsub_secret_min_32_chars_ok';
      delete process.env.WORKER_CONTROL_SECRET;

      expect(() => validateWorkerControlConfig()).toThrow(/WORKER_CONTROL_SECRET/);
      expect(() => getWorkerControlAuthHeaders()).toThrow(/WORKER_CONTROL_SECRET/);

      process.env.WORKER_CONTROL_SECRET = 'devnolith_default_pubsub_secret_min_32_chars_ok';
      expect(() => validateWorkerControlConfig()).toThrow(/WORKER_CONTROL_SECRET/);

      process.env.WORKER_CONTROL_SECRET = 'dedicated_worker_control_secret_32_chars_minimum';
      expect(() => validateWorkerControlConfig()).not.toThrow();
      expect(getWorkerControlAuthHeaders()).toEqual({
        'x-worker-auth': 'dedicated_worker_control_secret_32_chars_minimum',
      });
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevSecretBackup === undefined) delete process.env.WORKER_CONTROL_SECRET;
      else process.env.WORKER_CONTROL_SECRET = prevSecretBackup;
      if (prevPubSub === undefined) delete process.env.EXECUTION_PUBSUB_SECRET;
      else process.env.EXECUTION_PUBSUB_SECRET = prevPubSub;
    }
  });
});
