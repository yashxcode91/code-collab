import { AppError } from '../../utils/AppError';

export interface RemoteStartSandboxPayload {
  projectId: string;
  branchId: string;
  primaryPort: number;
  memoryLimitMb: number;
  cpuLimit: number;
  command?: string;
}

export interface RemoteStartedSandboxResult {
  containerId: string;
  containerName: string;
  internalIp: string | null;
  ports: number[];
}

export interface WorkerSandboxControlClient {
  startSandbox(payload: RemoteStartSandboxPayload): Promise<RemoteStartedSandboxResult>;
  stopSandbox(containerName: string): Promise<void>;
  inspectSandbox(containerName: string): Promise<boolean>;
  getSandboxLogs(containerName: string, tail: number): Promise<string[]>;
  pruneOrphanSandboxes(activeContainerNames: string[]): Promise<number>;
}

const MIN_WORKER_CONTROL_SECRET_LENGTH = 32;
const KNOWN_INSECURE_DEFAULTS = new Set([
  'devnolith_default_pubsub_secret_min_32_chars_ok',
  'devnolith_default_access_secret_min_32_chars_ok',
]);

export const getWorkerControlBaseUrl = (): string | null => {
  const raw = process.env.WORKER_CONTROL_URL?.trim();
  return raw && raw.length > 0 ? raw.replace(/\/+$/, '') : null;
};

export const isWorkerControlConfigured = (): boolean =>
  getWorkerControlBaseUrl() !== null;

const getWorkerControlSecret = (): string | null => {
  const raw = process.env.WORKER_CONTROL_SECRET?.trim() ?? '';
  return raw.length > 0 ? raw : null;
};

/**
 * Validates that a dedicated WORKER_CONTROL_SECRET is explicitly configured whenever
 * WORKER_CONTROL_URL is enabled in production.
 */
export const validateWorkerControlConfig = (): void => {
  if (process.env.NODE_ENV !== 'production' || !isWorkerControlConfigured()) {
    return;
  }
  const secret = getWorkerControlSecret();
  if (
    !secret ||
    secret.length < MIN_WORKER_CONTROL_SECRET_LENGTH ||
    KNOWN_INSECURE_DEFAULTS.has(secret)
  ) {
    throw new Error(
      `Dedicated WORKER_CONTROL_SECRET (min ${MIN_WORKER_CONTROL_SECRET_LENGTH} chars) is required when WORKER_CONTROL_URL is configured in production`
    );
  }
};

export const getWorkerControlAuthHeaders = (): Record<string, string> => {
  const secret = getWorkerControlSecret();
  if (
    process.env.NODE_ENV === 'production' &&
    (!secret ||
      secret.length < MIN_WORKER_CONTROL_SECRET_LENGTH ||
      KNOWN_INSECURE_DEFAULTS.has(secret))
  ) {
    throw new AppError(
      500,
      'SANDBOX_WORKER_UNAVAILABLE',
      'Dedicated WORKER_CONTROL_SECRET is not configured for production worker RPC'
    );
  }
  return secret ? { 'x-worker-auth': secret } : {};
};

export const getWorkerTerminalWsUrl = (
  containerName: string,
  cols: number,
  rows: number
): string => {
  const baseUrl = getWorkerControlBaseUrl();
  if (!baseUrl) {
    throw new AppError(
      500,
      'SANDBOX_WORKER_UNAVAILABLE',
      'WORKER_CONTROL_URL is not configured'
    );
  }
  const wsBase = baseUrl
    .replace(/^https:\/\//i, 'wss://')
    .replace(/^http:\/\//i, 'ws://');
  const params = new URLSearchParams({
    containerName,
    cols: String(cols),
    rows: String(rows),
  });
  return `${wsBase}/internal/terminal?${params.toString()}`;
};

const postWorkerJson = async <T>(pathname: string, body: unknown): Promise<T> => {
  const baseUrl = getWorkerControlBaseUrl();
  if (!baseUrl) {
    throw new AppError(
      500,
      'SANDBOX_WORKER_UNAVAILABLE',
      'WORKER_CONTROL_URL is not configured'
    );
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${pathname}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getWorkerControlAuthHeaders(),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35_000),
    });
  } catch (err: any) {
    throw new AppError(
      502,
      'SANDBOX_WORKER_UNREACHABLE',
      `Failed to contact sandbox worker: ${err?.message || 'network error'}`
    );
  }

  let parsed: any = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }

  if (!res.ok || !parsed?.ok) {
    throw new AppError(
      res.status >= 500 ? 502 : res.status,
      'SANDBOX_WORKER_ERROR',
      parsed?.error || `Worker control error (${res.status})`
    );
  }

  return parsed.data as T;
};

export const workerControlClient: WorkerSandboxControlClient = {
  async startSandbox(payload) {
    return postWorkerJson<RemoteStartedSandboxResult>(
      '/internal/sandboxes/start',
      payload
    );
  },

  async stopSandbox(containerName) {
    await postWorkerJson<void>('/internal/sandboxes/stop', { containerName });
  },

  async inspectSandbox(containerName) {
    const data = await postWorkerJson<{ running: boolean }>(
      '/internal/sandboxes/inspect',
      { containerName }
    );
    return Boolean(data?.running);
  },

  async getSandboxLogs(containerName, tail) {
    const data = await postWorkerJson<{ lines: string[] }>(
      '/internal/sandboxes/logs',
      { containerName, tail }
    );
    return Array.isArray(data?.lines) ? data.lines : [];
  },

  async pruneOrphanSandboxes(activeContainerNames) {
    const data = await postWorkerJson<{ purgedCount: number }>(
      '/internal/sandboxes/prune-orphans',
      { activeContainerNames }
    );
    return typeof data?.purgedCount === 'number' ? data.purgedCount : 0;
  },
};
