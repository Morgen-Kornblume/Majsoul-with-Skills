import express, { type Request, type Response } from 'express';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { Server as IOServer } from 'socket.io';
import { DEFAULT_CONFIG, RoomManager, type ServerConfig } from './rooms';
import { Database, dbConfigFromEnv } from './db';
import { AuthService, HttpError, type AuthUser, type RequestMeta } from './auth';
import { HistoryService } from './history';
import { FixedWindowLimiter } from './rateLimit';

export interface BuiltServer {
  app: express.Express;
  httpServer: HttpServer;
  io: IOServer;
  manager: RoomManager;
  auth: AuthService;
  history: HistoryService;
  db: Database;
  config: ServerConfig;
  close: () => Promise<void>;
}

export interface BuildServerDeps {
  db?: Database;
}

function clientMeta(req: Request): RequestMeta {
  const fwd = req.headers['x-forwarded-for'];
  const ip = typeof fwd === 'string' && fwd.length > 0 ? fwd.split(',')[0].trim() : req.socket.remoteAddress;
  const ua = req.headers['user-agent'];
  return {
    ip: ip?.slice(0, 64),
    userAgent: typeof ua === 'string' ? ua.slice(0, 255) : undefined,
  };
}

function bearerToken(req: Request): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return null;
  const token = h.slice(7).trim();
  return token.length > 0 ? token : null;
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ ok: false, error: err.message });
    return;
  }
  // eslint-disable-next-line no-console
  console.error('[api] unexpected error:', err);
  if (!res.headersSent) res.status(500).json({ ok: false, error: '服务器内部错误' });
}

function asyncRoute(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    fn(req, res).catch((err) => handleError(res, err));
  };
}

function parseLimit(raw: unknown, def: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(max, Math.floor(n));
}

function parseOffset(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

export async function buildServer(partial: Partial<ServerConfig> = {}, deps: BuildServerDeps = {}): Promise<BuiltServer> {
  const config: ServerConfig = { ...DEFAULT_CONFIG, ...partial };
  const ownsDb = !deps.db;
  const db = deps.db ?? new Database(dbConfigFromEnv());
  if (ownsDb) await db.init();

  const auth = new AuthService(db, {
    sessionDays: config.sessionDays,
    adminUsername: config.adminUsername,
    adminPassword: config.adminPassword,
    loginMaxFailures: config.loginMaxFailures,
    loginLockMs: config.loginLockMs,
  });
  await auth.seedAdmin();
  const history = new HistoryService(db);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const corsOrigins = config.corsOrigin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowAnyOrigin = corsOrigins.includes('*');
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && corsOrigins.length > 0 && (allowAnyOrigin || corsOrigins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', allowAnyOrigin ? '*' : origin);
      if (!allowAnyOrigin) res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      if (corsOrigins.length === 0 || !origin || allowAnyOrigin || corsOrigins.includes(origin)) {
        res.sendStatus(204);
      } else {
        res.sendStatus(403);
      }
      return;
    }
    next();
  });

  const authLimiter = new FixedWindowLimiter(config.authRateLimitMax, config.authRateLimitWindowMs);
  const rateLimitedAuthPaths = new Set(['/login', '/register', '/guest']);
  app.use('/api/auth', (req, res, next) => {
    if (req.method !== 'POST' || !rateLimitedAuthPaths.has(req.path)) {
      next();
      return;
    }
    const meta = clientMeta(req);
    const decision = authLimiter.check(`${meta.ip ?? 'unknown'}:${req.path}`);
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSec));
      res.status(429).json({ ok: false, error: '请求过于频繁，请稍后再试' });
      void auth.logBehavior({
        action: 'auth_rate_limited',
        detail: { path: req.path },
        ...meta,
      });
      return;
    }
    next();
  });

  let manager: RoomManager | undefined;

  const requireUser = async (req: Request, res: Response): Promise<AuthUser | null> => {
    const token = bearerToken(req);
    const user = await auth.verifyToken(token);
    if (!user) {
      res.status(401).json({ ok: false, error: '请先登录' });
      return null;
    }
    return user;
  };

  app.get(
    '/api/health',
    asyncRoute(async (_req, res) => {
      try {
        await db.ping();
      } catch {
        res.status(503).json({ status: 'degraded', service: 'majsoul-skills-backend', db: 'down', rooms: manager?.roomCount ?? 0 });
        return;
      }
      res.json({
        status: 'ok',
        service: 'majsoul-skills-backend',
        db: 'up',
        rooms: manager?.roomCount ?? 0,
        uptime: Math.round(process.uptime()),
        now: Date.now(),
      });
    }),
  );

  app.get('/api/rules', (_req, res) => {
    res.json({
      modes: [
        {
          playerCount: 4,
          name: '四人段位场',
          startPoints: 25000,
          returnPoints: 30000,
          uma: [15, 5, -5, -15],
          redFives: ['0m', '0p', '0s'],
          notenPenalty: 3000,
          honbaUnit: 300,
        },
        {
          playerCount: 3,
          name: '三人段位场',
          startPoints: 35000,
          returnPoints: 40000,
          uma: [15, 0, -15],
          redFives: ['0p', '0s'],
          notenPenalty: 2000,
          honbaUnit: 200,
          tsumoLoss: true,
          kita: true,
          chiDisabled: true,
        },
      ],
    });
  });

  // ---------------------------- Auth ---------------------------------

  app.post(
    '/api/auth/register',
    asyncRoute(async (req, res) => {
      const out = await auth.register(req.body, clientMeta(req));
      res.status(201).json({ ok: true, ...out });
    }),
  );

  app.post(
    '/api/auth/login',
    asyncRoute(async (req, res) => {
      const out = await auth.login(req.body, clientMeta(req));
      res.json({ ok: true, ...out });
    }),
  );

  app.post(
    '/api/auth/guest',
    asyncRoute(async (req, res) => {
      const out = await auth.guest(req.body, clientMeta(req));
      res.status(201).json({ ok: true, ...out });
    }),
  );

  app.post(
    '/api/auth/logout',
    asyncRoute(async (req, res) => {
      await auth.logout(bearerToken(req), clientMeta(req));
      res.json({ ok: true });
    }),
  );

  app.get(
    '/api/auth/me',
    asyncRoute(async (req, res) => {
      const user = await requireUser(req, res);
      if (!user) return;
      const stats = await history.getUserStats(user.id);
      res.json({ ok: true, user, stats });
    }),
  );

  // ------------------------- Behavior logs ---------------------------

  app.get(
    '/api/logs',
    asyncRoute(async (req, res) => {
      const user = await requireUser(req, res);
      if (!user) return;
      const isAdmin = user.role === 'admin';
      const scopeAll = isAdmin && req.query.scope !== 'self';
      const filterUserIdRaw = Number(req.query.userId);
      const out = await auth.listLogs({
        scopeAll,
        userId: user.id,
        filterUserId: Number.isFinite(filterUserIdRaw) && filterUserIdRaw > 0 ? filterUserIdRaw : undefined,
        filterUsername: typeof req.query.username === 'string' && req.query.username.trim() ? req.query.username.trim() : undefined,
        action: typeof req.query.action === 'string' && req.query.action.trim() ? req.query.action.trim() : undefined,
        limit: parseLimit(req.query.limit, 50, 200),
        offset: parseOffset(req.query.offset),
      });
      res.json({ ok: true, ...out });
    }),
  );

  // --------------------------- Match history -------------------------

  app.get(
    '/api/matches',
    asyncRoute(async (req, res) => {
      const user = await requireUser(req, res);
      if (!user) return;
      const scopeAll = user.role === 'admin' && req.query.scope !== 'self';
      const out = await history.listMatches({
        scopeAll,
        userId: user.id,
        limit: parseLimit(req.query.limit, 20, 100),
        offset: parseOffset(req.query.offset),
      });
      res.json({ ok: true, ...out });
    }),
  );

  app.get(
    '/api/matches/:id',
    asyncRoute(async (req, res) => {
      const user = await requireUser(req, res);
      if (!user) return;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '牌谱编号无效');
      const match = await history.getMatchDetail(id, { id: user.id, role: user.role });
      void auth.logBehavior({
        userId: user.id,
        username: user.username,
        action: 'replay_viewed',
        detail: { matchId: id },
        ...clientMeta(req),
      });
      res.json({ ok: true, match });
    }),
  );

  app.get(
    '/api/matches/:id/replay',
    asyncRoute(async (req, res) => {
      const user = await requireUser(req, res);
      if (!user) return;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, '牌谱编号无效');
      const out = await history.getReplay(id, { id: user.id, role: user.role });
      void auth.logBehavior({
        userId: user.id,
        username: user.username,
        action: 'replay_viewed',
        detail: { matchId: id, mode: 'playback' },
        ...clientMeta(req),
      });
      res.json({ ok: true, ...out });
    }),
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'Not found' });
  });

  // --------------------------- Socket.IO -----------------------------

  const httpServer = createHttpServer(app);
  const socketCors =
    corsOrigins.length > 0
      ? { origin: allowAnyOrigin ? true : corsOrigins, methods: ['GET', 'POST'] }
      : undefined;
  const io = new IOServer(httpServer, {
    ...(socketCors ? { cors: socketCors } : {}),
    pingInterval: 20000,
    pingTimeout: 20000,
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || token.length < 20) {
        next(new Error('AUTH_REQUIRED'));
        return;
      }
      const user = await auth.verifyToken(token);
      if (!user) {
        next(new Error('AUTH_INVALID'));
        return;
      }
      socket.data.user = user;
      socket.data.token = token;
      next();
    } catch {
      next(new Error('AUTH_ERROR'));
    }
  });

  manager = new RoomManager(io, config, { auth, history });

  const close = async () => {
    manager?.dispose();
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
    if (ownsDb) await db.close();
  };

  return { app, httpServer, io, manager, auth, history, db, config, close };
}
