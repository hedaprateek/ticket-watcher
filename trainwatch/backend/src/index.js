require('dotenv').config();
const express     = require('express');
const http        = require('http');
const cors        = require('cors');
const helmet      = require('helmet');
const compression = require('compression');
const morgan      = require('morgan');
const rateLimit   = require('express-rate-limit');
const WebSocket   = require('ws');
const db          = require('./database');
const logger      = require('./utils/logger');

const app    = express();
const server = http.createServer(app);

// ── WebSocket ─────────────────────────────────────────────────────────────────
const wss     = new WebSocket.Server({ server });
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  logger.info(`[WS] Client connected (total: ${clients.size})`);
  ws.send(JSON.stringify({ type: 'CONNECTED', message: 'TrainWatch live updates active' }));
  ws.on('close', () => clients.delete(ws));
});

global.wsBroadcast = (data) => {
  const msg = JSON.stringify(data);
  for (const ws of clients) {
    if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  }
};

// ── Middleware (order matters) ────────────────────────────────────────────────
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: [
    process.env.FRONTEND_URL || 'http://localhost:5173',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
  ],
  credentials: true,
}));
app.use(compression());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));

// Global rate limit
const globalLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  message: { success: false, message: 'Too many requests, please slow down' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Stricter limit just for auth endpoints
const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { success: false, message: 'Too many auth attempts' },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api', globalLimit);
app.use('/api/auth', authLimit);   // no trailing slash

// ── Bootstrap: init DB first, then register routes ───────────────────────────
async function bootstrap() {
  logger.info('[DB] Initialising SQLite (sql.js)...');
  await db.init();
  logger.info('[DB] Ready');

  const routes          = require('./routes');
  const { startWorker } = require('./workers/pollWorker');

  // Mount routes AFTER db.init() resolves
  app.use('/api', routes);

  // 404 fallback for unmatched /api routes
  app.use('/api/*', (req, res) => {
    res.status(404).json({ success: false, message: `Route ${req.method} ${req.path} not found` });
  });

  const PORT = process.env.PORT || 4000;
  server.listen(PORT, () => {
    logger.info(`🚆 TrainWatch API  →  http://localhost:${PORT}`);
    logger.info(`📡 WebSocket       →  ws://localhost:${PORT}`);
    startWorker();
  });
}

bootstrap().catch(err => {
  logger.error(`Startup failed: ${err.message}`);
  console.error(err.stack);
  process.exit(1);
});

process.on('unhandledRejection', err => logger.error(`Unhandled: ${err.message}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
