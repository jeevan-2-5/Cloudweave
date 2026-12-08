import { Router, type Request, type Response, type NextFunction } from 'express';
import type { QueueAdapter } from '../services/pipelineService.js';

export function createPipelineRoutes(queueAdapter: QueueAdapter): Router {
  const router = Router();

  // GET /api/pipeline/history
  router.get('/pipeline/history', (_req: Request, res: Response, next: NextFunction) => {
    try {
      const jobs = queueAdapter.getHistory();
      res.json({
        isLocalSimulation: queueAdapter.isLocalSimulation,
        modeLabel: queueAdapter.modeLabel,
        count: jobs.length,
        jobs,
      });
    } catch (err) {
      next(err);
    }
  });

  // POST /api/pipeline/simulate
  router.post('/pipeline/simulate', (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = queueAdapter.simulate(req.body);
      res.status(201).json(job);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/pipeline/:jobId/replay — recover a dead-lettered simulated message
  router.post('/pipeline/:jobId/replay', (req: Request, res: Response, next: NextFunction) => {
    try {
      const jobId = String(req.params.jobId);
      const updated = queueAdapter.replayFromDlq(jobId);
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
