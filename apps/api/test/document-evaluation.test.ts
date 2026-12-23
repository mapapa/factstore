import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  scoreDocumentEvaluation,
  type DocumentEvaluationInput,
  type DocumentEvaluationRecord,
} from '../src/document-evaluation.js';
import { KnowledgeRepository } from '../src/knowledge.js';
import type { WorkflowService } from '../src/workflow.js';
import type { FactRecord, FindingRecord, SectionRecord } from '../src/types.js';
import { storyTiming } from '../../web/src/story-timing.js';

const section: SectionRecord = {
  id: 's',
  documentId: 'source',
  location: 'page:1',
  text: 'Acme revenue is 10. Acme margin is 5.',
};
const fact: FactRecord = {
  id: 'a',
  documentId: 'source',
  sectionId: 's',
  entity: 'Acme',
  attribute: 'revenue',
  value: '10',
  modality: 'actual',
  evidence: 'Acme revenue is 10.',
};
const peer: FactRecord = {
  ...fact,
  id: 'b',
  documentId: 'peer',
  sectionId: 'p',
  value: '20',
  evidence: 'Acme revenue is 20.',
};
const finding: FindingRecord = {
  id: 'f',
  documentA: 'peer',
  documentB: 'source',
  factA: 'b',
  factB: 'a',
  kind: 'CONTRADICTION',
  rationale: 'Different values',
  status: 'open',
  proposedBy: null,
  decidedBy: null,
  notes: '',
};
const input: DocumentEvaluationInput = {
  sections: [
    {
      sectionId: 's',
      expected: [
        {
          entity: 'Acme',
          attribute: 'revenue',
          value: '10',
          modality: 'actual',
          evidence: 'Acme revenue is 10.',
        },
        {
          entity: 'Acme',
          attribute: 'margin',
          value: '5',
          modality: 'actual',
          evidence: 'Acme margin is 5.',
        },
      ],
    },
  ],
  comparisons: [
    { sourceFactId: 'a', peerDocumentId: 'peer', peerFactId: 'b', expected: 'CONTRADICTION' },
  ],
};

test('evaluation scores labelled sections and recorded comparisons without inventing evidence', () => {
  const extra = { ...fact, id: 'extra', attribute: 'cost' };
  const result = scoreDocumentEvaluation(input, [section], [fact, extra], [peer], [finding]);
  assert.deepEqual(result.extraction, {
    truePositive: 1,
    falsePositive: 1,
    falseNegative: 1,
    precision: 0.5,
    recall: 0.5,
  });
  assert.equal(result.comparisons.accuracy, 1);
  assert.equal(result.comparisons.precision, 1);
  assert.equal(result.comparisons.recall, 1);
  const missed = scoreDocumentEvaluation(input, [section], [fact], [peer], []);
  assert.equal(missed.comparisons.recall, 0);
  assert.equal(missed.comparisons.precision, null);
  const ambiguous = scoreDocumentEvaluation(
    input,
    [section],
    [fact],
    [peer],
    [finding, { ...finding, id: 'different', kind: 'UNCERTAIN' }],
  );
  assert.equal(ambiguous.comparisons.ambiguous, 1);
  assert.equal(ambiguous.comparisons.scored, 0);
  assert.equal(ambiguous.comparisons.accuracy, null);
  const empty = scoreDocumentEvaluation(
    { sections: [{ sectionId: 's', expected: [] }], comparisons: [] },
    [section],
    [],
    [],
    [],
  );
  assert.equal(empty.extraction.precision, null);
  assert.equal(empty.extraction.recall, null);
  assert.throws(
    () =>
      scoreDocumentEvaluation(
        {
          ...input,
          sections: [
            {
              sectionId: 's',
              expected: [{ ...input.sections[0].expected[0], evidence: 'invented' }],
            },
          ],
        },
        [section],
        [fact],
        [peer],
        [],
      ),
    /evidence/,
  );
  assert.throws(
    () =>
      scoreDocumentEvaluation(
        { ...input, comparisons: [input.comparisons[0], input.comparisons[0]] },
        [section],
        [fact],
        [peer],
        [],
      ),
    /duplicate/,
  );
});

test('recorded lifecycle times do not infer missing or negative human waits', () => {
  const events = [
    {
      action: 'workflow.activity',
      step: 'extract',
      status: 'started',
      created: '2026-01-01T00:00:00Z',
    },
    { action: 'workflow.started', created: '2026-01-01T00:00:10Z' },
    { action: 'workflow.review_submitted', created: '2026-01-01T00:01:10Z' },
    { action: 'workflow.review', created: '2026-01-01T00:01:12Z' },
    { action: 'workflow.approval_submitted', created: '2026-01-01T00:03:12Z' },
    { action: 'workflow.approval', created: '2026-01-01T00:03:14Z' },
  ];
  assert.deepEqual(storyTiming(events), {
    processing: 10000,
    reviewWait: 60000,
    approvalWait: 120000,
    lifecycle: 194000,
    basis: 'extraction',
    parsing: null,
  });
  const withParsing = storyTiming([
    {
      action: 'document.uploaded',
      created: '2025-12-31T23:59:58Z',
      parsingStartedAt: '2025-12-31T23:59:55Z',
      parsingDurationMs: 3000,
    },
    ...events,
  ]);
  assert.equal(withParsing.basis, 'parsing');
  assert.equal(withParsing.parsing, 3000);
  assert.equal(withParsing.processing, 15000);
  assert.equal(withParsing.lifecycle, 199000);
  assert.equal(
    storyTiming(events.filter((event) => event.action !== 'workflow.review_submitted')).reviewWait,
    null,
  );
  assert.equal(
    storyTiming(
      events.map((event) =>
        event.action === 'workflow.approval_submitted'
          ? { ...event, created: '2025-01-01' }
          : event,
      ),
    ).approvalWait,
    null,
  );
});

test('repository enforces independent evaluation approval and records the decision', async () => {
  const repo = new KnowledgeRepository({
    url: 'http://127.0.0.1:2480',
    database: 'test',
    username: 'test',
    password: 'test',
  });
  const record = {
    id: 'evaluation',
    documentId: 'source',
    proposedBy: 'reviewer',
    status: 'pending',
  };
  const audits: object[] = [];
  Reflect.set(repo, 'transaction', async (run: (tx: object) => Promise<void>) => run({}));
  Reflect.set(repo, 'query', async () => [record]);
  Reflect.set(repo, 'command', async (_tx: unknown, _sql: string, params: { status: string }) => {
    record.status = params.status;
  });
  Reflect.set(repo, 'record', async (_tx: unknown, _type: string, payload: object) => {
    audits.push(payload);
  });
  await assert.rejects(
    repo.decideDocumentEvaluation('evaluation', 'source', 'reviewer', true, 'Reviewed labels'),
    /Independent/,
  );
  assert.equal(record.status, 'pending');
  await repo.decideDocumentEvaluation('evaluation', 'source', 'approver', true, 'Reviewed labels');
  assert.equal(record.status, 'approved');
  assert.equal(Reflect.get(audits[0], 'action'), 'evaluation.decided');
  await assert.rejects(
    repo.decideDocumentEvaluation('evaluation', 'source', 'approver', true, 'Reviewed labels'),
    /unavailable/,
  );
});

test('evaluation APIs enforce scope, permissions and independent approval', async (t) => {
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
      id: 'peer',
      name: 'Peer',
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
  const records: DocumentEvaluationRecord[] = [];
  let verified = true;
  const repo = {
    documents: async () => documents,
    document: async (id: string) => documents.find((doc) => doc.id === id),
    sections: async () => [section],
    facts: async (id: string) =>
      id === 'source' ? [fact] : id === 'peer' ? [peer] : [{ ...peer, documentId: 'secret' }],
    findings: async () => [finding],
    documentActivity: async () =>
      verified
        ? [{ action: 'workflow.activity', details: { step: 'verify', status: 'completed' } }]
        : [],
    documentEvaluations: async () => records,
    saveDocumentEvaluation: async (item: DocumentEvaluationRecord) => {
      records.push(item);
    },
    decideDocumentEvaluation: async (
      id: string,
      _doc: string,
      actor: string,
      approve: boolean,
      reason: string,
    ) => {
      const item = records.find((row) => row.id === id);
      if (!item || item.status !== 'pending')
        throw new Error('Evaluation unavailable for approval');
      if (item.proposedBy === actor) throw new Error('Independent approver required');
      item.status = approve ? 'approved' : 'rejected';
      item.decidedBy = actor;
      item.reason = reason;
    },
  };
  const app = await build(
    repo as unknown as KnowledgeRepository,
    { close: async () => {} } as unknown as WorkflowService,
  );
  t.after(() => app.close());
  const login = async (role: string) => {
    const response = await app.inject({ method: 'POST', url: `/api/demo/login?role=${role}` });
    return {
      cookie: `${response.cookies[0].name}=${response.cookies[0].value}`,
      'x-csrf-token': response.json().csrf,
    };
  };
  const reader = await login('reader'),
    admin = await login('admin'),
    approver = await login('approver');
  const url = '/api/documents/source/evaluations';
  assert.equal(
    (await app.inject({ method: 'POST', url, headers: reader, payload: input })).statusCode,
    403,
  );
  assert.equal(
    (await app.inject({ method: 'POST', url, headers: reader, payload: {} })).statusCode,
    403,
  );
  assert.equal(
    (await app.inject({ method: 'POST', url, headers: admin, payload: {} })).statusCode,
    400,
  );
  verified = false;
  assert.equal(
    (await app.inject({ method: 'POST', url, headers: admin, payload: input })).statusCode,
    409,
  );
  verified = true;
  const created = await app.inject({ method: 'POST', url, headers: admin, payload: input });
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().metrics.extraction.recall, 0.5);
  assert.equal(created.json().snapshot.comparisons[0].peer.evidence, peer.evidence);
  const decisionUrl = `${url}/${created.json().id}/decision`;
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: decisionUrl,
        headers: admin,
        payload: { approve: true, reason: 'Reviewed labels' },
      })
    ).statusCode,
    409,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: decisionUrl,
        headers: approver,
        payload: { approve: true, reason: 'Reviewed labels' },
      })
    ).statusCode,
    200,
  );
  assert.equal(records[0].status, 'approved');
  assert.equal(
    (await app.inject({ method: 'POST', url, headers: approver, payload: input })).statusCode,
    403,
  );
  const restricted = {
    ...input,
    comparisons: [{ ...input.comparisons[0], peerDocumentId: 'secret' }],
  };
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url,
        headers: await login('reviewer'),
        payload: restricted,
      })
    ).statusCode,
    404,
  );
  records.push({ ...records[0], id: 'hidden', input: restricted });
  const list = await app.inject({ method: 'GET', url, headers: reader });
  assert.deepEqual(
    list.json().map((row: DocumentEvaluationRecord) => row.id),
    [records[0].id],
  );
  assert.doesNotMatch(list.body, /hidden|secret/);
  documents[1].classification = 'restricted';
  documents[1].department = 'finance';
  const revoked = await app.inject({ method: 'GET', url, headers: reader });
  assert.deepEqual(revoked.json(), []);
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: decisionUrl,
        headers: approver,
        payload: { approve: true, reason: 'Reviewed labels' },
      })
    ).statusCode,
    404,
  );
});
