import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KnowledgeRepository } from '../src/knowledge.js';
import type { WorkflowService } from '../src/workflow.js';

test('suggestion endpoints enforce document scope and select from the correct search data', async (t) => {
  process.env.FACTSTORE_AUTOSTART = 'no';
  process.env.FACTSTORE_DEMO = 'yes';
  process.env.FACTSTORE_LLM_URL = 'http://127.0.0.1:11434/v1';
  process.env.FACTSTORE_LLM_MODEL = 'test';
  const { build } = await import('../src/server.js');
  const documents = [
    {
      id: 'public',
      name: 'Board',
      tenant: 'harrowgate',
      classification: 'internal',
      department: 'operations',
    },
    {
      id: 'private',
      name: 'Private',
      tenant: 'harrowgate',
      classification: 'restricted',
      department: 'finance',
    },
  ];
  const factReads: string[] = [];
  let pageIndexUnavailable = false;
  const repo = {
    documents: async () => documents,
    document: async (id: string) => documents.find((doc) => doc.id === id),
    pageIndex: async () => {
      if (pageIndexUnavailable) throw new Error('Database unavailable');
      return [
        {
          id: 'index-1',
          documentId: 'public',
          sectionId: 's1',
          location: 'page:1',
          title: 'Board Meeting',
          summary: 'Acme revenue',
          keywords: ['risk'],
          hierarchy: [],
          text: 'Acme revenue was $42m.',
        },
      ];
    },
    sections: async () => [
      { id: 's1', documentId: 'public', location: 'page:1', text: 'Acme revenue was $42m.' },
    ],
    graphDocument: async () => ({
      nodes: [
        { id: 'p', type: 'PageIndex', label: 'Board Meeting' },
        { id: 'fact', type: 'Assertion', label: 'revenue' },
      ],
      edges: [],
    }),
    knowledgeOverview: async () => ({
      nodes: [
        { id: 'domain:finance', type: 'Domain', label: 'finance' },
        ...Array.from({ length: 800 }, (_, index) => ({
          id: `section:${index}`,
          type: 'Section',
          label: `paragraph:${index}`,
        })),
        { id: 'claim:late', type: 'Claim', label: 'Acme revenue' },
        { id: 'fact:late', type: 'Fact', label: 'annual_revenue: $42m' },
        { id: 'concept:acme', type: 'Concept', label: 'Acme', entityType: 'company' },
      ],
      edges: [
        { fromId: 'domain:finance', toId: 'section:0', type: 'CONTAINS' },
        { fromId: 'section:0', toId: 'claim:late', type: 'HAS_CLAIM' },
        { fromId: 'claim:late', toId: 'fact:late', type: 'NORMALIZES' },
        { fromId: 'fact:late', toId: 'concept:acme', type: 'ABOUT' },
      ],
    }),
    facts: async (id: string) => {
      factReads.push(id);
      return [
        {
          id: 'fact',
          documentId: id,
          sectionId: 's1',
          entity: 'Acme',
          attribute: 'revenue',
          value: '$42m',
        },
      ];
    },
    queryPlanEvidence: async (_user: unknown, plan: { factId?: string }) => ({
      answer: 'Matched source-grounded facts.',
      hits: plan.factId === 'fact' ? [{ location: 'fact:fact' }] : [],
      total: plan.factId === 'fact' ? 1 : 0,
    }),
  };
  const workflows = { close: async () => {} };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ choices: [{ message: { content: '{"indices":[0]}' } }] });
  const app = await build(
    repo as unknown as KnowledgeRepository,
    workflows as unknown as WorkflowService,
  );
  t.after(async () => {
    await app.close();
    globalThis.fetch = originalFetch;
  });
  const login = await app.inject({ method: 'POST', url: '/api/demo/login?role=reader' });
  assert.equal(login.statusCode, 200);
  const cookie = login.cookies[0];
  const headers = { cookie: `${cookie.name}=${cookie.value}`, 'x-csrf-token': login.json().csrf };
  const request = (payload: object) =>
    app.inject({ method: 'POST', url: '/api/search-suggestions', headers, payload });

  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/search-suggestions', payload: {} })).statusCode,
    401,
  );
  assert.equal((await request({ kind: 'page-index', documentId: 'private' })).statusCode, 404);
  assert.equal((await request({ kind: 'page-index' })).statusCode, 400);
  assert.deepEqual(
    (await request({ kind: 'page-index', documentId: 'public' })).json().suggestions,
    ['Board Meeting'],
  );
  assert.deepEqual(
    (await request({ kind: 'overview', documentId: 'public', domain: 'other' })).json().suggestions,
    [],
  );
  assert.deepEqual(
    (await request({ kind: 'overview', documentId: 'public', domain: 'finance' })).json()
      .suggestions,
    ['finance'],
  );
  const business = await request({ kind: 'overview', documentId: 'public', purpose: 'business' });
  assert.deepEqual(business.json().choices, [
    { label: 'Acme · annual revenue: $42m', query: 'annual_revenue: $42m', nodeId: 'fact:late' },
  ]);
  const filtered = await request({
    kind: 'overview',
    documentId: 'public',
    purpose: 'business',
    domain: 'finance',
    entityType: 'company',
  });
  assert.equal(filtered.json().choices[0].nodeId, 'fact:late');
  for (const search of ['start=fact%3Alate', 'query=annual_revenue%3A%20%2442m']) {
    const graph = await app.inject({
      method: 'GET',
      url: `/api/knowledge-overview?documentId=public&depth=0&limit=1&${search}`,
      headers,
    });
    assert.equal(graph.statusCode, 200);
    assert.equal(graph.json().nodes[0].id, 'fact:late');
  }
  const mapBusiness = await request({
    kind: 'page-index',
    documentId: 'public',
    purpose: 'business',
  });
  assert.equal(mapBusiness.json().choices[0].query, 'Acme revenue');
  const sourceBusiness = await request({ kind: 'source-sections', documentId: 'public' });
  assert.equal(sourceBusiness.json().choices[0].query, 'revenue');
  assert.equal((await request({ kind: 'source-sections', documentId: 'private' })).statusCode, 404);
  factReads.length = 0;
  assert.deepEqual((await request({ kind: 'evidence' })).json().suggestions, [
    'What is revenue for Acme?',
  ]);
  assert.deepEqual(factReads, ['public']);
  factReads.length = 0;
  const evidenceBusiness = await request({ kind: 'evidence', purpose: 'business' });
  assert.deepEqual(evidenceBusiness.json().suggestions, [
    'What does the document report about revenue for Acme?',
  ]);
  assert.deepEqual(factReads, ['public']);
  const selectedEvidence = await app.inject({
    method: 'POST',
    url: '/api/query-plan/suggestion',
    headers,
    payload: { documentId: 'public', factId: 'fact' },
  });
  assert.equal(selectedEvidence.statusCode, 200);
  assert.equal(selectedEvidence.json().hits[0].location, 'fact:fact');
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/query-plan/suggestion',
        headers,
        payload: { documentId: 'private', factId: 'fact' },
      })
    ).statusCode,
    404,
  );
  assert.equal(
    (
      await app.inject({
        method: 'POST',
        url: '/api/query-plan/suggestion',
        headers,
        payload: { documentId: 'public', factId: 'missing' },
      })
    ).statusCode,
    404,
  );
  const unfocused = await app.inject({
    method: 'POST',
    url: '/api/query-plan',
    headers,
    payload: { prompt: 'Which holdings have agreements?' },
  });
  assert.equal(unfocused.statusCode, 422);
  pageIndexUnavailable = true;
  const unavailable = await request({ kind: 'page-index', documentId: 'public' });
  assert.equal(unavailable.statusCode, 503);
  assert.match(unavailable.json().error, /authorized data/);
  const graph = await app.inject({
    method: 'POST',
    url: '/api/graph/public/suggestions',
    headers,
  });
  assert.deepEqual(graph.json().suggestions, ['Board Meeting']);
  const graphBusiness = await app.inject({
    method: 'POST',
    url: '/api/graph/public/suggestions?purpose=business',
    headers,
  });
  assert.equal(graphBusiness.json().choices[0].nodeId, 'fact');
});
