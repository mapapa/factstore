import { randomUUID } from 'node:crypto';
import type { KnowledgeRepository, UsageTotals } from './knowledge.js';

export async function traceWorkflowStep<T>(
  repo: Pick<KnowledgeRepository, 'audit'>,
  documentId: string,
  step: string,
  run: () => Promise<T>,
  details: Record<string, unknown> = {},
  captureUsage?: (
    run: () => Promise<T>,
    capture: (usage: UsageTotals | null) => void,
  ) => Promise<T>,
): Promise<T> {
  const started = Date.now();
  const attemptId = randomUUID();
  await repo.audit('system', 'workflow.activity', documentId, {
    step,
    status: 'started',
    attemptId,
    ...details,
  });
  let result: T;
  let usage: UsageTotals | null | undefined;
  try {
    result = captureUsage ? await captureUsage(run, (value) => (usage = value)) : await run();
  } catch (error) {
    try {
      await repo.audit('system', 'workflow.activity', documentId, {
        step,
        status: 'failed',
        attemptId,
        durationMs: Date.now() - started,
        failureCategory: 'step_failed',
        ...(usage !== undefined ? { usage } : {}),
      });
    } catch (traceError) {
      throw new AggregateError([error, traceError], 'Workflow step and activity recording failed');
    }
    throw error;
  }
  await repo.audit('system', 'workflow.activity', documentId, {
    step,
    status: 'completed',
    attemptId,
    durationMs: Date.now() - started,
    ...(typeof result === 'number' ? { count: result } : {}),
    ...(usage !== undefined ? { usage } : {}),
  });
  return result;
}
