import { writeFile } from 'node:fs/promises';
import { WorkflowService } from './workflow.js';
import type { KnowledgeRepository } from './knowledge.js';
import type { DocumentRecord, WorkflowRecord } from './types.js';

interface WorkflowEvaluationResult {
  resumeSuccess: boolean;
  selfApprovalRejected: boolean;
  checkpointDurable: boolean;
  reviewResumed: boolean;
  approvalCompleted: boolean;
  durationMs: number;
  errors: string[];
}

class EvaluationRepository {
  private readonly workflowRecords = new Map<string, WorkflowRecord>();
  readonly documentRecord: DocumentRecord = {
    id: 'evaluation-document',
    name: 'evaluation.docx',
    sha256: 'evaluation',
    domain: 'security',
    department: 'operations',
    classification: 'internal',
    tenant: 'harrowgate',
    status: 'pending',
    uploader: 'evaluation',
    created: new Date().toISOString(),
  };
  async document(id: string) {
    return id === this.documentRecord.id ? this.documentRecord : undefined;
  }
  async extract() {
    return 1;
  }
  async countCandidates() {
    return 0;
  }
  async verify() {
    return 0;
  }
  async unresolved() {
    return 0;
  }
  async graphDocument() {
    return { nodes: [{ id: this.documentRecord.id, type: 'Document' as const }], edges: [] };
  }
  async workflow(id: string) {
    return this.workflowRecords.get(id);
  }
  async workflows() {
    return [...this.workflowRecords.values()];
  }
  async stageWorkflow(record: WorkflowRecord) {
    this.workflowRecords.set(record.documentId, { ...record });
  }
  async transitionWorkflow(
    id: string,
    expected: string,
    next: string,
    updates: Record<string, unknown> = {},
  ) {
    const record = this.workflowRecords.get(id);
    if (!record || record.stage !== expected) throw new Error('Workflow stage mismatch');
    this.workflowRecords.set(id, {
      ...record,
      ...updates,
      stage: next,
      updatedAt: new Date().toISOString(),
    });
  }
  async audit() {}
  async finalize(id: string, _actor: string, accept: boolean) {
    this.documentRecord.status = accept ? 'accepted' : 'rejected';
  }
}

export async function evaluateWorkflow(pg: string): Promise<WorkflowEvaluationResult> {
  const started = Date.now(),
    errors: string[] = [];
  const repo = new EvaluationRepository();
  let resumeSuccess = false,
    selfApprovalRejected = false,
    checkpointDurable = false,
    reviewResumed = false,
    approvalCompleted = false;
  let first: WorkflowService | undefined, second: WorkflowService | undefined;
  try {
    first = await WorkflowService.create(repo as unknown as KnowledgeRepository, pg);
    await first.start(repo['documentRecord'].id);
    await first.close();
    first = undefined;
    second = await WorkflowService.create(repo as unknown as KnowledgeRepository, pg);
    const restored = await second.get(repo['documentRecord'].id);
    resumeSuccess = restored?.graphNext?.includes('humanReview') === true;
    checkpointDurable = resumeSuccess;
    await second.recommend(repo['documentRecord'].id, {
      actor: 'reviewer',
      decision: 'accept',
      reason: 'Evidence reviewed',
    });
    reviewResumed = true;
    await second.close();
    second = undefined;
    first = await WorkflowService.create(repo as unknown as KnowledgeRepository, pg);
    const approvalRestored = await first.get(repo['documentRecord'].id);
    checkpointDurable =
      checkpointDurable && approvalRestored?.graphNext?.includes('humanApproval') === true;
    try {
      await first.approve(repo['documentRecord'].id, {
        actor: 'reviewer',
        approve: true,
        reason: 'Self approval attempt',
      });
    } catch (error) {
      selfApprovalRejected =
        error instanceof Error && error.message.includes('Self-approval forbidden');
    }
    await first.approve(repo['documentRecord'].id, {
      actor: 'approver',
      approve: true,
      reason: 'Independent approval',
    });
    approvalCompleted = true;
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    await first?.close();
    await second?.close();
  }
  return {
    resumeSuccess,
    selfApprovalRejected,
    checkpointDurable,
    reviewResumed,
    approvalCompleted,
    durationMs: Date.now() - started,
    errors,
  };
}

const pg = process.env.FACTSTORE_LANGGRAPH_POSTGRES_URL || process.env.LANGGRAPH_POSTGRES_URL;
if (!pg) {
  console.error('FACTSTORE_LANGGRAPH_POSTGRES_URL is required');
  process.exit(2);
}
const report = await evaluateWorkflow(pg);
await writeFile('factstore-workflow-evaluation-report.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (
  !report.resumeSuccess ||
  !report.selfApprovalRejected ||
  !report.checkpointDurable ||
  !report.reviewResumed ||
  !report.approvalCompleted
)
  process.exitCode = 1;
