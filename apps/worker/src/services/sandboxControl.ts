import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, type Readable, type Writable } from 'node:stream';
import { promisify } from 'node:util';
import { prisma } from '@codecollab/database';

const execFileAsync = promisify(execFile);

export const SANDBOX_NETWORK_NAME = 'codecollab-sandbox';
export const DEFAULT_SANDBOX_IMAGE =
  process.env.SANDBOX_RUNNER_IMAGE || 'codecollab-runner-node:v1';

/** Strict allowlist matching only CodeCollab sandbox containers (`cc-sbx-<proj>-<branch>`). */
export const SANDBOX_CONTAINER_NAME_RE =
  /^cc-sbx-[a-zA-Z0-9]{1,16}-[a-zA-Z0-9]{1,16}$/;

export interface DockerCliResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface StartSandboxContainerInput {
  projectId: string;
  branchId: string;
  primaryPort: number;
  memoryLimitMb: number;
  cpuLimit: number;
  command?: string;
}

export interface StartedSandboxContainer {
  containerId: string;
  containerName: string;
  internalIp: string | null;
  ports: number[];
}

export interface WorkerPtyProcess {
  stdin: Writable;
  stdout: Readable;
  resize: (cols: number, rows: number) => Promise<void>;
  kill: () => void;
  onExit: (listener: (code: number) => void) => void;
  onError: (listener: (err: Error) => void) => void;
}

export const assertValidSandboxContainerName = (name: string): string => {
  if (!SANDBOX_CONTAINER_NAME_RE.test(name)) {
    throw new Error(`Invalid sandbox container name: "${name}"`);
  }
  return name;
};

export const buildSandboxContainerName = (
  projectId: string,
  branchId: string
): string => {
  const cleanProj = projectId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  const cleanBranch = branchId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  return assertValidSandboxContainerName(`cc-sbx-${cleanProj}-${cleanBranch}`);
};

const runDockerCli = async (args: string[]): Promise<DockerCliResult> => {
  try {
    const { stdout, stderr } = await execFileAsync('docker', args, {
      timeout: 30_000,
      maxBuffer: 5 * 1024 * 1024,
    });
    return {
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      exitCode: 0,
    };
  } catch (err: any) {
    return {
      stdout: (err.stdout || '').trim(),
      stderr: (err.stderr || err.message || '').trim(),
      exitCode:
        typeof err.code === 'number'
          ? err.code
          : typeof err.status === 'number'
            ? err.status
            : 1,
    };
  }
};

const ensureSandboxNetwork = async (): Promise<void> => {
  const inspectResult = await runDockerCli([
    'network',
    'inspect',
    SANDBOX_NETWORK_NAME,
  ]);
  if (inspectResult.exitCode === 0) return;

  const createResult = await runDockerCli([
    'network',
    'create',
    '--driver',
    'bridge',
    SANDBOX_NETWORK_NAME,
  ]);
  if (
    createResult.exitCode !== 0 &&
    !createResult.stderr.includes('already exists')
  ) {
    throw new Error(
      `Failed to initialize sandbox network: ${createResult.stderr}`
    );
  }
};

/**
 * Queries branch files from PostgreSQL and syncs them into the host sandbox workspace directory
 * mounted by Docker sibling preview containers.
 */
export const syncBranchFilesToWorkspace = async (
  projectId: string,
  branchId: string
): Promise<string> => {
  const files = await prisma.projectFile.findMany({
    where: { branchId },
    select: {
      id: true,
      parentId: true,
      name: true,
      nodeType: true,
      content: true,
    },
  });

  const baseSandboxDir =
    process.env.SANDBOX_WORKSPACE_DIR ||
    path.join(os.tmpdir(), 'codecollab-sandboxes');
  const hostWorkspaceDir = path.join(baseSandboxDir, projectId, branchId);

  await fs.mkdir(baseSandboxDir, { recursive: true, mode: 0o777 }).catch(() => undefined);
  await fs.mkdir(hostWorkspaceDir, { recursive: true, mode: 0o777 });
  await fs.chmod(hostWorkspaceDir, 0o777).catch(() => undefined);

  const byId = new Map<string, (typeof files)[number]>();
  for (const f of files) {
    byId.set(f.id, f);
  }

  let hasIndexHtml = false;

  for (const file of files) {
    if (file.nodeType !== 'FILE') continue;

    const segments: string[] = [];
    let cursor: string | null = file.id;
    let depth = 0;
    while (cursor && depth < 50) {
      depth += 1;
      const node = byId.get(cursor);
      if (!node) break;
      segments.unshift(node.name);
      cursor = node.parentId;
    }

    const relativePath = segments.join('/');
    if (relativePath === 'index.html') hasIndexHtml = true;

    const targetFilePath = path.normalize(path.join(hostWorkspaceDir, relativePath));
    if (!targetFilePath.startsWith(hostWorkspaceDir)) {
      continue;
    }

    await fs.mkdir(path.dirname(targetFilePath), { recursive: true, mode: 0o777 });
    await fs.chmod(path.dirname(targetFilePath), 0o777).catch(() => undefined);
    await fs.writeFile(targetFilePath, file.content, 'utf8');
    await fs.chmod(targetFilePath, 0o666).catch(() => undefined);
  }

  if (!hasIndexHtml) {
    const defaultIndexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CodeCollab Live Preview</title>
  <style>
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0b0f19;
      color: #f8fafc;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 24px;
      box-sizing: border-box;
      text-align: center;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      border-radius: 9999px;
      background: rgba(251, 146, 60, 0.15);
      border: 1px solid rgba(251, 146, 60, 0.3);
      color: #fb923c;
      font-size: 12px;
      font-weight: 600;
      margin-bottom: 20px;
    }
    .badge::before {
      content: "";
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #22c55e;
      box-shadow: 0 0 10px #22c55e;
    }
    h1 {
      font-size: 28px;
      font-weight: 700;
      margin: 0 0 12px;
      letter-spacing: -0.02em;
    }
    p {
      color: #94a3b8;
      font-size: 15px;
      max-width: 480px;
      line-height: 1.6;
      margin: 0 0 28px;
    }
    .code-box {
      background: #111827;
      border: 1px solid #1f2937;
      border-radius: 8px;
      padding: 14px 20px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      color: #e5e7eb;
    }
  </style>
</head>
<body>
  <div class="badge">Sandbox Container Active</div>
  <h1>Your CodeCollab Project is Live!</h1>
  <p>Create an <code>index.html</code> or <code>package.json</code> in the Studio File Tree to preview your web application in real time.</p>
  <div class="code-box">Isolated Bridge: codecollab-sandbox &bull; Port: 5173</div>
</body>
</html>`;
    await fs.writeFile(
      path.join(hostWorkspaceDir, 'index.html'),
      defaultIndexHtml,
      'utf8'
    );
    await fs.chmod(path.join(hostWorkspaceDir, 'index.html'), 0o666).catch(() => undefined);
  }

  const serverScript = `// CodeCollab Built-in Preview Static Server
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = parseInt(process.env.PORT || '5173', 10);
const ROOT = process.cwd();

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  try {
    const parsedUrl = new URL(req.url, 'http://localhost');
    let targetPath = decodeURIComponent(parsedUrl.pathname);
    if (targetPath.endsWith('/')) {
      targetPath += 'index.html';
    }

    const safePath = path.normalize(path.join(ROOT, targetPath));
    if (!safePath.startsWith(ROOT)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('Access Denied');
    }

    fs.stat(safePath, (err, stats) => {
      if (err || !stats.isFile()) {
        const indexPath = path.join(ROOT, 'index.html');
        if (fs.existsSync(indexPath)) {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'X-CodeCollab-Fallback': 'spa-index',
          });
          return fs.createReadStream(indexPath).pipe(res);
        }
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('File Not Found');
      }

      const ext = path.extname(safePath).toLowerCase();
      const contentType = MIME_MAP[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      fs.createReadStream(safePath).pipe(res);
    });
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('[CodeCollab Sandbox] Preview server listening on 0.0.0.0:' + PORT);
});
`;

  await fs.writeFile(
    path.join(hostWorkspaceDir, '_codecollab_serve.js'),
    serverScript,
    'utf8'
  );
  await fs.chmod(path.join(hostWorkspaceDir, '_codecollab_serve.js'), 0o666).catch(() => undefined);

  return hostWorkspaceDir;
};

export const startSandboxContainer = async (
  input: StartSandboxContainerInput
): Promise<StartedSandboxContainer> => {
  const containerName = buildSandboxContainerName(input.projectId, input.branchId);

  await ensureSandboxNetwork();
  const hostWorkspaceDir = await syncBranchFilesToWorkspace(
    input.projectId,
    input.branchId
  );

  await runDockerCli(['rm', '-f', containerName]);

  const runArgs = [
    'run',
    '-d',
    '--name',
    containerName,
    '--network',
    SANDBOX_NETWORK_NAME,
    '-p',
    `127.0.0.1::${input.primaryPort}`,
    '-m',
    `${input.memoryLimitMb}m`,
    '--memory-swap',
    `${input.memoryLimitMb}m`,
    '--cpus',
    `${input.cpuLimit}`,
    '--cpu-shares',
    '256',
    '--pids-limit',
    '128',
    '--ulimit',
    'core=0:0',
    '--ulimit',
    'nofile=2048:4096',
    '--add-host',
    '169.254.169.254:127.0.0.1',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=64m',
    '--security-opt',
    'no-new-privileges:true',
    '--cap-drop=ALL',
    '-v',
    `${hostWorkspaceDir}:/workspace:rw`,
    '-w',
    '/workspace',
    '--restart',
    'no',
    DEFAULT_SANDBOX_IMAGE,
  ];

  if (input.command && input.command.trim().length > 0) {
    runArgs.push('sh', '-c', input.command.trim());
  } else {
    runArgs.push('node', '_codecollab_serve.js');
  }

  const runResult = await runDockerCli(runArgs);
  if (runResult.exitCode !== 0) {
    throw new Error(`Failed to launch sandbox container: ${runResult.stderr}`);
  }

  const containerId = runResult.stdout.slice(0, 12);
  const inspectNet = await runDockerCli([
    'inspect',
    containerName,
    '--format',
    '{{json .NetworkSettings}}',
  ]);

  let internalIp: string | null = null;
  if (inspectNet.exitCode === 0) {
    try {
      const netSettings = JSON.parse(inspectNet.stdout);
      internalIp =
        netSettings.Networks?.[SANDBOX_NETWORK_NAME]?.IPAddress || null;
    } catch {
      // Fall back cleanly if inspect output cannot be parsed
    }
  }

  return {
    containerId,
    containerName,
    internalIp,
    ports: [input.primaryPort],
  };
};

export const stopSandboxContainer = async (containerName: string): Promise<void> => {
  assertValidSandboxContainerName(containerName);
  await runDockerCli(['stop', '-t', '2', containerName]);
  await runDockerCli(['rm', '-f', containerName]);
};

export const inspectSandboxContainerRunning = async (
  containerName: string
): Promise<boolean> => {
  assertValidSandboxContainerName(containerName);
  const inspectResult = await runDockerCli([
    'inspect',
    '-f',
    '{{.State.Running}}',
    containerName,
  ]);
  return inspectResult.exitCode === 0 && inspectResult.stdout === 'true';
};

export const getSandboxContainerLogs = async (
  containerName: string,
  tail: number
): Promise<string[]> => {
  assertValidSandboxContainerName(containerName);
  const clampedTail = Math.max(1, Math.min(tail, 2000));
  const logResult = await runDockerCli([
    'logs',
    '--tail',
    String(clampedTail),
    containerName,
  ]);
  const combined = `${logResult.stdout}\n${logResult.stderr}`.trim();
  return combined ? combined.split('\n') : [];
};

export const pruneOrphanSandboxContainers = async (
  activeContainerNames: string[]
): Promise<number> => {
  const activeSet = new Set(
    activeContainerNames.map((name) => assertValidSandboxContainerName(name))
  );

  const psResult = await runDockerCli([
    'ps',
    '--filter',
    'name=cc-sbx-',
    '--format',
    '{{.Names}}',
  ]);
  if (psResult.exitCode !== 0 || !psResult.stdout) {
    return 0;
  }

  const running = psResult.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((name) => SANDBOX_CONTAINER_NAME_RE.test(name));

  let purged = 0;
  for (const name of running) {
    if (!activeSet.has(name)) {
      await runDockerCli(['rm', '-f', name]);
      purged += 1;
    }
  }
  return purged;
};

/**
 * Spawns an unprivileged PTY inside a validated `cc-sbx-*` container over `/var/run/docker.sock`.
 */
export const spawnSandboxPty = async (
  containerName: string,
  cols: number,
  rows: number
): Promise<WorkerPtyProcess> => {
  assertValidSandboxContainerName(containerName);
  const safeCols = Math.max(10, Math.min(cols, 500));
  const safeRows = Math.max(5, Math.min(rows, 200));

  const postData = JSON.stringify({
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    Tty: true,
    Cmd: ['/bin/sh'],
    Env: [
      'TERM=xterm-256color',
      `COLUMNS=${safeCols}`,
      `LINES=${safeRows}`,
      'HOME=/workspace',
      'USER=runner',
    ],
    WorkingDir: '/workspace',
    User: '10001',
  });

  const execId = await new Promise<string>((resolve, reject) => {
    const req = http.request(
      {
        socketPath: '/var/run/docker.sock',
        path: `/containers/${encodeURIComponent(containerName)}/exec`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
        },
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          if (res.statusCode && res.statusCode >= 300) {
            return reject(
              new Error(`Docker exec create failed (${res.statusCode}): ${body}`)
            );
          }
          try {
            const parsed = JSON.parse(body);
            if (parsed.Id) {
              resolve(parsed.Id);
            } else {
              reject(new Error(`Docker exec create returned no Id: ${body}`));
            }
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
    req.write(postData);
    req.end();
  });

  const startData = JSON.stringify({ Detach: false, Tty: true });
  const stdinStream = new PassThrough();
  const stdoutStream = new PassThrough();
  const exitListeners = new Set<(code: number) => void>();
  const errorListeners = new Set<(err: Error) => void>();
  let exited = false;

  const emitExit = (code: number) => {
    if (exited) return;
    exited = true;
    for (const listener of exitListeners) {
      listener(code);
    }
  };

  const emitError = (err: Error) => {
    for (const listener of errorListeners) {
      listener(err);
    }
  };

  const socket = await new Promise<import('node:stream').Duplex>((resolve, reject) => {
    const req = http.request({
      socketPath: '/var/run/docker.sock',
      path: `/exec/${execId}/start`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Connection: 'Upgrade',
        Upgrade: 'tcp',
        'Content-Length': Buffer.byteLength(startData),
      },
    });

    req.on('upgrade', (_res, sock, head) => {
      if (head && head.length > 0) {
        stdoutStream.push(head);
      }

      sock.on('data', (chunk) => stdoutStream.push(chunk));
      sock.on('end', () => emitExit(0));
      sock.on('close', () => emitExit(0));
      sock.on('error', (err) => emitError(err));

      stdinStream.on('data', (chunk) => {
        if (!sock.destroyed) {
          sock.write(chunk);
        }
      });

      resolve(sock);
    });

    req.on('response', (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        reject(
          new Error(`Docker exec start rejected (${res.statusCode}): ${body}`)
        );
      });
    });

    req.on('error', reject);
    req.write(startData);
    req.end();
  });

  const resize = async (nextCols: number, nextRows: number): Promise<void> => {
    const h = Math.max(5, Math.min(nextRows, 200));
    const w = Math.max(10, Math.min(nextCols, 500));
    await new Promise<void>((resolve) => {
      const req = http.request(
        {
          socketPath: '/var/run/docker.sock',
          path: `/exec/${execId}/resize?h=${h}&w=${w}`,
          method: 'POST',
          headers: { 'Content-Length': '0' },
        },
        () => resolve()
      );
      req.on('error', () => resolve());
      req.end();
    });
  };

  await resize(safeCols, safeRows);

  return {
    stdin: stdinStream,
    stdout: stdoutStream,
    resize,
    kill: () => {
      if (!socket.destroyed) {
        socket.destroy();
      }
      stdinStream.end();
    },
    onExit: (listener) => {
      exitListeners.add(listener);
    },
    onError: (listener) => {
      errorListeners.add(listener);
    },
  };
};
