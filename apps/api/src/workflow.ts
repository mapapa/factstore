/** Document pipeline runs in LangGraph; knowledge mutations are ArcadeDB transactions. */
import { StateGraph, StateSchema, START, END, interrupt, Command } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import * as z from 'zod';
import type { ExtractionWarning, KnowledgeRepository } from './knowledge.js';
import type { DocumentRecord, WorkflowRecord } from './types.js';
import { selectDomainSkill } from './domain-skills.js';
import { traceWorkflowStep } from './processing-trace.js';
export { traceWorkflowStep } from './processing-trace.js';

const State = new StateSchema({
  documentId: z.string(),
  facts: z.number().optional(),
  candidates: z.number().optional(),
  findings: z.number().optional(),
  graphEdges: z.number().optional(),
  domain: z.string().optional(),
  reviewer: z.string().optional(),
  recommendation: z.enum(['accept', 'reject']).optional(),
  reviewReason: z.string().optional(),
  approver: z.string().optional(),
  allowed: z.boolean().optional(),
  approvalReason: z.string().optional(),
  outcome: z.enum(['accepted', 'rejected']).optional(),
});
type Review = { actor: string; decision: 'accept' | 'reject'; reason: string };
type Approval = { actor: string; approve: boolean; reason: string };

export class UnresolvedFindingsError extends Error {
  constructor() {
    super('Unresolved findings block document acceptance');
  }
}
export class ReviewContextUnavailableError extends Error {
  constructor() {
    super('Reviewer, recommendation or review rationale is unavailable');
  }
}

export async function extractWorkflowFacts(
  repo: Pick<KnowledgeRepository, 'extract'>,
  state: { documentId: string; facts?: number },
) {
  return { facts: state.facts ?? (await repo.extract(state.documentId)) };
}

export class WorkflowService {
  private constructor(
    private readonly repo: KnowledgeRepository,
    private readonly graph: any,
    private readonly saver: PostgresSaver,
  ) {}
  static async create(repo: KnowledgeRepository, pg: string) {
    if (!pg) throw new Error('LANGGRAPH_POSTGRES_URL missing');
    const saver = PostgresSaver.fromConnString(pg);
    await saver.setup();
    const graph = new StateGraph(State)
      .addNode('load', async (state) => {
        const doc = await repo.document(state.documentId);
        if (!doc || doc.status !== 'pending') throw new Error('Document must be pending');
        return { domain: doc.domain };
      })
      .addNode('extract', (state) => extractWorkflowFacts(repo, state))
      .addNode('retrieveCandidates', async (state) => ({
        candidates: await traceWorkflowStep(repo, state.documentId, 'retrieveCandidates', () =>
          repo.countCandidates(state.documentId),
        ),
      }))
      .addNode('verify', async (state) => ({
        findings: await traceWorkflowStep(repo, state.documentId, 'verify', () =>
          repo.verify(state.documentId),
        ),
      }))
      .addNode('project', async (state) => ({
        graphEdges: await traceWorkflowStep(
          repo,
          state.documentId,
          'project',
          async () => (await repo.graphDocument(state.documentId)).edges.length,
        ),
      }))
      .addNode('humanReview', (state) => {
        // This node has no side effects before interrupt; LangGraph may re-enter it.
        const response = interrupt({
          kind: 'review',
          documentId: state.documentId,
          findings: state.findings,
          facts: state.facts,
          question: 'Review evidence and recommend acceptance or rejection',
        }) as Review;
        if (
          !response ||
          !['accept', 'reject'].includes(response.decision) ||
          !response.actor ||
          !response.reason ||
          response.reason.trim().length < 5
        )
          throw Error('Invalid review response');
        return {
          reviewer: response.actor,
          recommendation: response.decision,
          reviewReason: response.reason,
        };
      })
      .addNode('humanApproval', (state) => {
        const response = interrupt({
          kind: 'approval',
          documentId: state.documentId,
          recommendation: state.recommendation,
          reviewer: state.reviewer,
          reason: state.reviewReason,
          question: 'Approve or reject the reviewer recommendation',
        }) as Approval;
        if (
          !response ||
          !response.actor ||
          typeof response.approve !== 'boolean' ||
          !response.reason ||
          response.reason.trim().length < 5
        )
          throw Error('Invalid approval response');
        if (response.actor === state.reviewer) throw Error('Independent approver required');
        return {
          approver: response.actor,
          allowed: response.approve,
          approvalReason: response.reason,
        };
      })
      .addNode('finalize', async (state) => {
        const accept = state.allowed === true && state.recommendation === 'accept';
        await repo.finalize(
          state.documentId,
          state.approver || 'unknown',
          accept,
          state.approvalReason || 'No approval rationale',
        );
        return { outcome: accept ? ('accepted' as const) : ('rejected' as const) };
      })
      .addEdge(START, 'load')
      .addEdge('load', 'extract')
      .addEdge('extract', 'retrieveCandidates')
      .addEdge('retrieveCandidates', 'verify')
      .addEdge('verify', 'project')
      .addEdge('project', 'humanReview')
      .addEdge('humanReview', 'humanApproval')
      .addEdge('humanApproval', 'finalize')
      .addEdge('finalize', END)
      .compile({ checkpointer: saver });
    return new WorkflowService(repo, graph, saver);
  }
  // Preserve the legacy thread prefix so existing checkpoint histories remain resumable.
  private config(id: string) {
    return { configurable: { thread_id: `harrowgate-document-${id}` } };
  }
  async start(
    documentId: string,
    onWarning?: (warning: ExtractionWarning) => void | Promise<void>,
  ) {
    if (await this.repo.workflow(documentId)) throw Error('Already registered');
    const document = await this.repo.document(documentId);
    if (!document) throw Error('Document unavailable');
    const skill = selectDomainSkill(document.domain);
    const facts = await traceWorkflowStep(
      this.repo,
      documentId,
      'extract',
      () =>
        this.repo.extract(documentId, async (warning) => {
          await this.repo.audit('system', 'workflow.processing_warning', documentId, warning);
          await onWarning?.(warning);
        }),
      { skill: skill.name, attributes: skill.attributeVocabulary },
    );
    const result = await this.graph.invoke({ documentId, facts }, this.config(documentId));
    if (!(result as { __interrupt__?: unknown[] }).__interrupt__?.length)
      throw Error('Review interrupt missing');
    const run: WorkflowRecord = {
      documentId,
      threadId: this.config(documentId).configurable.thread_id,
      stage: 'review_pending',
      reviewer: null,
      approver: null,
      updatedAt: new Date().toISOString(),
    };
    await this.repo.stageWorkflow(run);
    await this.repo.audit('system', 'workflow.started', documentId, { stage: run.stage });
    return { documentId, stage: run.stage, findings: result.findings ?? 0 };
  }
  async get(id: string) {
    const run = await this.repo.workflow(id);
    if (!run) return undefined;
    const state = await this.graph.getState(this.config(id));
    return {
      ...run,
      graphNext: [...state.next],
      values: state.values,
      interruptions: state.tasks
        .flatMap((task: any) => task.interrupts ?? [])
        .map((x: any) => x.value),
    };
  }
  async list() {
    return this.repo.workflows();
  }
  async recommend(id: string, review: Review) {
    const record = await this.repo.workflow(id);
    if (record?.stage !== 'review_pending') throw Error('Not awaiting review');
    const snapshot = await this.graph.getState(this.config(id));
    if (!snapshot.next.includes('humanReview')) throw Error('Checkpoint does not await review');
    await this.repo.transitionWorkflow(id, 'review_pending', 'review_resuming');
    try {
      await this.repo.audit(review.actor, 'workflow.review_submitted', id);
      const response = await this.graph.invoke(new Command({ resume: review }), this.config(id));
      if (!(response as { __interrupt__?: unknown[] }).__interrupt__?.length)
        throw Error('Approval interrupt missing');
      await this.repo.transitionWorkflow(id, 'review_resuming', 'approval_pending', {
        reviewer: review.actor,
      });
      await this.repo.audit(review.actor, 'workflow.review', id, {
        decision: review.decision,
        reason: review.reason,
      });
      return { documentId: id, stage: 'approval_pending' };
    } catch (e) {
      await this.repo.transitionWorkflow(id, 'review_resuming', 'error');
      throw e;
    }
  }
  async approve(id: string, approval: Approval) {
    const record = await this.repo.workflow(id);
    if (record?.stage !== 'approval_pending') throw Error('Not awaiting approval');
    if (record.reviewer === approval.actor) throw Error('Self-approval forbidden');
    const snapshot = await this.graph.getState(this.config(id));
    if (!snapshot.next.includes('humanApproval')) throw Error('Checkpoint does not await approval');
    if (
      !['accept', 'reject'].includes(snapshot.values.recommendation) ||
      typeof snapshot.values.reviewer !== 'string' ||
      !snapshot.values.reviewer ||
      snapshot.values.reviewer !== record.reviewer ||
      typeof snapshot.values.reviewReason !== 'string' ||
      !snapshot.values.reviewReason.trim()
    )
      throw new ReviewContextUnavailableError();
    if (
      approval.approve &&
      snapshot.values.recommendation === 'accept' &&
      (await this.repo.unresolved(id)) > 0
    )
      throw new UnresolvedFindingsError();
    await this.repo.transitionWorkflow(id, 'approval_pending', 'approval_resuming');
    try {
      await this.repo.audit(approval.actor, 'workflow.approval_submitted', id);
      const result = await this.graph.invoke(new Command({ resume: approval }), this.config(id));
      if ((result as { __interrupt__?: unknown[] }).__interrupt__?.length)
        throw Error('Unexpected interrupt');
      await this.repo.transitionWorkflow(id, 'approval_resuming', 'completed', {
        approver: approval.actor,
      });
      await this.repo.audit(approval.actor, 'workflow.approval', id, {
        approve: approval.approve,
        reason: approval.reason,
      });
      const doc = await this.repo.document(id);
      return { documentId: id, stage: 'completed', outcome: doc?.status };
    } catch (e) {
      await this.repo.transitionWorkflow(id, 'approval_resuming', 'error');
      throw e;
    }
  }
  async close() {
    await this.saver.end();
  }
}
