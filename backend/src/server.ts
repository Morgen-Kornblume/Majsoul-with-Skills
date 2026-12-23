import express from 'express';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { Server as IOServer } from 'socket.io';
import { DEFAULT_CONFIG, RoomManager, type ServerConfig } from './rooms';

export interface BuiltServer {
  app: express.Express;
  httpServer: HttpServer;
  io: IOServer;
  manager: RoomManager;
  config: ServerConfig;
  close: () => Promise<void>;
}

export function buildServer(partial: Partial<ServerConfig> = {}): BuiltServer {
  const config: ServerConfig = { ...DEFAULT_CONFIG, ...partial };
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  const allowedOrigin = config.corsOrigin === '*' ? '*' : config.corsOrigin.split(',')[0].trim();
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  let manager: RoomManager | undefined;

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'majsoul-skills-backend',
      rooms: manager?.roomCount ?? 0,
      uptime: Math.round(process.uptime()),
      now: Date.now(),
    });
  });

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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  const httpServer = createHttpServer(app);
  const corsOrigins = config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim());
  const io = new IOServer(httpServer, {
    cors: { origin: corsOrigins, methods: ['GET', 'POST'] },
    pingInterval: 20000,
    pingTimeout: 20000,
  });

  manager = new RoomManager(io, config);

  const close = async () => {
    manager?.dispose();
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (httpServer.listening) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  };

  return { app, httpServer, io, manager, config, close };
}
