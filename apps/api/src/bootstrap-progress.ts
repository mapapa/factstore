import { randomUUID } from 'node:crypto';
import type { BootstrapResult } from './bootstrap.js';

export type BootstrapPhase =
  | 'queued'
  | 'resetting'
  | 'discovering'
  | 'parsing'
  | 'ingesting'
  | 'extracting'
  | 'completed'
  | 'failed';

export interface BootstrapRun {
  id: string;
  actor: string;
  mode: 'directory' | 'files' | 'upload';
  reset: boolean;
  phase: BootstrapPhase;
  requested: number;
  supported: number;
  ingested: number;
  failed: number;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  error?: string;
  documents?: number;
  entities?: number;
  facts?: number;
  claims?: number;
  conflicts?: number;
  pendingConflicts?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}

export interface BootstrapEvent {
  id: string;
  runId: string;
  actor: string;
  phase: BootstrapPhase;
  file?: string;
  documentId?: string;
  status: 'started' | 'completed' | 'failed';
  message: string;
  details?: object;
  createdAt: string;
}

export interface BootstrapProgressRepository {
  createRun(run: BootstrapRun): Promise<void>;
  updateRun(run: BootstrapRun): Promise<void>;
  addEvent(event: BootstrapEvent): Promise<void>;
  run(id: string): Promise<BootstrapRun | undefined>;
  events(id: string): Promise<BootstrapEvent[]>;
}

export class BootstrapProgressService {
  private readonly listeners = new Map<string, Set<(event: BootstrapEvent) => void>>();
  constructor(private readonly repo: BootstrapProgressRepository) {}
  subscribe(runId: string, listener: (event: BootstrapEvent) => void) {
    const listeners = this.listeners.get(runId) || new Set();
    listeners.add(listener);
    this.listeners.set(runId, listeners);
    return () => listeners.delete(listener);
  }
  async repoRun(id: string) {
    return this.repo.run(id);
  }
  async repoEvents(id: string) {
    return this.repo.events(id);
  }
  async counts(run: BootstrapRun, requested: number, supported: number) {
    run.requested = requested;
    run.supported = supported;
    run.updatedAt = new Date().toISOString();
    await this.repo.updateRun(run);
  }
  async start(input: {
    actor: string;
    mode: BootstrapRun['mode'];
    reset: boolean;
  }): Promise<BootstrapRun> {
    const now = new Date().toISOString();
    const run: BootstrapRun = {
      id: randomUUID(),
      actor: input.actor,
      mode: input.mode,
      reset: input.reset,
      phase: 'queued',
      requested: 0,
      supported: 0,
      ingested: 0,
      failed: 0,
      startedAt: now,
      updatedAt: now,
    };
    await this.repo.createRun(run);
    await this.emit(run, 'queued', 'started', 'Bootstrap run queued');
    return run;
  }
  async transition(
    run: BootstrapRun,
    phase: BootstrapPhase,
    status: BootstrapEvent['status'],
    message: string,
    details?: object,
  ) {
    run.phase = phase;
    run.updatedAt = new Date().toISOString();
    if (phase === 'completed' || phase === 'failed') run.completedAt = run.updatedAt;
    await this.repo.updateRun(run);
    await this.emit(run, phase, status, message, details);
  }
  async file(
    run: BootstrapRun,
    file: string,
    status: BootstrapEvent['status'],
    message: string,
    documentId?: string,
    error?: string,
  ) {
    await this.emit(run, run.phase, status, message, { file, documentId, error }, file, documentId);
  }
  async complete(run: BootstrapRun, result: BootstrapResult) {
    run.requested = result.requested;
    run.supported = result.supported;
    run.ingested = result.ingested;
    run.failed = result.failed;
    run.documents = result.summary?.documents;
    run.entities = result.summary?.entities;
    run.facts = result.summary?.facts;
    run.claims = result.summary?.claims;
    run.conflicts = result.summary?.conflicts;
    run.pendingConflicts = result.summary?.pendingConflicts;
    run.promptTokens = result.summary?.promptTokens;
    run.completionTokens = result.summary?.completionTokens;
    run.totalTokens = result.summary?.totalTokens;
    run.costUsd = result.summary?.costUsd;
    await this.transition(
      run,
      result.failed ? 'failed' : 'completed',
      result.failed ? 'failed' : 'completed',
      result.failed ? 'Bootstrap completed with file failures' : 'Bootstrap completed',
      {
        requested: result.requested,
        supported: result.supported,
        ingested: result.ingested,
        failed: result.failed,
        summary: result.summary,
      },
    );
  }
  async fail(run: BootstrapRun, error: unknown) {
    run.error = error instanceof Error ? error.message : String(error);
    await this.transition(run, 'failed', 'failed', run.error);
  }
  private async emit(
    run: BootstrapRun,
    phase: BootstrapPhase,
    status: BootstrapEvent['status'],
    message: string,
    details?: object,
    file?: string,
    documentId?: string,
  ) {
    const event: BootstrapEvent = {
      id: randomUUID(),
      runId: run.id,
      actor: run.actor,
      phase,
      file,
      documentId,
      status,
      message,
      details,
      createdAt: new Date().toISOString(),
    };
    await this.repo.addEvent(event);
    for (const listener of this.listeners.get(run.id) || []) listener(event);
  }
}
