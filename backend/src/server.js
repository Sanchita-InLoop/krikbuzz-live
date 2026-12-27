import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import './db.js';
import authRoutes from './routes/auth.js';
import matchRoutes from './routes/matches.js';
import predictionRoutes from './routes/predictions.js';
import chatRoutes from './routes/chat.js';
import { initWsHub, closeWsHub } from './services/wsHub.js';
import { computeScoreboard, startSimulator, stopSimulator } from './services/simulator.js';

const app = express();
const port = Number(process.env.PORT) || 4000;

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api/auth', authRoutes);
app.use('/api/matches', matchRoutes);
app.use('/api/matches', predictionRoutes);
app.use('/api/matches', chatRoutes);

app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }
  console.error(err);
  return res.status(500).json({ error: 'Internal server error' });
});

const server = http.createServer(app);
initWsHub(server, { getScoreboard: computeScoreboard });

server.listen(port, () => {
  console.log(`Krikbuzz Live backend listening on http://localhost:${port}`);
  if (process.env.DISABLE_SIMULATOR !== '1') {
    startSimulator('demo', 3000);
    console.log('Live ball simulator running for match "demo" (3s interval)');
  }
});

function shutdown() {
  stopSimulator();
  closeWsHub();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
