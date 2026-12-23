import { readdir, readFile } from 'node:fs/promises';
import { resolve, extname, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { DocumentRecord, SectionRecord } from './types.js';
import { parse, route } from './parsers.js';
import type { BootstrapProgressService } from './bootstrap-progress.js';

export interface BootstrapOptions {
  files?: string[];
  directory?: string;
  department?: string;
  classification?: 'internal' | 'restricted';
  uploader?: string;
  concurrency?: number;
}
export interface BootstrapResult {
  requested: number;
  supported: number;
  ingested: number;
  failed: number;
  summary?: {
    documents: number;
    entities: number;
    facts: number;
    claims: number;
    conflicts: number;
    pendingConflicts: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    costUsd: number;
  };
  files: Array<{
    file: string;
    status: 'ingested' | 'failed';
    documentId?: string;
    error?: string;
  }>;
}

export interface UploadedDocument {
  name: string;
  bytes: Buffer;
}

export interface BootstrapRepository {
  saveUpload(
    document: DocumentRecord,
    sections: SectionRecord[],
    parsing?: { startedAt: string; durationMs: number },
  ): Promise<void>;
}

export interface BootstrapDocumentMetrics {
  entities: number;
  facts: number;
  claims: number;
  conflicts: number;
  pendingConflicts: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
}

const supported = new Set(['.pdf', '.docx', '.xlsx']);

export function normalizeConcurrency(value?: number): number {
  if (value === undefined) return 4;
  if (!Number.isInteger(value) || value < 1 || value > 16)
    throw new Error('Document concurrency must be an integer from 1 to 16');
  return value;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const limit = normalizeConcurrency(concurrency);
  const output = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      output[index] = await mapper(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return output;
}

export async function resolveBootstrapFiles(options: BootstrapOptions): Promise<string[]> {
  if (options.files?.length) return options.files.map((file) => resolve(file));
  if (!options.directory) throw new Error('A document directory or file list is required');
  const entries = await readdir(options.directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && supported.has(extname(entry.name).toLowerCase()))
    .map((entry) => resolve(options.directory!, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

export async function bootstrapDocuments(
  repo: BootstrapRepository,
  options: BootstrapOptions,
  progress?: BootstrapProgressService,
  run?: import('./bootstrap-progress.js').BootstrapRun,
): Promise<BootstrapResult> {
  if (progress && run)
    await progress.transition(run, 'discovering', 'started', 'Discovering documents');
  const files = await resolveBootstrapFiles(options);
  const result: BootstrapResult = {
    requested: files.length,
    supported: files.filter((file) => supported.has(extname(file).toLowerCase())).length,
    ingested: 0,
    failed: 0,
    files: [],
  };
  for (const file of files) {
    try {
      if (!supported.has(extname(file).toLowerCase()))
        throw new Error('Unsupported document format');
      const bytes = await readFile(file);
      const parsingStarted = Date.now();
      const content = await parse(basename(file), bytes);
      const parsing = {
        startedAt: new Date(parsingStarted).toISOString(),
        durationMs: Date.now() - parsingStarted,
      };
      if (!content.length) throw new Error('No extractable text');
      const documentId = randomUUID();
      const document: DocumentRecord = {
        id: documentId,
        name: basename(file).slice(0, 200),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        domain: route(basename(file)),
        department: options.department || 'operations',
        classification: options.classification || 'internal',
        tenant: 'harrowgate',
        status: 'pending',
        uploader: options.uploader || 'bootstrap',
        created: new Date().toISOString(),
      };
      const sections: SectionRecord[] = content.map((section) => ({
        ...section,
        id: randomUUID(),
        documentId,
      }));
      await repo.saveUpload(document, sections, parsing);
      if (progress && run) {
        run.ingested++;
        await progress.file(run, file, 'completed', 'Document ingested', documentId);
      }
      result.ingested++;
      result.files.push({ file, status: 'ingested', documentId });
    } catch (error) {
      result.failed++;
      if (progress && run) {
        run.failed++;
        await progress.file(
          run,
          file,
          'failed',
          'Document ingestion failed',
          undefined,
          String(error),
        );
      }
      result.files.push({
        file,
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return result;
}

export async function bootstrapUploadedDocuments(
  repo: BootstrapRepository,
  files: UploadedDocument[],
  options: BootstrapOptions,
  progress?: BootstrapProgressService,
  run?: import('./bootstrap-progress.js').BootstrapRun,
  processDocument?: (documentId: string, fileName: string) => Promise<BootstrapDocumentMetrics>,
): Promise<BootstrapResult> {
  const result: BootstrapResult = {
    requested: files.length,
    supported: files.filter((file) => supported.has(extname(file.name).toLowerCase())).length,
    ingested: 0,
    failed: 0,
    files: [],
  };
  const concurrency = normalizeConcurrency(options.concurrency);
  const outcomes = await mapWithConcurrency(files, concurrency, async (file) => {
    try {
      if (!supported.has(extname(file.name).toLowerCase()))
        throw new Error('Unsupported document format');
      if (progress && run)
        await progress.transition(run, 'parsing', 'started', `Parsing ${file.name}`, {
          file: file.name,
        });
      const parsingStarted = Date.now();
      const content = await parse(file.name, file.bytes);
      const parsing = {
        startedAt: new Date(parsingStarted).toISOString(),
        durationMs: Date.now() - parsingStarted,
      };
      if (!content.length) throw new Error('No extractable text');
      const documentId = randomUUID();
      const document: DocumentRecord = {
        id: documentId,
        name: file.name.slice(0, 200),
        sha256: createHash('sha256').update(file.bytes).digest('hex'),
        domain: route(file.name),
        department: options.department || 'operations',
        classification: options.classification || 'internal',
        tenant: 'harrowgate',
        status: 'pending',
        uploader: options.uploader || 'bootstrap',
        created: new Date().toISOString(),
      };
      const sections: SectionRecord[] = content.map((section) => ({
        ...section,
        id: randomUUID(),
        documentId,
      }));
      if (progress && run)
        await progress.transition(run, 'ingesting', 'started', `Ingesting ${file.name}`, {
          file: file.name,
        });
      await repo.saveUpload(document, sections, parsing);
      let metrics: BootstrapDocumentMetrics | undefined;
      if (processDocument) metrics = await processDocument(documentId, file.name);
      if (progress && run) {
        run.ingested++;
        await progress.file(run, file.name, 'completed', 'Document ingested', documentId);
      }
      const fileResult = { file: file.name, status: 'ingested' as const, documentId };
      if (metrics) {
        return { fileResult, metrics };
      }
      return { fileResult };
    } catch (error) {
      if (progress && run) {
        run.failed++;
        await progress.file(
          run,
          file.name,
          'failed',
          'Document ingestion failed',
          undefined,
          String(error),
        );
      }
      return {
        fileResult: {
          file: file.name,
          status: 'failed' as const,
          error: error instanceof Error ? error.message : String(error),
        },
      };
    }
  });
  for (const outcome of outcomes) {
    result.files.push(outcome.fileResult);
    if (outcome.fileResult.status === 'failed') result.failed++;
    else result.ingested++;
    if (outcome.metrics) {
      result.summary ||= {
        documents: 0,
        entities: 0,
        facts: 0,
        claims: 0,
        conflicts: 0,
        pendingConflicts: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        costUsd: 0,
      };
      result.summary.documents++;
      result.summary.entities += outcome.metrics.entities;
      result.summary.facts += outcome.metrics.facts;
      result.summary.claims += outcome.metrics.claims;
      result.summary.conflicts += outcome.metrics.conflicts;
      result.summary.pendingConflicts += outcome.metrics.pendingConflicts;
      result.summary.promptTokens += outcome.metrics.promptTokens;
      result.summary.completionTokens += outcome.metrics.completionTokens;
      result.summary.totalTokens += outcome.metrics.totalTokens;
      result.summary.costUsd += outcome.metrics.costUsd;
    }
  }
  return result;
}
