import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ActivityEvent,
  AnnotatedRecord,
  DataSourceConfig,
  DatasetBaseline,
  DatasetSummary,
  FullAnalysisReport,
  PipelineJobRecord,
} from '../models/types.js';

export type StorageBucket =
  | 'raw'
  | 'processed'
  | 'rejected'
  | 'reports'
  | 'metadata'
  | 'baselines';

const ALLOWED_BUCKETS: ReadonlySet<string> = new Set<StorageBucket>([
  'raw',
  'processed',
  'rejected',
  'reports',
  'metadata',
  'baselines',
]);

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

/**
 * Abstract storage interface so LocalStorageAdapter can later be swapped
 * for an Amazon S3 / DynamoDB implementation without altering services or routes.
 */
export interface StorageAdapter {
  readonly mode: 'local';
  readonly isEphemeral: boolean;
  ensureInitialized(): void;
  resolveSafePath(bucket: StorageBucket, filename: string): string;
  writeBuffer(bucket: StorageBucket, filename: string, content: Buffer): void;
  writeText(bucket: StorageBucket, filename: string, content: string): void;
  writeJson(bucket: StorageBucket, filename: string, data: unknown): void;
  readBuffer(bucket: StorageBucket, filename: string): Buffer | null;
  readJson<T>(bucket: StorageBucket, filename: string): T | null;
  deleteFile(bucket: StorageBucket, filename: string): void;
  fileExists(bucket: StorageBucket, filename: string): boolean;

  listDatasets(): DatasetSummary[];
  saveDatasets(datasets: DatasetSummary[]): void;
  getReport(analysisId: string): FullAnalysisReport | null;
  getRecords(analysisId: string, kind: 'valid' | 'review' | 'rejected'): AnnotatedRecord[];
  getBaseline(analysisId: string): DatasetBaseline | null;
  listBaselines(): DatasetBaseline[];

  listSources(): DataSourceConfig[];
  saveSources(sources: DataSourceConfig[]): void;

  listPipelineHistory(): PipelineJobRecord[];
  savePipelineHistory(jobs: PipelineJobRecord[]): void;

  listActivity(): ActivityEvent[];
  appendActivity(event: ActivityEvent): void;
}

export function assertSafeId(value: string, label = 'identifier'): string {
  if (!SAFE_ID_RE.test(value)) {
    throw new Error(`Invalid ${label} format.`);
  }
  return value;
}

export function resolveDefaultStorageRoot(): { rootDir: string; isEphemeral: boolean } {
  if (process.env.CLOUDWEAVE_STORAGE_DIR) {
    return {
      rootDir: path.resolve(process.env.CLOUDWEAVE_STORAGE_DIR),
      isEphemeral: false,
    };
  }
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return {
      rootDir: path.resolve(os.tmpdir(), 'cloudweave-storage'),
      isEphemeral: true,
    };
  }
  return {
    rootDir: path.resolve(process.cwd(), 'storage'),
    isEphemeral: false,
  };
}

export class LocalStorageAdapter implements StorageAdapter {
  readonly mode = 'local' as const;
  readonly isEphemeral: boolean;
  private rootDir: string;

  constructor(rootDir?: string) {
    if (rootDir) {
      this.rootDir = path.resolve(rootDir);
      this.isEphemeral = false;
      this.ensureInitialized();
      return;
    }

    const resolved = resolveDefaultStorageRoot();
    this.rootDir = resolved.rootDir;
    try {
      this.ensureInitialized();
      this.isEphemeral = resolved.isEphemeral;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (!resolved.isEphemeral && (code === 'EROFS' || code === 'EACCES' || code === 'EPERM')) {
        this.rootDir = path.resolve(os.tmpdir(), 'cloudweave-storage');
        this.isEphemeral = true;
        this.ensureInitialized();
        return;
      }
      throw err;
    }
  }

  getRootDir(): string {
    return this.rootDir;
  }

  ensureInitialized(): void {
    const buckets: StorageBucket[] = [
      'raw',
      'processed',
      'rejected',
      'reports',
      'metadata',
      'baselines',
    ];
    for (const bucket of buckets) {
      fs.mkdirSync(path.join(this.rootDir, bucket), { recursive: true });
    }
  }

  resolveSafePath(bucket: StorageBucket, filename: string): string {
    if (!ALLOWED_BUCKETS.has(bucket)) {
      throw new Error(`Invalid storage bucket: ${bucket}`);
    }
    if (!filename || filename.includes('\0') || filename.includes('/') || filename.includes('\\')) {
      throw new Error('Invalid filename: path separators and null bytes are prohibited.');
    }
    if (filename === '.' || filename === '..' || filename.includes('..')) {
      throw new Error('Invalid filename: directory traversal sequences are prohibited.');
    }
    const bucketDir = path.resolve(this.rootDir, bucket);
    const resolved = path.resolve(bucketDir, filename);
    if (!resolved.startsWith(bucketDir + path.sep)) {
      throw new Error('Path traversal attempt blocked.');
    }
    return resolved;
  }

  writeBuffer(bucket: StorageBucket, filename: string, content: Buffer): void {
    this.ensureInitialized();
    const target = this.resolveSafePath(bucket, filename);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, target);
  }

  writeText(bucket: StorageBucket, filename: string, content: string): void {
    this.writeBuffer(bucket, filename, Buffer.from(content, 'utf8'));
  }

  writeJson(bucket: StorageBucket, filename: string, data: unknown): void {
    this.writeText(bucket, filename, JSON.stringify(data, null, 2));
  }

  readBuffer(bucket: StorageBucket, filename: string): Buffer | null {
    const target = this.resolveSafePath(bucket, filename);
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  readJson<T>(bucket: StorageBucket, filename: string): T | null {
    const buf = this.readBuffer(bucket, filename);
    if (!buf) return null;
    try {
      return JSON.parse(buf.toString('utf8')) as T;
    } catch {
      return null;
    }
  }

  deleteFile(bucket: StorageBucket, filename: string): void {
    const target = this.resolveSafePath(bucket, filename);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  }

  fileExists(bucket: StorageBucket, filename: string): boolean {
    const target = this.resolveSafePath(bucket, filename);
    return fs.existsSync(target);
  }

  listDatasets(): DatasetSummary[] {
    const items = this.readJson<DatasetSummary[]>('metadata', 'datasets.json') ?? [];
    return items.sort(
      (a, b) => new Date(b.processedAt).getTime() - new Date(a.processedAt).getTime(),
    );
  }

  saveDatasets(datasets: DatasetSummary[]): void {
    this.writeJson('metadata', 'datasets.json', datasets);
  }

  getReport(analysisId: string): FullAnalysisReport | null {
    assertSafeId(analysisId, 'analysisId');
    return this.readJson<FullAnalysisReport>('reports', `${analysisId}_report.json`);
  }

  getRecords(analysisId: string, kind: 'valid' | 'review' | 'rejected'): AnnotatedRecord[] {
    assertSafeId(analysisId, 'analysisId');
    const bucket: StorageBucket = kind === 'rejected' ? 'rejected' : 'processed';
    return this.readJson<AnnotatedRecord[]>(bucket, `${analysisId}_${kind}.json`) ?? [];
  }

  getBaseline(analysisId: string): DatasetBaseline | null {
    assertSafeId(analysisId, 'analysisId');
    return this.readJson<DatasetBaseline>('baselines', `${analysisId}_baseline.json`);
  }

  listBaselines(): DatasetBaseline[] {
    this.ensureInitialized();
    const dir = path.resolve(this.rootDir, 'baselines');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('_baseline.json'));
    const baselines: DatasetBaseline[] = [];
    for (const file of files) {
      const parsed = this.readJson<DatasetBaseline>('baselines', file);
      if (parsed && parsed.analysisId) {
        baselines.push(parsed);
      }
    }
    return baselines;
  }

  listSources(): DataSourceConfig[] {
    return this.readJson<DataSourceConfig[]>('metadata', 'sources.json') ?? [];
  }

  saveSources(sources: DataSourceConfig[]): void {
    this.writeJson('metadata', 'sources.json', sources);
  }

  listPipelineHistory(): PipelineJobRecord[] {
    const items = this.readJson<PipelineJobRecord[]>('metadata', 'pipeline_history.json') ?? [];
    return items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  savePipelineHistory(jobs: PipelineJobRecord[]): void {
    this.writeJson('metadata', 'pipeline_history.json', jobs);
  }

  listActivity(): ActivityEvent[] {
    const items = this.readJson<ActivityEvent[]>('metadata', 'activity.json') ?? [];
    return items.sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
  }

  appendActivity(event: ActivityEvent): void {
    const existing = this.listActivity();
    const updated = [event, ...existing].slice(0, 60);
    this.writeJson('metadata', 'activity.json', updated);
  }
}
