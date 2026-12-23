import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KnowledgeRepository } from '../src/knowledge.js';
import {
  ReviewContextUnavailableError,
  UnresolvedFindingsError,
  WorkflowService,
  traceWorkflowStep,
} from '../src/workflow.js';

test('review context exposes evidence only for authorized related documents', async (t) => {
  process.env.FACTSTORE_AUTOSTART = 'no';
  process.env.FACTSTORE_DEMO = 'yes';
  const { build } = await import('../src/server.js');
  const documents = [
    {
      id: 'source',
      name: 'Source',
      tenant: 'harrowgate',
      classification: 'internal',
      department: 'operations',
    },
    {
      id: 'other',
      name: 'Other',
      tenant: 'harrowgate',
      classification: 'internal',
      department: 'operations',
    },
    {
      id: 'secret',
      name: 'Secret',
      tenant: 'harrowgate',
      classification: 'restricted',
      department: 'finance',
    },
  ];
  const resolutionReads: string[] = [];
  let includeHidden = true;
  const repo = {
    documents: async () => documents,
    document: async (id: string) => documents.find((doc) => doc.id === id),
    workflow: async (id: string) => (id === 'source' ? { documentId: id } : undefined),
    documentActivity: async () => [
      {
        id: 'one',
        action: 'workflow.activity',
        actor: 'system',
        created: '2026-01-01',
        details: {
          step: 'extract',
          status: 'started',
          skill: 'finance',
          attributes: ['revenue'],
          prompt: 'private prompt',
        },
      },
      {
        id: 'two',
        action: 'workflow.activity',
        actor: 'system',
        created: '2026-01-02',
        details: { step: 'verify', status: 'completed', count: 10 },
      },
      {
        id: 'coverage',
        action: 'workflow.coverage',
        actor: 'system',
        created: '2026-01-03',
        details: {
          sections: [
            { sectionId: 'section', totalCharacters: 21, coveredCharacters: 21, status: 'full' },
          ],
          totalWindows: 1,
          attemptedWindows: 1,
          successfulWindows: 1,
          ruleBased: true,
        },
      },
      {
        id: 'review',
        action: 'workflow.review',
        actor: 'reviewer',
        created: '2026-01-04',
        details: { decision: 'accept', reason: 'Reviewed evidence', prompt: 'private prompt' },
      },
      {
        id: 'approval',
        action: 'workflow.approval',
        actor: 'approver',
        created: '2026-01-05',
        details: { approve: true, reason: 'Independent check' },
      },
      {
        id: 'tokens',
        action: 'workflow.activity',
        actor: 'system',
        created: '2026-01-06',
        details: {
          step: 'pageIndex',
          status: 'completed',
          durationMs: 125,
          usage: { promptTokens: 10, completionTokens: 3, totalTokens: 13 },
        },
      },
    ],
    facts: async () => [
      {
        id: 'fact',
        sectionId: 'section',
        entity: 'Company',
        attribute: 'revenue',
        value: '10',
        evidence: 'Company revenue is 10',
      },
    ],
    sections: async () => [
      { id: 'last', location: 'page:10', text: 'Last page' },
      { id: 'section', location: 'page:1', text: 'Company revenue is 10' },
      { id: 'second', location: 'page:2', text: 'Second page' },
    ],
    findings: async () => [
      {
        id: 'visible',
        documentA: 'source',
        documentB: 'other',
        status: 'resolved',
        kind: 'UNCERTAIN',
        rationale: 'Check dates',
      },
      ...(includeHidden
        ? [
            {
              id: 'hidden',
              documentA: 'source',
              documentB: 'secret',
              status: 'open',
              kind: 'CONTRADICTION',
              rationale: 'Private',
            },
          ]
        : []),
    ],
    findingResolution: async (id: string) => {
      resolutionReads.push(id);
      return {
        id,
        claimA: { evidence: 'Company revenue is 10', sectionText: 'private section text' },
        claimB: { evidence: 'Company revenue is 20', sectionText: 'private section text' },
        review: {
          actor: 'reviewer',
          note: 'Check the date',
          status: 'proposed',
          recommendation: 'accept',
        },
        approval: {
          actor: 'approver',
          reason: 'Confirmed',
          status: 'approved',
          claimDecision: 'accepted',
        },
      };
    },
    processingWarnings: async () => [{ kind: 'extraction', warnings: ['Partial coverage'] }],
    claimDecisions: async () => [
      {
        findingId: 'visible',
        actor: 'approver',
        approved: true,
        reason: 'Visible decision',
        created: '2026-01-03',
        claimDecision: 'declined',
      },
      {
        findingId: 'hidden',
        actor: 'approver',
        approved: true,
        reason: 'Private decision',
        created: '2026-01-03',
      },
    ],
    claimReconsiderations: async () => [
      {
        id: 'request-visible',
        findingId: 'visible',
        status: 'approved',
        requestReason: 'Restored',
      },
      {
        id: 'request-hidden',
        findingId: 'hidden',
        status: 'approved',
        requestReason: 'Private reversal',
      },
    ],
  };
  const workflows = {
    close: async () => {},
    approve: async () => {
      throw new UnresolvedFindingsError();
    },
  };
  const app = await build(
    repo as unknown as KnowledgeRepository,
    workflows as unknown as WorkflowService,
  );
  t.after(() => app.close());
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/workflows/source/review-context' })).statusCode,
    401,
  );
  const login = await app.inject({ method: 'POST', url: '/api/demo/login?role=reader' });
  const cookie = login.cookies[0];
  const headers = { cookie: `${cookie.name}=${cookie.value}` };
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/workflows/secret/review-context', headers }))
      .statusCode,
    404,
  );
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/documents/secret/activity', headers }))
      .statusCode,
    404,
  );
  const activityResponse = await app.inject({
    method: 'GET',
    url: '/api/documents/source/activity',
    headers,
  });
  assert.equal(activityResponse.statusCode, 200);
  const activity = activityResponse.json();
  assert.deepEqual(activity.objective, {
    skill: 'finance',
    attributes: ['revenue'],
    recorded: true,
  });
  assert.equal(activity.claims[0].location, 'page:1');
  assert.equal(activity.events[1].count, undefined);
  assert.equal(activity.coverage.sections[0].location, 'page:1');
  assert.equal(activity.events[2].coverageSummary.full, 1);
  assert.equal(activity.events[3].reason, 'Reviewed evidence');
  assert.equal(activity.events[4].approve, true);
  assert.deepEqual(activity.events[5].usage, {
    promptTokens: 10,
    completionTokens: 3,
    totalTokens: 13,
  });
  assert.deepEqual(
    activity.findings.map((item: { id: string }) => item.id),
    ['visible'],
  );
  assert.equal(activity.findings[0].resolution.claimB.evidence, 'Company revenue is 20');
  assert.equal(activity.findings[0].resolution.review.note, 'Check the date');
  assert.equal(activity.findings[0].resolution.approval.reason, 'Confirmed');
  assert.equal(activity.decisionHistory.findings[0].claimDecision, 'declined');
  assert.deepEqual(
    activity.decisionHistory.reconsiderations.map((item: { id: string }) => item.id),
    ['request-visible'],
  );
  assert.deepEqual(resolutionReads, ['visible']);
  resolutionReads.length = 0;
  assert.doesNotMatch(activityResponse.body, /private section text|Secret|Private|hidden/);
  assert.doesNotMatch(activityResponse.body, /private prompt|Partial coverage/);
  const response = await app.inject({
    method: 'GET',
    url: '/api/workflows/source/review-context',
    headers,
  });
  assert.equal(response.statusCode, 200);
  const context = response.json();
  assert.equal(context.document.name, 'Source');
  assert.equal(context.sections[0].text, 'Company revenue is 10');
  assert.deepEqual(
    context.sections.map((section: { location: string }) => section.location),
    ['page:1', 'page:2', 'page:10'],
  );
  assert.equal(context.facts[0].sectionLocation, 'page:1');
  assert.equal(context.facts[0].sectionText, 'Company revenue is 10');
  assert.equal(context.acceptanceBlocked, true);
  assert.deepEqual(
    context.findings.map((finding: { id: string }) => finding.id),
    ['visible'],
  );
  assert.deepEqual(resolutionReads, ['visible']);
  assert.deepEqual(context.warnings[0].warnings, ['Partial coverage']);
  assert.doesNotMatch(response.body, /Secret|Private|hidden/);
  includeHidden = false;
  const unblocked = await app.inject({
    method: 'GET',
    url: '/api/workflows/source/review-context',
    headers,
  });
  assert.equal(unblocked.json().acceptanceBlocked, false);

  const approver = await app.inject({ method: 'POST', url: '/api/demo/login?role=approver' });
  const approval = await app.inject({
    method: 'POST',
    url: '/api/workflows/source/approve',
    headers: {
      cookie: `${approver.cookies[0].name}=${approver.cookies[0].value}`,
      'x-csrf-token': approver.json().csrf,
    },
    payload: { approve: true, reason: 'Reviewed evidence' },
  });
  assert.equal(approval.statusCode, 409);
  assert.match(approval.json().error, /Unresolved findings/);
});

test('unresolved findings block acceptance before workflow transition or graph resume', async () => {
  const transitions: string[] = [];
  let invocations = 0;
  let recommendation = 'accept';
  let reviewReason = 'Reviewed evidence';
  const repo = {
    workflow: async () => ({ stage: 'approval_pending', reviewer: 'reviewer' }),
    unresolved: async () => 1,
    transitionWorkflow: async (_id: string, _from: string, to: string) => {
      transitions.push(to);
    },
    audit: async () => {},
    document: async () => ({ status: 'rejected' }),
  };
  const graph = {
    getState: async () => ({
      next: ['humanApproval'],
      values: { recommendation, reviewReason, reviewer: 'reviewer' },
    }),
    invoke: async () => {
      invocations++;
      return {};
    },
  };
  const service = Reflect.construct(WorkflowService, [repo, graph, {}]) as WorkflowService;
  await assert.rejects(
    service.approve('document', { actor: 'approver', approve: true, reason: 'Reviewed evidence' }),
    UnresolvedFindingsError,
  );
  assert.deepEqual(transitions, []);
  assert.equal(invocations, 0);
  reviewReason = '';
  await assert.rejects(
    service.approve('document', { actor: 'approver', approve: false, reason: 'Reviewed evidence' }),
    ReviewContextUnavailableError,
  );
  assert.deepEqual(transitions, []);
  reviewReason = 'Reviewed evidence';
  await assert.rejects(
    service.approve('document', { actor: 'reviewer', approve: false, reason: 'Reviewed evidence' }),
    /Self-approval forbidden/,
  );
  recommendation = 'reject';
  const result = await service.approve('document', {
    actor: 'approver',
    approve: true,
    reason: 'Reviewed evidence',
  });
  assert.equal(result.outcome, 'rejected');
  assert.deepEqual(transitions, ['approval_resuming', 'completed']);
  assert.equal(invocations, 1);
});

test('workflow start persists processing warnings and still forwards them to progress', async () => {
  const warning = { kind: 'extraction' as const, warnings: ['Partial coverage'] };
  const audit: Array<{ action: string; details: object }> = [];
  const forwarded: unknown[] = [];
  const repo = {
    workflow: async () => undefined,
    document: async () => ({ domain: 'finance' }),
    extract: async (_id: string, report: (item: typeof warning) => Promise<void>) => {
      await report(warning);
      return 0;
    },
    stageWorkflow: async () => {},
    audit: async (_actor: string, action: string, _id: string, details: object) => {
      audit.push({ action, details });
    },
  };
  const graph = { invoke: async () => ({ __interrupt__: [{}], findings: 0 }) };
  const service = Reflect.construct(WorkflowService, [repo, graph, {}]) as WorkflowService;
  await service.start('document', async (item) => {
    forwarded.push(item);
  });
  assert.deepEqual(forwarded, [warning]);
  assert.deepEqual(
    audit.find((entry) => entry.action === 'workflow.processing_warning'),
    {
      action: 'workflow.processing_warning',
      details: warning,
    },
  );
  assert.equal(Reflect.get(audit[0].details, 'skill'), 'finance');
  assert.ok(Reflect.get(audit[0].details, 'attributes').includes('revenue'));
});

test('workflow activity records failures without storing source content', async () => {
  const events: object[] = [];
  const repo = {
    audit: async (_actor: string, _action: string, _id: string, details: object) => {
      events.push(details);
    },
  };
  await assert.rejects(
    traceWorkflowStep(repo, 'doc', 'verify', async () => {
      throw new Error('confidential source text');
    }),
    /confidential source text/,
  );
  assert.equal(events.length, 2);
  assert.equal((events[1] as { status: string }).status, 'failed');
  assert.equal(Reflect.get(events[0], 'attemptId'), Reflect.get(events[1], 'attemptId'));
  assert.equal(Reflect.get(events[1], 'failureCategory'), 'step_failed');
  assert.doesNotMatch(JSON.stringify(events), /confidential/);
  await traceWorkflowStep(repo, 'doc', 'verify', async () => 1);
  assert.notEqual(Reflect.get(events[0], 'attemptId'), Reflect.get(events[2], 'attemptId'));
  assert.equal(Reflect.get(events[2], 'attemptId'), Reflect.get(events[3], 'attemptId'));
});

test('extraction traces actual fallback coverage and separate processing stages', async () => {
  const events: Array<{ action: string; details: Record<string, unknown> }> = [];
  const repo = new KnowledgeRepository(
    { url: 'http://127.0.0.1:2480', database: 'test', username: 'test', password: 'test' },
    {
      providerType: 'hybrid',
      extract: async () => ({
        claims: [],
        warnings: [],
        llmStatus: 'failed',
        usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 },
      }),
    },
    {
      providerType: 'hybrid',
      summarize: async () => ({
        summary: { title: 'Title', summary: 'Summary', keywords: [], hierarchy: [], confidence: 1 },
        warnings: ['fallback'],
        method: 'deterministic',
        fallback: 'llm_unavailable',
      }),
    },
    { providerType: 'deterministic', resolve: async () => [] },
    undefined,
    'full',
  );
  Reflect.set(repo, 'facts', async () => []);
  Reflect.set(repo, 'document', async () => ({ id: 'doc', domain: 'finance' }));
  Reflect.set(repo, 'sections', async () => [
    { id: 'section', documentId: 'doc', location: 'page:1', text: 'private source text' },
  ]);
  Reflect.set(repo, 'pageIndex', async () => []);
  Reflect.set(repo, 'query', async () => []);
  Reflect.set(repo, 'transaction', async (run: (tx: object) => Promise<void>) => run({}));
  Reflect.set(repo, 'record', async () => {});
  Reflect.set(repo, 'edge', async () => {});
  Reflect.set(
    repo,
    'audit',
    async (_actor: string, action: string, _target: string, details: Record<string, unknown>) => {
      events.push({ action, details });
    },
  );
  const { value, usage } = await repo.withUsageScope(() => repo.extract('doc'));
  assert.equal(value, 0);
  assert.deepEqual(usage, { promptTokens: 20, completionTokens: 8, totalTokens: 28 });
  const coverage = events.find((event) => event.action === 'workflow.coverage')?.details;
  assert.deepEqual(coverage?.sections, [
    {
      sectionId: 'section',
      totalCharacters: 19,
      coveredCharacters: 0,
      status: 'none',
    },
  ]);
  assert.equal(coverage?.ruleBased, true);
  assert.deepEqual(
    events.find((event) => event.action === 'workflow.page_index_summary')?.details,
    { llm: 0, deterministic: 1, failed: 0, fallback: 1 },
  );
  for (const step of ['factExtraction', 'pageIndex', 'entityResolution', 'persist']) {
    assert.ok(
      events.some((event) => event.details.step === step && event.details.status === 'completed'),
    );
  }
  assert.deepEqual(
    events.find(
      (event) => event.details.step === 'factExtraction' && event.details.status === 'completed',
    )?.details.usage,
    usage,
  );
  assert.equal(
    events.find(
      (event) => event.details.step === 'pageIndex' && event.details.status === 'completed',
    )?.details.usage,
    null,
  );
  Reflect.set(repo, 'pageIndexProvider', {
    providerType: 'llm',
    summarize: async () => ({
      summary: { title: 'Title', summary: 'Summary', keywords: [], hierarchy: [], confidence: 1 },
      warnings: [],
      method: 'llm',
      usage: { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
    }),
  });
  assert.equal(await repo.reindexPageIndex('doc'), 1);
  assert.deepEqual(
    events
      .filter((event) => event.details.step === 'pageIndex' && event.details.status === 'completed')
      .at(-1)?.details.usage,
    { promptTokens: 3, completionTokens: 1, totalTokens: 4 },
  );
  assert.doesNotMatch(JSON.stringify(events), /private source text|"warnings"/);
});

test('nested usage scopes isolate concurrent documents, include parent totals and retain failed attempts', async () => {
  const repo = new KnowledgeRepository({
    url: 'http://127.0.0.1:2480',
    database: 'test',
    username: 'test',
    password: 'test',
  });
  const events: Array<{ documentId: string; details: Record<string, unknown> }> = [];
  Reflect.set(
    repo,
    'audit',
    async (
      _actor: string,
      _action: string,
      documentId: string,
      details: Record<string, unknown>,
    ) => {
      events.push({ documentId, details });
    },
  );
  const capture = async <T>(
    run: () => Promise<T>,
    report: (
      usage: { promptTokens: number; completionTokens: number; totalTokens: number } | null,
    ) => void,
  ) => (await repo.withUsageScope(run, report)).value;
  const execute = (id: string, n: number) =>
    repo.withUsageScope(() =>
      traceWorkflowStep(
        repo,
        id,
        'factExtraction',
        async () => {
          await new Promise((resolve) => setTimeout(resolve, n === 1 ? 10 : 1));
          repo.recordUsage({ promptTokens: n, completionTokens: n * 2, totalTokens: n * 3 });
          return 1;
        },
        {},
        capture,
      ),
    );
  const [first, second] = await Promise.all([execute('one', 1), execute('two', 10)]);
  assert.deepEqual(first.usage, { promptTokens: 1, completionTokens: 2, totalTokens: 3 });
  assert.deepEqual(second.usage, { promptTokens: 10, completionTokens: 20, totalTokens: 30 });
  assert.deepEqual(
    events.find((event) => event.documentId === 'one' && event.details.status === 'completed')
      ?.details.usage,
    first.usage,
  );
  assert.deepEqual(
    events.find((event) => event.documentId === 'two' && event.details.status === 'completed')
      ?.details.usage,
    second.usage,
  );
  await assert.rejects(
    traceWorkflowStep(
      repo,
      'failed',
      'factExtraction',
      async () => {
        repo.recordUsage({ promptTokens: 2, completionTokens: 1, totalTokens: 3 });
        throw new Error('confidential');
      },
      {},
      capture,
    ),
  );
  assert.deepEqual(
    events.find((event) => event.documentId === 'failed' && event.details.status === 'failed')
      ?.details.usage,
    { promptTokens: 2, completionTokens: 1, totalTokens: 3 },
  );
  await traceWorkflowStep(repo, 'no-report', 'pageIndex', async () => 0, {}, capture);
  assert.equal(
    events.find((event) => event.documentId === 'no-report' && event.details.status === 'completed')
      ?.details.usage,
    null,
  );
});

test('processing warning history combines legacy events without duplicates', async () => {
  const repo = new KnowledgeRepository({
    url: 'http://127.0.0.1:2480',
    database: 'test',
    username: 'test',
    password: 'test',
  });
  Reflect.set(repo, 'db', {
    query: async ({ command }: { command: string }) => ({
      result: command.includes('HGAudit')
        ? [{ details: { kind: 'extraction', warnings: ['Partial coverage'] } }]
        : [
            {
              message: 'Extraction guardrail warning',
              details: { documentId: 'doc', warnings: ['Partial coverage'] },
            },
            {
              message: 'Extraction guardrail warning',
              details: { documentId: 'doc', warnings: ['Partial coverage'] },
            },
            {
              message: 'PageIndex guardrail warning',
              details: { documentId: 'doc', sectionId: 'section', warnings: ['Timeout'] },
            },
          ],
    }),
  });
  assert.deepEqual(await repo.processingWarnings('doc'), [
    { kind: 'extraction', sectionId: undefined, warnings: ['Partial coverage'] },
    { kind: 'extraction', sectionId: undefined, warnings: ['Partial coverage'] },
    { kind: 'page_index', sectionId: 'section', warnings: ['Timeout'] },
  ]);
});
