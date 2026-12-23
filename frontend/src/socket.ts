import { io, type Socket } from 'socket.io-client';
import type { AckResult } from './types';

const TOKEN_KEY = 'majsoul_skills_token';

export function loadToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

export const socket: Socket = io({
  autoConnect: false,
  reconnection: true,
  reconnectionDelay: 600,
  reconnectionDelayMax: 4000,
});

export function connectSocket(token: string): void {
  socket.auth = { token };
  if (socket.connected) socket.disconnect();
  socket.connect();
}

export function disconnectSocket(): void {
  socket.disconnect();
  socket.auth = {};
}

export function emitAck<T extends object = Record<string, unknown>>(
  event: string,
  payload: unknown,
  timeoutMs = 9000,
): Promise<AckResult & T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, error: '请求超时，请检查网络或后端服务' } as AckResult & T);
    }, timeoutMs);
    if (!socket.connected) {
      settled = true;
      window.clearTimeout(timer);
      resolve({ ok: false, error: '尚未连接到服务器' } as AckResult & T);
      return;
    }
    socket.emit(event, payload, (res: AckResult & T) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(res ?? ({ ok: false, error: '服务器未返回结果' } as AckResult & T));
    });
  });
}

export async function apiRequest<T extends object = Record<string, unknown>>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null; timeoutMs?: number } = {},
): Promise<AckResult & T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 10000);
  try {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const res = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      // ignore non-JSON responses
    }
    if (data && typeof data === 'object') {
      const out = data as AckResult & T;
      if (!res.ok && out.ok === undefined) {
        return { ...(out as object), ok: false, error: (out as { error?: string }).error ?? `请求失败（${res.status}）` } as AckResult & T;
      }
      return out;
    }
    return { ok: res.ok, error: res.ok ? undefined : `请求失败（${res.status}）` } as AckResult & T;
  } catch (err) {
    const message = err instanceof Error && err.name === 'AbortError' ? '请求超时，请稍后重试' : '网络异常，请稍后重试';
    return { ok: false, error: message } as AckResult & T;
  } finally {
    window.clearTimeout(timeout);
  }
}
