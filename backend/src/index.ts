import { buildServer } from './server';
import { DEFAULT_CONFIG, type ServerConfig } from './rooms';

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

const config: Partial<ServerConfig> = {
  port: envNumber('PORT', DEFAULT_CONFIG.port),
  corsOrigin: process.env.CORS_ORIGIN || DEFAULT_CONFIG.corsOrigin,
  botDelayMs: envNumber('BOT_DELAY_MS', DEFAULT_CONFIG.botDelayMs),
  resultDelayMs: envNumber('RESULT_DELAY_MS', DEFAULT_CONFIG.resultDelayMs),
  callTimeoutMs: envNumber('CALL_TIMEOUT_MS', DEFAULT_CONFIG.callTimeoutMs),
  turnTimeoutMs: envNumber('TURN_TIMEOUT_MS', DEFAULT_CONFIG.turnTimeoutMs),
  reconnectGraceMs: envNumber('RECONNECT_GRACE_MS', DEFAULT_CONFIG.reconnectGraceMs),
  roomIdleCleanupMs: envNumber('ROOM_IDLE_CLEANUP_MS', DEFAULT_CONFIG.roomIdleCleanupMs),
  sweepIntervalMs: envNumber('SWEEP_INTERVAL_MS', DEFAULT_CONFIG.sweepIntervalMs),
};

const built = buildServer(config);
const port = built.config.port;

built.httpServer.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`[majsoul-skills] backend listening on :${port} (botDelay=${built.config.botDelayMs}ms, resultDelay=${built.config.resultDelayMs}ms)`);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  // eslint-disable-next-line no-console
  console.log(`[majsoul-skills] received ${signal}, shutting down...`);
  try {
    await built.close();
  } catch {
    // ignore close errors during shutdown
  }
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
