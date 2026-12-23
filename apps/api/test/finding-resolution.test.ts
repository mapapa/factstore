import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KnowledgeRepository } from '../src/knowledge.js';
import { demoUsers } from '../src/security.js';
import type {
  ClaimReconsideration,
  DocumentRecord,
  FactRecord,
  FindingRecord,
  SectionRecord,
} from '../src/types.js';
import type { WorkflowService } from '../src/workflow.js';

function fixture() {
  const documents: DocumentRecord[] = ['old', 'new'].map((id) => ({
    id,
    name: `${id}.pdf`,
    sha256: id,
    domain: 'finance',
    department: 'operations',
    classification: 'internal',
    tenant: 'harrowgate',
    status: 'accepted',
    uploader: 'user',
    created: '2026-01-01',
  }));
  const sections: SectionRecord[] = [
    { id: 'old-section', documentId: 'old', location: 'page:1', text: 'Acme revenue is $10.' },
    {
      id: 'new-section',
      documentId: 'new',
      location: 'page:2',
      text: 'Acme revenue is $20. Other source text.',
    },
  ];
  const facts: FactRecord[] = [
    {
      id: 'old-fact',
      documentId: 'old',
      sectionId: 'old-section',
      entity: 'Acme',
      attribute: 'revenue',
      value: '$10',
      modality: 'actual',
      evidence: 'Acme revenue is $10.',
    },
    {
      id: 'new-fact',
      documentId: 'new',
      sectionId: 'new-section',
      entity: 'Acme',
      attribute: 'revenue',
      value: '$20',
      modality: 'actual',
      evidence: 'Acme revenue is $20.',
    },
  ];
  const finding: FindingRecord = {
    id: 'finding',
    documentA: 'old',
    documentB: 'new',
    factA: 'old-fact',
    factB: 'new-fact',
    kind: 'CONTRADICTION',
    rationale: 'Different values',
    status: 'open',
    proposedBy: null,
    decidedBy: null,
    notes: '',
  };
  const decisions: Array<Record<string, unknown>> = [];
  const audits: Array<Record<string, unknown>> = [];
  const reconsiderations: ClaimReconsideration[] = [];
  const db = {
    async query({ command, params = {} }: { command: string; params?: Record<string, unknown> }) {
      let result: object[] = [];
      if (command === 'SELECT FROM HGDocument') result = documents;
      else if (command.startsWith('SELECT FROM HGDocument WHERE id'))
        result = documents.filter((d) => d.id === params.id);
      else if (command.startsWith('SELECT FROM HGFact WHERE documentId'))
        result = facts.filter((f) => f.documentId === params.id);
      else if (command === 'SELECT FROM HGFact') result = facts;
      else if (command.startsWith('SELECT FROM HGFact WHERE id'))
        result = facts.filter((f) => f.id === params.id);
      else if (command.startsWith('SELECT FROM HGFact WHERE entity'))
        result = facts.filter(
          (f) =>
            f.entity === params.entity &&
            f.attribute === params.attr &&
            f.documentId !== (params.docId ?? params.documentId),
        );
      else if (command.startsWith('SELECT FROM HGSection WHERE documentId'))
        result = sections.filter((s) => s.documentId === params.id);
      else if (command.startsWith('SELECT FROM HGSection WHERE id'))
        result = sections.filter((s) => s.id === params.id);
      else if (command === 'SELECT FROM HGFinding') result = [finding];
      else if (command.startsWith('SELECT FROM HGFinding WHERE id'))
        result = finding.id === params.id ? [finding] : [];
      else if (command.startsWith('SELECT FROM HGDecision')) result = decisions.slice().reverse();
      else if (command === 'SELECT FROM HGClaimReconsideration') result = reconsiderations;
      else if (command.startsWith('SELECT FROM HGClaimReconsideration WHERE id'))
        result = reconsiderations.filter((request) => request.id === params.id);
      else if (command.startsWith('SELECT FROM HGPageIndex'))
        result = [
          {
            id: 'page-index',
            documentId: 'new',
            sectionId: 'new-section',
            location: 'page:2',
            title: 'Revenue $20',
            summary: 'Acme revenue is $20.',
            keywords: [],
            hierarchy: [],
            text: sections[1].text,
          },
        ].filter((entry) => entry.documentId === params.id);
      else if (command.includes("out('HGContains')"))
        result = sections.filter((s) => s.documentId === params.id);
      else if (command.includes("out('HGAsserts')"))
        result = facts.filter((f) => f.documentId === params.id);
      else if (command.includes("out('HGAbout')")) result = [{ id: 'acme', name: 'Acme' }];
      else if (command.includes("out('HGContradicts')"))
        result = params.id === 'old-fact' ? [facts[1]] : [facts[0]];
      else throw new Error(`Unexpected query: ${command}`);
      return { result };
    },
    async command({ command, params = {} }: { command: string; params?: Record<string, unknown> }) {
      if (command.startsWith('UPDATE HGFinding SET status = :status, proposedBy')) {
        finding.status = 'proposed';
        finding.proposedBy = String(params.actor);
        finding.notes = String(params.note);
        finding.claimRecommendation = params.recommendation as FindingRecord['claimRecommendation'];
      } else if (command.startsWith('UPDATE HGFinding SET status = :status, decidedBy')) {
        finding.status = params.status === 'resolved' ? 'resolved' : 'open';
        finding.decidedBy = String(params.actor);
      } else if (command.startsWith('UPDATE HGFact SET reviewStatus')) {
        const fact = facts.find((item) => item.id === params.id);
        assert.ok(fact);
        fact.reviewStatus = params.status === 'declined' ? 'declined' : 'accepted';
        if (command.includes('pendingReconsiderationId = null'))
          fact.pendingReconsiderationId = null;
      } else if (command.startsWith('UPDATE HGFact SET pendingReconsiderationId')) {
        const fact = facts.find((item) => item.id === params.id);
        assert.ok(fact);
        fact.pendingReconsiderationId = String(params.requestId);
      } else if (command.startsWith('UPDATE HGClaimReconsideration SET')) {
        const request = reconsiderations.find((item) => item.id === params.id);
        assert.ok(request);
        request.status = params.status === 'approved' ? 'approved' : 'rejected';
        request.decidedBy = String(params.actor);
        request.decisionReason = String(params.reason);
        request.decidedAt = String(params.decidedAt);
      } else if (command.startsWith('INSERT INTO HGClaimReconsideration CONTENT ')) {
        reconsiderations.push(
          JSON.parse(command.slice('INSERT INTO HGClaimReconsideration CONTENT '.length)),
        );
      } else if (command.startsWith('INSERT INTO HGDecision CONTENT ')) {
        decisions.push(JSON.parse(command.slice('INSERT INTO HGDecision CONTENT '.length)));
      } else if (command.startsWith('INSERT INTO HGAudit CONTENT ')) {
        audits.push(JSON.parse(command.slice('INSERT INTO HGAudit CONTENT '.length)));
      } else throw new Error(`Unexpected command: ${command}`);
      return {};
    },
    async transaction<T>(callback: (runner: typeof db) => Promise<T>): Promise<T> {
      return callback(db);
    },
  };
  const repo = new KnowledgeRepository({
    url: 'http://127.0.0.1:2480',
    database: 'test',
    username: 'test',
    password: 'test',
  });
  Reflect.set(repo, 'db', db);
  return { repo, finding, facts, sections, documents, decisions, audits, reconsiderations };
}

test('claim recommendation requires an independent approver and a returned proposal changes no claim', async () => {
  const { repo, finding, facts, decisions } = fixture();
  await repo.proposal('finding', 'reviewer', 'Evidence differs', 'decline');
  assert.equal(finding.claimRecommendation, 'decline');
  assert.equal(facts[1].reviewStatus, undefined);
  await assert.rejects(
    repo.decideFinding('finding', 'reviewer', true, 'Reviewed evidence'),
    /Two-person/,
  );
  await repo.decideFinding('finding', 'approver', false, 'Needs more context');
  assert.equal(finding.status, 'open');
  assert.equal(facts[1].reviewStatus, undefined);
  assert.equal(decisions[0].claimDecision, null);
  await repo.proposal('finding', 'reviewer', 'Reviewed again', 'accept');
  const pending = await repo.findingResolution('finding');
  assert.equal(pending?.approval.status, 'pending');
  assert.equal(pending?.review.recommendation, 'accept');
  await repo.decideFinding('finding', 'approver', true, 'Confirmed evidence');
  assert.equal(facts[1].reviewStatus, 'accepted');
  assert.equal(decisions[1].claimDecision, 'accepted');
  assert.equal((await repo.findingResolution('finding'))?.approval.claimDecision, 'accepted');
});

test('confirmed decline excludes the claim from fact search and graphs without deleting source', async () => {
  const { repo, finding, facts, sections, decisions, audits } = fixture();
  await repo.proposal('finding', 'reviewer', 'Source is incorrect', 'decline');
  await repo.decideFinding('finding', 'approver', true, 'Confirmed discrepancy');
  assert.equal(finding.status, 'resolved');
  assert.equal(facts[1].reviewStatus, 'declined');
  assert.equal(decisions[0].claimId, 'new-fact');
  assert.equal(decisions[0].claimDecision, 'declined');
  assert.ok(audits.some((item) => item.action === 'finding.decided'));
  assert.deepEqual(await repo.facts('new'), []);
  assert.equal((await repo.facts('new', { includeDeclined: true }))[0].id, 'new-fact');
  assert.equal((await repo.sections('new'))[0].text, sections[1].text);
  assert.equal((await repo.pageIndex('new')).length, 1);
  assert.equal((await repo.findingResolution('finding'))?.claimB.reviewStatus, 'declined');
  Reflect.set(repo, 'reindexPageIndex', async () => 1);
  assert.equal(await repo.extract('new'), 1);
  assert.equal(facts.length, 2);
  assert.equal(await repo.countCandidates('old'), 0);
  assert.equal(await repo.verify('old'), 0);
  const graph = await repo.graphDocument('new');
  assert.ok(!graph.nodes.some((node) => ['new-fact', 'page-index', 'acme'].includes(node.id)));
  assert.ok(graph.nodes.some((node) => node.id === 'new-section'));
  assert.ok(!(await repo.graphDocument('old')).nodes.some((node) => node.id === 'new-fact'));
  const plan = await repo.queryPlanEvidence(demoUsers.reader, { value: '$20', limit: 10 });
  assert.equal(plan.hits.length, 0);
  const evidence = await repo.evidence(demoUsers.reader, '20');
  assert.equal(evidence.hits.length, 0);
  const otherEvidence = await repo.evidence(demoUsers.reader, 'Other source text');
  assert.ok(otherEvidence.hits.some((hit) => hit.snippet.includes('[declined claim omitted]')));
  assert.ok(otherEvidence.hits.every((hit) => !hit.snippet.includes('Acme revenue is $20.')));
});

test('a missing incoming claim cannot be decided', async () => {
  const { repo, finding, facts, decisions } = fixture();
  await repo.proposal('finding', 'reviewer', 'Source is incorrect', 'decline');
  facts.pop();
  await assert.rejects(
    repo.decideFinding('finding', 'approver', true, 'Confirmed discrepancy'),
    /Incoming claim unavailable/,
  );
  assert.equal(finding.status, 'proposed');
  assert.equal(decisions.length, 0);
});

test('fact-targeted evidence search returns only the selected, non-declined fact', async () => {
  const { repo } = fixture();
  const plan = { factId: 'new-fact', documentIds: ['new'], limit: 1 };
  assert.equal(
    (await repo.queryPlanEvidence(demoUsers.reader, plan)).hits[0].location,
    'fact:new-fact',
  );
  await repo.proposal('finding', 'reviewer', 'Source is incorrect', 'decline');
  await repo.decideFinding('finding', 'approver', true, 'Confirmed discrepancy');
  assert.deepEqual((await repo.queryPlanEvidence(demoUsers.reader, plan)).hits, []);
});

test('evidence search reports source sections omitted when a declined quote cannot be redacted', async () => {
  const { repo, facts } = fixture();
  facts[1].evidence = 'Unmatched source quote';
  await repo.proposal('finding', 'reviewer', 'Source is incorrect', 'decline');
  await repo.decideFinding('finding', 'approver', true, 'Confirmed discrepancy');
  const result = await repo.evidence(demoUsers.reader, 'Other source text');
  assert.ok(result.hits.every((hit) => hit.documentId !== 'new'));
  assert.match(result.warnings[0], /Omitted 1 source section/);
});

test('legacy note-only proposals resolve without changing individual claim status', async () => {
  const { repo, facts, decisions } = fixture();
  await repo.proposal('finding', 'reviewer', 'Legacy recommendation');
  await repo.decideFinding('finding', 'approver', true, 'Reviewed evidence');
  assert.equal(facts[1].reviewStatus, undefined);
  assert.equal(decisions[0].claimDecision, null);
});

test('declined claims require independent reconsideration and retain their decision history', async () => {
  const { repo, finding, facts, decisions, audits, reconsiderations } = fixture();
  await repo.proposal('finding', 'reviewer', 'Source is incorrect', 'decline');
  await repo.decideFinding('finding', 'approver', true, 'Confirmed discrepancy');
  const first = await repo.requestClaimReconsideration(
    'new-fact',
    'finding',
    'reviewer',
    'New evidence',
  );
  assert.equal(finding.status, 'resolved');
  assert.equal(facts[1].reviewStatus, 'declined');
  await assert.rejects(
    repo.requestClaimReconsideration('new-fact', 'finding', 'reviewer', 'Another request'),
    /not available/,
  );
  await assert.rejects(
    repo.decideClaimReconsideration(first, 'reviewer', true, 'Self approval'),
    /Two-person/,
  );
  await repo.decideClaimReconsideration(first, 'approver', false, 'Evidence insufficient');
  assert.equal(facts[1].reviewStatus, 'declined');
  assert.equal(facts[1].pendingReconsiderationId, null);
  const second = await repo.requestClaimReconsideration(
    'new-fact',
    'finding',
    'reviewer',
    'Verified new evidence',
  );
  await repo.decideClaimReconsideration(second, 'approver', true, 'Restoration justified');
  assert.equal(facts[1].reviewStatus, 'accepted');
  assert.equal((await repo.facts('new'))[0].id, 'new-fact');
  assert.equal(decisions[0].claimDecision, 'declined');
  assert.deepEqual(
    reconsiderations.map((request) => request.status),
    ['rejected', 'approved'],
  );
  assert.equal(
    audits.filter((entry) => entry.action === 'claim.reconsideration_decided').length,
    2,
  );
  await assert.rejects(
    repo.decideClaimReconsideration(second, 'approver', true, 'Repeat decision'),
    /unavailable/,
  );
});

test('another finding cannot change a claim while reconsideration is pending', async () => {
  const { repo, finding } = fixture();
  await repo.proposal('finding', 'reviewer', 'Source is incorrect', 'decline');
  await repo.decideFinding('finding', 'approver', true, 'Confirmed discrepancy');
  await repo.requestClaimReconsideration('new-fact', 'finding', 'reviewer', 'New evidence');
  finding.status = 'open';
  await repo.proposal('finding', 'reviewer', 'Another recommendation', 'accept');
  await assert.rejects(
    repo.decideFinding('finding', 'approver', true, 'New decision'),
    /pending reconsideration/,
  );
});

test('finding APIs enforce roles and persist explicit recommendations', async (t) => {
  process.env.FACTSTORE_AUTOSTART = 'no';
  process.env.FACTSTORE_DEMO = 'yes';
  const { build } = await import('../src/server.js');
  const { repo, facts } = fixture();
  const app = await build(repo, { close: async () => {} } as WorkflowService);
  t.after(() => app.close());
  const login = async (role: string) => {
    const response = await app.inject({ method: 'POST', url: `/api/demo/login?role=${role}` });
    return {
      cookie: `${response.cookies[0].name}=${response.cookies[0].value}`,
      'x-csrf-token': response.json().csrf,
    };
  };
  const reviewer = await login('reviewer');
  const approver = await login('approver');
  const invalid = await app.inject({
    method: 'POST',
    url: '/api/findings/finding/propose',
    headers: reviewer,
    payload: { note: 'Source differs', claimRecommendation: 'maybe' },
  });
  assert.equal(invalid.statusCode, 400);
  const proposed = await app.inject({
    method: 'POST',
    url: '/api/findings/finding/propose',
    headers: reviewer,
    payload: { note: 'Source differs', claimRecommendation: 'decline' },
  });
  assert.equal(proposed.statusCode, 200);
  const forbidden = await app.inject({
    method: 'POST',
    url: '/api/findings/finding/decide',
    headers: reviewer,
    payload: { approve: true, reason: 'Reviewed evidence' },
  });
  assert.equal(forbidden.statusCode, 403);
  const approved = await app.inject({
    method: 'POST',
    url: '/api/findings/finding/decide',
    headers: approver,
    payload: { approve: true, reason: 'Reviewed evidence' },
  });
  assert.equal(approved.statusCode, 200);
  assert.equal(facts[1].reviewStatus, 'declined');
});

test('reconsideration APIs enforce scope, roles and independent approval', async (t) => {
  process.env.FACTSTORE_AUTOSTART = 'no';
  process.env.FACTSTORE_DEMO = 'yes';
  const { build } = await import('../src/server.js');
  const { repo, facts, documents } = fixture();
  await repo.proposal('finding', 'casey', 'Source is incorrect', 'decline');
  await repo.decideFinding('finding', 'drew', true, 'Confirmed discrepancy');
  const app = await build(repo, { close: async () => {} } as WorkflowService);
  t.after(() => app.close());
  const login = async (role: string) => {
    const response = await app.inject({ method: 'POST', url: `/api/demo/login?role=${role}` });
    return {
      cookie: `${response.cookies[0].name}=${response.cookies[0].value}`,
      'x-csrf-token': response.json().csrf,
    };
  };
  const reviewer = await login('reviewer');
  const approver = await login('approver');
  const admin = await login('admin');
  const reader = await login('reader');
  const list = await app.inject({ method: 'GET', url: '/api/declined-claims', headers: reviewer });
  assert.equal(list.statusCode, 200);
  assert.equal(list.json()[0].decline.findingId, 'finding');
  assert.equal(list.json()[0].evidence, 'Acme revenue is $20.');
  const payload = { findingId: 'finding', reason: 'New evidence found' };
  const forbidden = await app.inject({
    method: 'POST',
    url: '/api/claims/new-fact/reconsider',
    headers: reader,
    payload,
  });
  assert.equal(forbidden.statusCode, 403);
  const requested = await app.inject({
    method: 'POST',
    url: '/api/claims/new-fact/reconsider',
    headers: admin,
    payload,
  });
  assert.equal(requested.statusCode, 200);
  const id = requested.json().id as string;
  const vote = { approve: true, reason: 'Evidence confirmed' };
  const self = await app.inject({
    method: 'POST',
    url: `/api/claim-reconsiderations/${id}/decide`,
    headers: admin,
    payload: vote,
  });
  assert.equal(self.statusCode, 409);
  documents[0].classification = 'restricted';
  documents[0].department = 'finance';
  const scopedList = await app.inject({
    method: 'GET',
    url: '/api/declined-claims',
    headers: reviewer,
  });
  assert.equal(scopedList.json()[0].decline, null);
  assert.deepEqual(scopedList.json()[0].reconsiderations, []);
  const scopedVote = await app.inject({
    method: 'POST',
    url: `/api/claim-reconsiderations/${id}/decide`,
    headers: approver,
    payload: vote,
  });
  assert.equal(scopedVote.statusCode, 404);
  documents[0].classification = 'internal';
  const approved = await app.inject({
    method: 'POST',
    url: `/api/claim-reconsiderations/${id}/decide`,
    headers: approver,
    payload: vote,
  });
  assert.equal(approved.statusCode, 200);
  assert.equal(facts[1].reviewStatus, 'accepted');
  const after = await app.inject({ method: 'GET', url: '/api/declined-claims', headers: reviewer });
  assert.equal(after.json()[0].reviewStatus, 'accepted');
  assert.equal(after.json()[0].reconsiderations[0].status, 'approved');
});
