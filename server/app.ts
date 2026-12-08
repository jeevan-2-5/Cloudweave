import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { LocalStorageAdapter } from './storage/localStorage.js';
import { DatasetService } from './services/datasetService.js';
import { SourceService } from './services/sourceService.js';
import { LocalSimulatedQueueAdapter } from './services/pipelineService.js';
import { DatasetValidationError } from './processing/engine.js';
import { createDatasetRoutes } from './routes/datasets.js';
import { createSourceRoutes } from './routes/sources.js';
import { createPipelineRoutes } from './routes/pipeline.js';

function addOriginIfValid(origins: Set<string>, raw?: string): void {
  if (!raw) return;
  const candidate = raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
  try {
    origins.add(new URL(candidate).origin);
  } catch {
    // Ignore malformed env URL
  }
}

function buildAllowedOrigins(port: number): Set<string> {
  const origins = new Set<string>([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'http://localhost:5173',
  ]);
  addOriginIfValid(origins, process.env.APP_URL);
  addOriginIfValid(origins, process.env.VERCEL_URL);
  addOriginIfValid(origins, process.env.VERCEL_PROJECT_PRODUCTION_URL);
  return origins;
}

export function createApiApp(storageRoot?: string) {
  const port = Number(process.env.PORT) || 3000;
  const app = express();
  const store = new LocalStorageAdapter(storageRoot);
  const datasetService = new DatasetService(store);
  const sourceService = new SourceService(store, datasetService);
  const queueAdapter = new LocalSimulatedQueueAdapter(store);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Scoped CORS configuration (never blind wildcard with credentials)
  const allowedOrigins = buildAllowedOrigins(port);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
    if (origin) {
      let sameHost = false;
      try {
        const parsedOrigin = new URL(origin);
        sameHost = Boolean(
          hostHeader && parsedOrigin.host === String(hostHeader).split(',')[0].trim(),
        );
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

  // GET /api or /api/health
  const healthPayload = () => ({
    status: 'ok',
    service: 'CloudWeave Data Reliability API',
    runtime: process.env.VERCEL ? 'vercel-serverless-express' : 'node-express-typescript',
    storageMode: store.isEphemeral ? 'serverless-ephemeral-tmp' : 'local-filesystem',
    awsConnected: false,
    timestamp: new Date().toISOString(),
  });

  app.get('/api', (_req: Request, res: Response) => {
    res.json(healthPayload());
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json(healthPayload());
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
    res.status(500).json({
      error: 'An unexpected server error occurred while processing the request.',
    });
  });

  return app;
}
