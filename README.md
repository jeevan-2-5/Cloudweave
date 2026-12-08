# CloudWeave — Data Reliability & Intelligence Platform

CloudWeave collects datasets via manual CSV/JSON upload or allowlisted public APIs (Open-Meteo), validates data quality without silently dropping rows, scores reliability via a transparent **Data Reliability Passport**, flags numerical outliers with **Isolation Forest** + independent statistical explanations, monitors distribution shifts via **Data Drift Radar (PSI + KS)**, tracks **Data Source Health**, and simulates retry/Dead-Letter Queue recovery locally.

## Runtime Architecture

> **Environment note:** The hosted Node.js runtime does not include `pip`/Python FastAPI packages, so the full-stack backend runs natively in **Express + TypeScript** on port `3000` with the exact same modular layout, REST API endpoints, local storage layout, Isolation Forest algorithm (Liu, Ting & Zhou 2008), and Population Stability Index (PSI) drift calculations.

```text
server.ts                        Express entry point (port 3000) + Vite middleware
server/
  models/types.ts                Zod validation schemas & TypeScript contracts
  processing/
    engine.ts                    Reusable CSV/JSON parser, profiler, validator, Passport scorer
    isolationForest.ts           Deterministic 100-tree Isolation Forest + statistical explainer
    driftEngine.ts               PSI, Kolmogorov-Smirnov & TVD drift comparison engine
    engine.test.ts               node:test unit test suite
  services/
    datasetService.ts            Unified ingestion, record querying, downloads, overview metrics
    sourceService.ts             Allowlisted Open-Meteo connector & health monitor
    pipelineService.ts           LocalSimulatedQueueAdapter (SQS/Lambda-ready interface)
    samples.ts                   Deterministic CSV/JSON sample test fixtures
  storage/
    localStorage.ts              LocalStorageAdapter with path traversal confinement
  routes/
    datasets.ts                  Dataset upload, analysis, records, download, drift, anomalies, overview
    sources.ts                   Public API sources & health monitor routes
    pipeline.ts                  Pipeline failure simulator & DLQ replay routes
storage/                         Persistent local filesystem storage
  raw/                           Unmodified uploaded raw CSV/JSON files (UUID filenames)
  processed/                     Valid and review-required CSV/JSON partitions
  rejected/                      Rejected record CSV/JSON partitions with reasons
  reports/                       Full analysis reports & Data Reliability Passports
  metadata/                      datasets.json, sources.json, pipeline_history.json, activity.json
  baselines/                     Saved numerical/categorical baseline summaries for drift radar
src/
  components/                    Sidebar, TopBar, DatasetSelector
  pages/                         Overview, Ingestion, Analysis, Passport, Anomalies, Drift, Sources, Simulator
  services/api.ts                Typed REST API client & formatters
  types/cloudweave.ts            Shared frontend interfaces
```

## Running Locally

```bash
npm install
npm run dev        # Starts Express API + Vite dev middleware on http://localhost:3000
npm run build      # Builds production SPA into dist/
npm run lint       # Type-checks TypeScript
npx tsx --test server/processing/engine.test.ts   # Runs backend engine tests
```

## REST API Endpoints

- `GET /api/health`
- `POST /api/datasets/upload`
- `GET /api/datasets`
- `GET /api/datasets/:analysisId`
- `GET /api/datasets/:analysisId/records`
- `GET /api/datasets/:analysisId/report`
- `GET /api/datasets/:analysisId/download?type=raw|valid|review|rejected|report|passport&format=csv|json`
- `DELETE /api/datasets/:analysisId`
- `GET /api/anomalies/:analysisId`
- `GET /api/drift/:analysisId?baselineId=...`
- `GET /api/sources` / `POST /api/sources` / `DELETE /api/sources/:sourceId`
- `POST /api/sources/:sourceId/run`
- `GET /api/sources/:sourceId/health`
- `GET /api/pipeline/history`
- `POST /api/pipeline/simulate`
- `POST /api/pipeline/:jobId/replay`
- `GET /api/dashboard/overview`

## Deploying to Vercel

`vercel.json` and `api/index.ts` configure Vercel to serve the Vite frontend from `dist/` and route all `/api/*` requests to the shared Express app (`server/app.ts`) as a Vercel Serverless Function:

- **Storage:** Because Vercel serverless filesystems are read-only outside `/tmp`, `LocalStorageAdapter` automatically stores files under `/tmp/cloudweave-storage` when `VERCEL` is set. Serverless `/tmp` storage is **ephemeral** (it resets on cold starts and is not shared across instances). For durable persistence across restarts, deploy on a persistent Node host (e.g., Cloud Run, Railway, Render) or swap `StorageAdapter` for Amazon S3 / a database.
- **Upload size:** Local Node allows uploads up to **10 MB**; Vercel serverless functions cap incoming HTTP request bodies at **4.5 MB**.

## Local vs. Future AWS Cloud Integration

No AWS services are connected while running locally. Modular adapter interfaces (`StorageAdapter`, `QueueAdapter`) let you replace:
- `LocalStorageAdapter` → **Amazon S3** (+ DynamoDB for metadata index)
- `server/processing/engine.ts` → **AWS Lambda**
- `LocalSimulatedQueueAdapter` → **Amazon SQS** + Dead-Letter Queue redrive policy
- Manual source triggers → **Amazon EventBridge** schedules
- Server logs → **Amazon CloudWatch** + **AWS IAM**
