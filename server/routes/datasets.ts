import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import { ProcessingConfigSchema, type RecordClassification } from '../models/types.js';
import { DatasetValidationError } from '../processing/engine.js';
import type { DatasetService } from '../services/datasetService.js';
import { SAMPLE_DATASETS } from '../services/samples.js';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

const ALLOWED_EXTENSIONS = new Set(['.csv', '.json']);
const ALLOWED_DOWNLOAD_TYPES = new Set([
  'raw',
  'valid',
  'review',
  'rejected',
  'report',
  'passport',
]);

export function createDatasetRoutes(datasetService: DatasetService): Router {
  const router = Router();

  // List available built-in sample CSV/JSON test fixtures
  router.get('/samples', (_req: Request, res: Response) => {
    res.json({
      samples: SAMPLE_DATASETS.map(({ key, label, description, filename, format }) => ({
        key,
        label,
        description,
        filename,
        format,
      })),
    });
  });

  // Download raw content of a sample dataset (so users can upload it manually or via UI)
  router.get('/samples/:key', (req: Request, res: Response, next: NextFunction) => {
    try {
      const sample = SAMPLE_DATASETS.find((s) => s.key === req.params.key);
      if (!sample) {
        throw new DatasetValidationError('Sample dataset not found.', 404);
      }
      const content = sample.buildContent();
      res.setHeader(
        'Content-Type',
        sample.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${sample.filename}"`);
      res.send(content);
    } catch (err) {
      next(err);
    }
  });

  // POST /api/datasets/upload — multipart CSV/JSON file upload
  router.post(
    '/datasets/upload',
    upload.single('file'),
    (req: Request, res: Response, next: NextFunction) => {
      try {
        const file = req.file;
        if (!file) {
          throw new DatasetValidationError(
            'No dataset file was provided. Attach a .csv or .json file under the "file" field.',
            400,
          );
        }

        const safeOriginalBase = path.basename(file.originalname || 'dataset').slice(0, 140);
        const ext = path.extname(safeOriginalBase).toLowerCase();
        if (!ALLOWED_EXTENSIONS.has(ext)) {
          throw new DatasetValidationError(
            `Unsupported file extension "${ext || 'none'}". Only .csv and .json files are accepted.`,
            400,
          );
        }

        const format: 'csv' | 'json' = ext === '.csv' ? 'csv' : 'json';

        let parsedConfig = undefined;
        if (typeof req.body?.config === 'string' && req.body.config.trim() !== '') {
          try {
            const rawCfg = JSON.parse(req.body.config);
            parsedConfig = ProcessingConfigSchema.partial().parse(rawCfg);
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Invalid config JSON.';
            throw new DatasetValidationError(`Invalid processing configuration: ${msg}`, 400);
          }
        }

        const datasetName =
          typeof req.body?.datasetName === 'string' && req.body.datasetName.trim() !== ''
            ? req.body.datasetName.trim().slice(0, 100)
            : undefined;

        const allowDuplicateHash = req.body?.allowDuplicate === 'false' ? false : true;

        const result = datasetService.ingest({
          buffer: file.buffer,
          originalFilename: safeOriginalBase,
          datasetName,
          format,
          sourceType: 'upload',
          sourceLabel: 'Manual file upload',
          config: parsedConfig,
          allowDuplicateHash,
        });

        res.status(result.deduplicated ? 200 : 201).json({
          analysisId: result.report.summary.analysisId,
          deduplicated: result.deduplicated,
          duplicateWarning: result.duplicateWarning,
          summary: result.report.summary,
          passport: result.report.passport,
          report: result.report,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/datasets
  router.get('/datasets', (_req: Request, res: Response, next: NextFunction) => {
    try {
      const datasets = datasetService.listDatasets();
      res.json({ count: datasets.length, datasets });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/datasets/:analysisId
  router.get('/datasets/:analysisId', (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysisId = String(req.params.analysisId);
      const report = datasetService.getReport(analysisId);
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/datasets/:analysisId/records — searchable, filterable, paginated table data
  router.get('/datasets/:analysisId/records', (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysisId = String(req.params.analysisId);
      const rawFilter = String(req.query.filter ?? 'all').toLowerCase();
      const filter: 'all' | RecordClassification =
        rawFilter === 'valid' || rawFilter === 'review' || rawFilter === 'rejected'
          ? rawFilter
          : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 120) : '';
      const page = Number.parseInt(String(req.query.page ?? '1'), 10) || 1;
      const pageSize = Number.parseInt(String(req.query.pageSize ?? '25'), 10) || 25;

      const data = datasetService.queryRecords(analysisId, { filter, search, page, pageSize });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/datasets/:analysisId/report
  router.get('/datasets/:analysisId/report', (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysisId = String(req.params.analysisId);
      const report = datasetService.getReport(analysisId);
      res.json({
        analysisId: report.summary.analysisId,
        passport: report.passport,
        summary: report.summary,
        columns: report.columns,
        validationNotes: report.validationNotes,
        storageArtifacts: report.storageArtifacts,
        config: report.config,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/datasets/:analysisId/download?type=valid|review|rejected|raw|report|passport&format=csv|json
  router.get(
    '/datasets/:analysisId/download',
    (req: Request, res: Response, next: NextFunction) => {
      try {
        const analysisId = String(req.params.analysisId);
        const type = String(req.query.type ?? 'report').toLowerCase();
        if (!ALLOWED_DOWNLOAD_TYPES.has(type)) {
          throw new DatasetValidationError(
            'Invalid download type. Expected one of: raw, valid, review, rejected, report, passport.',
            400,
          );
        }
        const format = String(req.query.format ?? 'json').toLowerCase() === 'csv' ? 'csv' : 'json';
        const artifact = datasetService.getDownloadArtifact(
          analysisId,
          type as 'raw' | 'valid' | 'review' | 'rejected' | 'report' | 'passport',
          format,
        );

        res.setHeader('Content-Type', artifact.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${artifact.filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(artifact.buffer);
      } catch (err) {
        next(err);
      }
    },
  );

  // DELETE /api/datasets/:analysisId
  router.delete('/datasets/:analysisId', (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysisId = String(req.params.analysisId);
      datasetService.deleteDataset(analysisId);
      res.json({ deleted: true, analysisId });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/drift/:analysisId?baselineId=...
  router.get('/drift/:analysisId', (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysisId = String(req.params.analysisId);
      const baselineId =
        typeof req.query.baselineId === 'string' && req.query.baselineId.trim() !== ''
          ? req.query.baselineId.trim()
          : undefined;
      const result = datasetService.computeDrift(analysisId, baselineId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // GET /api/anomalies/:analysisId
  router.get('/anomalies/:analysisId', (req: Request, res: Response, next: NextFunction) => {
    try {
      const analysisId = String(req.params.analysisId);
      const report = datasetService.getReport(analysisId);
      res.json({
        analysisId: report.summary.analysisId,
        datasetName: report.summary.datasetName,
        totalRows: report.summary.totalRows,
        processedAt: report.summary.processedAt,
        anomalies: report.anomalies,
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/dashboard/overview
  router.get('/dashboard/overview', (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(datasetService.getOverview());
    } catch (err) {
      next(err);
    }
  });

  return router;
}
