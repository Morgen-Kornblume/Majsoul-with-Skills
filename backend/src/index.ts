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
  corsOrigin: process.env.CORS_ORIGIN ?? DEFAULT_CONFIG.corsOrigin,
  botDelayMs: envNumber('BOT_DELAY_MS', DEFAULT_CONFIG.botDelayMs),
  resultDelayMs: envNumber('RESULT_DELAY_MS', DEFAULT_CONFIG.resultDelayMs),
  callTimeoutMs: envNumber('CALL_TIMEOUT_MS', DEFAULT_CONFIG.callTimeoutMs),
  turnTimeoutMs: envNumber('TURN_TIMEOUT_MS', DEFAULT_CONFIG.turnTimeoutMs),
  reconnectGraceMs: envNumber('RECONNECT_GRACE_MS', DEFAULT_CONFIG.reconnectGraceMs),
  roomIdleCleanupMs: envNumber('ROOM_IDLE_CLEANUP_MS', DEFAULT_CONFIG.roomIdleCleanupMs),
  sweepIntervalMs: envNumber('SWEEP_INTERVAL_MS', DEFAULT_CONFIG.sweepIntervalMs),
  adminUsername: process.env.ADMIN_USERNAME || DEFAULT_CONFIG.adminUsername,
  adminPassword: process.env.ADMIN_PASSWORD ?? DEFAULT_CONFIG.adminPassword,
  sessionDays: envNumber('AUTH_SESSION_DAYS', DEFAULT_CONFIG.sessionDays),
  authRateLimitMax: envNumber('AUTH_RATE_LIMIT_MAX', DEFAULT_CONFIG.authRateLimitMax),
  authRateLimitWindowMs: envNumber('AUTH_RATE_LIMIT_WINDOW_MS', DEFAULT_CONFIG.authRateLimitWindowMs),
  loginMaxFailures: envNumber('LOGIN_MAX_FAILURES', DEFAULT_CONFIG.loginMaxFailures),
  loginLockMs: envNumber('LOGIN_LOCK_MS', DEFAULT_CONFIG.loginLockMs),
};

async function main(): Promise<void> {
  // buildServer connects to MySQL (with retries), bootstraps tables and seeds the admin account.
  const built = await buildServer(config);
  const port = built.config.port;

  built.httpServer.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(
      `[majsoul-skills] backend listening on :${port} (botDelay=${built.config.botDelayMs}ms, resultDelay=${built.config.resultDelayMs}ms, db=${built.db.config.host}:${built.db.config.port}/${built.db.config.database})`,
    );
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
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('[majsoul-skills] failed to start:', err);
  process.exit(1);
});
