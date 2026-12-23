import { io, type Socket } from 'socket.io-client';
import type { AckResult } from './types';

const PID_KEY = 'majsoul_skills_player_id';
const NAME_KEY = 'majsoul_skills_player_name';

export function getPlayerId(): string {
  try {
    let id = localStorage.getItem(PID_KEY);
    if (!id || id.length < 8) {
      id = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `pid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(PID_KEY, id);
    }
    return id;
  } catch {
    return `pid-${Math.random().toString(36).slice(2, 14)}`;
  }
}

export function loadPlayerName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function savePlayerName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // ignore storage errors
  }
}

export const socket: Socket = io({
  auth: { playerId: getPlayerId() },
  autoConnect: true,
  reconnection: true,
  reconnectionDelay: 600,
  reconnectionDelayMax: 4000,
});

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
    socket.emit(event, payload, (res: AckResult & T) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(res ?? ({ ok: false, error: '服务器未返回结果' } as AckResult & T));
    });
  });
}
