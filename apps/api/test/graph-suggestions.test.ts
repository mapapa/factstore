import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  evidenceSuggestionCandidates,
  businessFactCandidates,
  businessPageIndexTerms,
  businessSuggestionCandidates,
  graphSuggestionCandidates,
  pageIndexSuggestionCandidates,
  suggestSearches,
  sourceSectionBusinessCandidates,
} from '../src/graph-suggestions.js';

test('business topics use real facts and source-section suggestions match source text', () => {
  const facts = [
    { id: 'one', sectionId: 's1', entity: 'Acme', attribute: 'annual_revenue', value: '$42m' },
    { id: 'two', sectionId: 's2', entity: 'Unknown', attribute: 'value', value: '12' },
    { id: 'three', sectionId: 's3', entity: 'Firm', attribute: 'debt', value: '$9m' },
    { id: 'four', sectionId: 's4', entity: 'A Person', attribute: 'Chair', value: 'Present' },
    { id: 'five', sectionId: 's5', entity: 'Managers', attribute: 'must', value: 'complete' },
    { id: 'six', sectionId: 's6', entity: 'Supplier', attribute: 'supply', value: 'solely' },
  ];
  assert.deepEqual(
    businessFactCandidates(facts).map((item) => item.label),
    ['Acme · annual revenue: $42m', 'Firm · debt: $9m'],
  );
  const candidates = sourceSectionBusinessCandidates(facts, [
    { id: 's1', text: 'Acme reported annual revenue of $42m.' },
    { id: 's3', text: 'No matching text here.' },
  ]);
  assert.deepEqual(
    candidates.map((item) => item.query),
    ['annual revenue'],
  );
  assert.ok(
    candidates.every((candidate) =>
      'Acme reported annual revenue of $42m.'.toLowerCase().includes(candidate.query.toLowerCase()),
    ),
  );
});

test('business index terms exclude source locations and generic filler', () => {
  assert.deepEqual(
    businessPageIndexTerms([
      { title: 'paragraph:1', keywords: ['the', 'general', 'revenue', 'board', 'covenants'] },
      { title: 'Liquidity risks', keywords: ['page 12'] },
    ]),
    ['revenue', 'covenants', 'Liquidity risks'],
  );
});

test('business suggestions use extracted fact context rather than locations or generic labels', () => {
  const graph = {
    nodes: [
      { id: 'd', type: 'Domain' as const, label: 'general' },
      { id: 's', type: 'Section' as const, label: 'paragraph:1' },
      { id: 'f', type: 'Fact' as const, label: 'annual_revenue: $42m' },
      { id: 'c', type: 'Concept' as const, label: 'Acme' },
      { id: 'g', type: 'Fact' as const, label: 'value: 20' },
    ],
    edges: [{ fromId: 'f', toId: 'c', type: 'ABOUT' as const }],
  };
  assert.deepEqual(businessSuggestionCandidates(graph), [
    { label: 'Acme · annual revenue: $42m', query: 'annual_revenue: $42m', nodeId: 'f' },
  ]);
  assert.deepEqual(businessSuggestionCandidates({ nodes: graph.nodes.slice(0, 2), edges: [] }), []);
});

test('business candidates sample across a long document rather than just its first facts', () => {
  const nodes = Array.from({ length: 200 }, (_, index) => ({
    id: `fact:${index}`,
    type: 'Fact' as const,
    label: `revenue: ${index}`,
  }));
  const candidates = businessSuggestionCandidates({ nodes, edges: [] });
  assert.equal(candidates.length, 80);
  assert.equal(candidates[0].nodeId, 'fact:0');
  assert.equal(candidates[79].nodeId, 'fact:199');
});

test('business ranking permits no suggestions when the model finds none useful', async () => {
  const result = await suggestSearches(['Acme · revenue: 10'], {
    url: 'http://127.0.0.1:11434/v1',
    model: 'test',
    purpose: 'business',
    fetch: async (_input, init) => {
      assert.match(String(init?.body), /fund portfolio manager/);
      return Response.json({ choices: [{ message: { content: '{"indices":[]}' } }] });
    },
  });
  assert.deepEqual(result, []);
});

test('graph suggestion candidates prioritize and deduplicate existing searchable labels', () => {
  const candidates = graphSuggestionCandidates([
    { id: 'doc', type: 'Document', label: 'Document ID' },
    { id: 's1', type: 'Section', label: 'paragraph:1' },
    { id: 'p1', type: 'PageIndex', label: 'Paragraph 1' },
    { id: 'p2', type: 'PageIndex', label: 'Board Meeting Update' },
    { id: 'p3', type: 'PageIndex', label: 'board meeting update' },
    { id: 'e1', type: 'Entity', label: 'ERP' },
  ]);
  assert.deepEqual(candidates, ['Board Meeting Update', 'ERP', 'paragraph:1', 'Paragraph 1']);
});

test('Ollama selects actual graph labels and cannot fabricate suggestions', async () => {
  let called = false;
  const result = await suggestSearches(['Budget', 'Board Meeting Update', 'Risk'], {
    url: 'http://127.0.0.1:11434/v1',
    model: 'test',
    fetch: async (_input, init) => {
      called = true;
      assert.equal(init?.redirect, 'error');
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ indices: [1, 0, 1] }) } }],
      });
    },
  });
  assert.equal(called, true);
  assert.deepEqual(result, ['Board Meeting Update', 'Budget']);
  await assert.rejects(
    suggestSearches(['Budget'], {
      url: 'http://localhost:11434/v1',
      model: 'test',
      fetch: async () => Response.json({ choices: [{ message: { content: '{"indices":[99]}' } }] }),
    }),
    /invalid graph suggestion indices/,
  );
});

test('graph suggestions never send labels to a remote endpoint', async () => {
  let called = false;
  await assert.rejects(
    suggestSearches(['Private label'], {
      url: 'https://remote.example/v1',
      model: 'test',
      fetch: async () => {
        called = true;
        return Response.json({});
      },
    }),
    /local Ollama endpoint/,
  );
  assert.equal(called, false);
});

test('Ollama failures are surfaced and empty graphs do not call the model', async () => {
  const config = {
    url: 'http://localhost:11434/v1',
    model: 'test',
    fetch: async () => new Response('unavailable', { status: 503 }),
  };
  assert.deepEqual(await suggestSearches([], config), []);
  await assert.rejects(suggestSearches(['Budget'], config), /HTTP 503/);
});

test('document map suggestions use searchable titles and keywords', () => {
  assert.deepEqual(
    pageIndexSuggestionCandidates([
      { title: 'Board Meeting', keywords: ['risk', 'budget'] },
      { title: 'board meeting', keywords: ['Risk', 'x'] },
    ]),
    ['Board Meeting', 'risk', 'budget'],
  );
});

test('evidence suggestions use actual fact attributes and entities', () => {
  assert.deepEqual(
    evidenceSuggestionCandidates([
      { attribute: 'password_length', entity: 'Employees' },
      { attribute: 'password_length', entity: 'employees' },
      { attribute: '', entity: 'Unknown' },
    ]),
    ['What is password length for Employees?'],
  );
  assert.deepEqual(evidenceSuggestionCandidates([]), []);
});
