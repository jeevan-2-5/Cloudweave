import { Router, type Request, type Response, type NextFunction } from 'express';
import { ALLOWED_EXTERNAL_HOSTS, type SourceService } from '../services/sourceService.js';

export function createSourceRoutes(sourceService: SourceService): Router {
  const router = Router();

  // GET /api/sources
  router.get('/sources', (_req: Request, res: Response, next: NextFunction) => {
    try {
      const sources = sourceService.listSources();
      res.json({
        count: sources.length,
        allowedHosts: Array.from(ALLOWED_EXTERNAL_HOSTS),
        sources,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/sources
  router.post('/sources', (req: Request, res: Response, next: NextFunction) => {
    try {
      const created = sourceService.createSource(req.body);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  // DELETE /api/sources/:sourceId
  router.delete('/sources/:sourceId', (req: Request, res: Response, next: NextFunction) => {
    try {
      const sourceId = String(req.params.sourceId);
      sourceService.deleteSource(sourceId);
      res.json({ deleted: true, sourceId });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/sources/:sourceId/run
  router.post('/sources/:sourceId/run', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sourceId = String(req.params.sourceId);
      const forceReprocess = Boolean(req.body?.forceReprocess);
      const result = await sourceService.runCollection(sourceId, { forceReprocess });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/sources/:sourceId/health
  router.get('/sources/:sourceId/health', (req: Request, res: Response, next: NextFunction) => {
    try {
      const sourceId = String(req.params.sourceId);
      const source = sourceService.getSource(sourceId);
      res.json({
        id: source.id,
        name: source.name,
        provider: source.provider,
        endpoint: source.endpointDisplay,
        status: source.lastStatus,
        lastSuccessAt: source.lastSuccessAt,
        lastAttemptAt: source.lastAttemptAt,
        lastHttpStatus: source.lastHttpStatus,
        lastResponseTimeMs: source.lastResponseTimeMs,
        consecutiveFailures: source.consecutiveFailures,
        latestDatasetUpdatedAt: source.latestDatasetUpdatedAt,
        lastError: source.lastError,
        totalRuns: source.totalRuns,
        successfulRuns: source.successfulRuns,
        recentRuns: source.recentRuns,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
