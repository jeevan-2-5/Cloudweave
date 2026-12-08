import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { ZodError } from 'zod';
import { LocalStorageAdapter } from './server/storage/localStorage';
import { DatasetService } from './server/services/datasetService';
import { SourceService } from './server/services/sourceService';
import { LocalSimulatedQueueAdapter } from './server/services/pipelineService';
import { DatasetValidationError } from './server/processing/engine';
import { createDatasetRoutes } from './server/routes/datasets';
import { createSourceRoutes } from './server/routes/sources';
import { createPipelineRoutes } from './server/routes/pipeline';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function buildAllowedOrigins(): Set<string> {
  const origins = new Set<string>([
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
    'http://localhost:5173',
  ]);
  if (process.env.APP_URL) {
    try {
      origins.add(new URL(process.env.APP_URL).origin);
    } catch {
      // Ignore malformed env URL
    }
  }
  return origins;
}

export function createApiApp(storageRoot?: string) {
  const app = express();
  const store = new LocalStorageAdapter(storageRoot);
  const datasetService = new DatasetService(store);
  const sourceService = new SourceService(store, datasetService);
  const queueAdapter = new LocalSimulatedQueueAdapter(store);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Scoped CORS configuration (never blind wildcard with credentials)
  const allowedOrigins = buildAllowedOrigins();
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
    if (origin) {
      let sameHost = false;
      try {
        const parsedOrigin = new URL(origin);
        sameHost = Boolean(hostHeader && parsedOrigin.host === String(hostHeader).split(',')[0].trim());
      } catch {
        sameHost = false;
      }
      if (allowedOrigins.has(origin) || sameHost) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // GET /api/health
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'CloudWeave Data Reliability API',
      runtime: 'node-express-typescript',
      storageMode: 'local-filesystem',
      awsConnected: false,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', createDatasetRoutes(datasetService));
  app.use('/api', createSourceRoutes(sourceService));
  app.use('/api', createPipelineRoutes(queueAdapter));

  // Unknown API routes return clean JSON 404
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Structured API error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DatasetValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      const detail = err.issues
        .map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`)
        .join('; ');
      res.status(400).json({ error: `Validation failed: ${detail}` });
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Uploaded file exceeds the 10 MB size limit.' });
        return;
      }
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    if (err instanceof Error && err.message.startsWith('Invalid ')) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('[CloudWeave API Error]', err);
    res.status(500).json({ error: 'An unexpected server error occurred while processing the request.' });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CloudWeave running at http://localhost:${PORT} (mode: ${IS_PROD ? 'production' : 'development'}, storage: local)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start CloudWeave server:', err);
  process.exit(1);
});
