import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildKnowledgeOverview,
  filterKnowledgeOverview,
  boundKnowledgeOverview,
  buildPageIndex,
  classifyConflict,
  defaultConflictRules,
  mergeGraphs,
  searchPageIndex,
  traverseGraph,
  uniqueEntityResolutions,
} from '../src/knowledge.js';
import { can, demoUsers } from '../src/security.js';
import { extractClaims, route } from '../src/parsers.js';
import {
  HybridExtractionProvider,
  HybridPageIndexProvider,
  OpenAiCompatibleLlmProvider,
  OpenAiCompatiblePageIndexProvider,
} from '../src/extraction.js';
import { AgentEvaluationFramework } from '../src/evaluation.js';
import { DeterministicDocumentOrganizerProvider } from '../src/document-organizer.js';
import type { FactRecord, DocumentRecord, GraphProjection } from '../src/types.js';
test('domain classification and extraction are explicit and traceable', () => {
  assert.equal(route('Security_Policy_A.docx'), 'security');
  const parsed = extractClaims('RTO: 24 hours\nRPO: 2 hours');
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].attribute, 'rto');
  assert.equal(parsed[0].value, '24 hours');
});

test('entity persistence deduplicates repeated resolutions', () => {
  const resolution = {
    id: 'organisation',
    canonicalName: 'Organisation',
    entityType: 'organisation',
    aliases: ['organisation'],
    confidence: 1,
    method: 'deterministic' as const,
  };
  assert.deepEqual(uniqueEntityResolutions([resolution, resolution]), [resolution]);
});
test('conservative discrepancy classification', () => {
  const base: FactRecord = {
    id: 'a',
    documentId: 'first',
    sectionId: 'one',
    entity: 'organisation',
    attribute: 'rto',
    value: '24 hours',
    modality: 'unknown',
    evidence: 'RTO: 24 hours',
  };
  assert.equal(
    classifyConflict(base, { ...base, id: 'b', documentId: 'second', value: '4 hours' })?.kind,
    'UNCERTAIN',
  );
  assert.equal(
    classifyConflict(base, { ...base, id: 'b', documentId: 'first', value: '4 hours' }),
    null,
  );
  assert.equal(
    classifyConflict(
      { ...base, modality: 'actual' },
      { ...base, id: 'b', documentId: 'second', modality: 'actual', value: '4 hours' },
    )?.kind,
    'CONTRADICTION',
  );
});

test('scope differences are classified before same-modality contradictions', () => {
  const base: FactRecord = {
    id: 'a',
    documentId: 'first',
    sectionId: 'one',
    entity: 'organisation',
    attribute: 'rto',
    value: '24 hours',
    modality: 'actual',
    evidence: 'RTO: 24 hours',
    scope: 'ERP',
  };
  const assessment = classifyConflict(
    base,
    {
      ...base,
      id: 'b',
      documentId: 'second',
      value: '4 hours',
      scope: 'CRM',
    },
    defaultConflictRules,
  );
  assert.equal(assessment?.kind, 'APPARENT_DIFFERENCE');
});

test('configurable conflict rule precedence can change classification', () => {
  const base: FactRecord = {
    id: 'a',
    documentId: 'first',
    sectionId: 'one',
    entity: 'organisation',
    attribute: 'rto',
    value: '24 hours',
    modality: 'actual',
    evidence: 'RTO: 24 hours',
  };
  const assessment = classifyConflict(
    base,
    {
      ...base,
      id: 'b',
      documentId: 'second',
      value: '4 hours',
    },
    [{ id: 'uncertain-first', priority: 10, kind: 'UNCERTAIN', condition: 'same_modality' }],
  );
  assert.equal(assessment?.kind, 'UNCERTAIN');
});
test('restricted documents require matching department', () => {
  const doc: DocumentRecord = {
    id: '123',
    name: 'finance.docx',
    sha256: 'hash',
    domain: 'finance',
    department: 'finance',
    classification: 'restricted',
    tenant: 'harrowgate',
    status: 'accepted',
    uploader: 'test',
    created: 'now',
  };
  assert.equal(can(demoUsers.reader, 'read', doc), false);
  assert.equal(can(demoUsers.finance, 'read', doc), true);
  assert.equal(can(demoUsers.reviewer, 'approve', doc), false);
});

test('hybrid extraction adds grounded LLM facts and preserves deterministic facts', async () => {
  const provider = new HybridExtractionProvider(
    {
      extract: async () => ({
        claims: [
          {
            entity: 'organisation',
            attribute: 'rto',
            value: '24 hours',
            modality: 'unknown',
            evidence: 'RTO: 24 hours',
            effectiveDate: null,
            extractionMethod: 'deterministic',
            confidence: 1,
          },
        ],
        warnings: [],
      }),
    },
    new OpenAiCompatibleLlmProvider({
      url: 'https://llm.example.test/v1',
      model: 'test-model',
      fetch: (async (_input, init) =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    facts: [
                      {
                        entity: 'organisation',
                        attribute: 'rpo',
                        value: '2 hours',
                        modality: 'unknown',
                        evidence: 'RPO: 2 hours',
                        effectiveDate: null,
                        confidence: 0.9,
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    }),
  );
  const result = await provider.extract('RTO: 24 hours\nRPO: 2 hours');
  assert.equal(result.claims.length, 2);
  assert.equal(result.claims.find((c) => c.attribute === 'rpo')?.extractionMethod, 'hybrid');
});

test('LLM facts without exact source evidence are rejected', async () => {
  const provider = new OpenAiCompatibleLlmProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  facts: [
                    {
                      entity: 'organisation',
                      attribute: 'rto',
                      value: '4 hours',
                      modality: 'unknown',
                      evidence: 'RTO: 4 hours',
                      effectiveDate: null,
                      confidence: 0.9,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });

  const result = await provider.extract('RTO: 24 hours');
  assert.equal(result.claims.length, 0);
  assert.match(result.warnings[0], /nonmatching source evidence/);
});

test('LLM extraction accepts numeric confidence strings', async () => {
  const provider = new OpenAiCompatibleLlmProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  facts: [
                    {
                      entity: 'organisation',
                      attribute: 'rto',
                      value: '24 hours',
                      modality: 'unknown',
                      evidence: 'RTO: 24 hours',
                      effectiveDate: null,
                      confidence: '0.95',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  const result = await provider.extract('RTO: 24 hours');
  assert.equal(result.claims.length, 1);
  assert.equal(result.claims[0].confidence, 0.95);
  assert.deepEqual(result.warnings, []);
});

test('LLM extraction normalizes empty modality and preserves valid facts', async () => {
  const provider = new OpenAiCompatibleLlmProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  facts: [
                    {
                      entity: 'organisation',
                      attribute: 'rto',
                      value: '24 hours',
                      modality: '',
                      evidence: 'RTO: 24 hours',
                      effectiveDate: null,
                      confidence: 0.9,
                    },
                    {
                      entity: 'organisation',
                      attribute: 'rpo',
                      value: null,
                      modality: null,
                      evidence: 'RPO: 2 hours',
                      effectiveDate: null,
                      confidence: 0.8,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  const result = await provider.extract('RTO: 24 hours\nRPO: 2 hours');
  assert.equal(result.claims.length, 1);
  assert.equal(result.claims[0].modality, 'unknown');
  assert.match(result.warnings[0], /invalid structure/);
});

test('PageIndex derives keywords when the LLM returns an empty array', async () => {
  const provider = new OpenAiCompatiblePageIndexProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Recovery objectives',
                  summary: 'Defines recovery targets.',
                  keywords: [],
                  hierarchy: ['Security policy'],
                  confidence: 0.9,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });

  const result = await provider.summarize('RTO: 24 hours', 'page:2');
  assert.deepEqual(result.summary.keywords, ['rto', '24', 'hours']);
});

test('PageIndex truncates oversized hierarchy labels', async () => {
  const provider = new OpenAiCompatiblePageIndexProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Recovery objectives',
                  summary: 'Defines recovery targets.',
                  keywords: ['RTO'],
                  hierarchy: [`${'A'.repeat(250)} section`],
                  confidence: 0.9,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });

  test('PageIndex replaces empty hierarchy labels', async () => {
    const provider = new OpenAiCompatiblePageIndexProvider({
      url: 'https://llm.example.test/v1',
      model: 'test-model',
      fetch: (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'Recovery objectives',
                    summary: 'Defines recovery targets.',
                    keywords: ['RTO'],
                    hierarchy: [''],
                    confidence: 0.9,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )) as typeof fetch,
    });
    const result = await provider.summarize('RTO: 24 hours', 'page:2');
    assert.equal(result.summary.hierarchy[0], 'Document section');
  });
  const result = await provider.summarize('RTO: 24 hours', 'page:2');
  assert.equal(result.summary.hierarchy[0].length, 200);
  assert.match(result.summary.hierarchy[0], /\.\.\.$/);
});

test('PageIndex caps oversized hierarchy arrays', async () => {
  const provider = new OpenAiCompatiblePageIndexProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Recovery objectives',
                  summary: 'Defines recovery targets.',
                  keywords: ['RTO'],
                  hierarchy: Array.from({ length: 15 }, (_, index) => `Level ${index + 1}`),
                  confidence: 0.9,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });

  test('PageIndex normalizes oversized metadata and extra model fields', async () => {
    const provider = new OpenAiCompatiblePageIndexProvider({
      url: 'https://llm.example.test/v1',
      model: 'test-model',
      fetch: (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'T'.repeat(250),
                    summary: 'S'.repeat(2100),
                    keywords: Array.from(
                      { length: 25 },
                      (_, index) => `${String(index)}${'K'.repeat(110)}`,
                    ),
                    hierarchy: Array.from({ length: 15 }, (_, index) => `Level ${index + 1}`),
                    confidence: '0.9',
                    extraModelField: 'ignored',
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )) as typeof fetch,
    });
    const result = await provider.summarize('RTO: 24 hours', 'page:2');
    assert.equal(result.summary.title.length, 200);
    assert.equal(result.summary.summary.length, 2000);
    assert.equal(result.summary.keywords.length, 20);
    assert.equal(result.summary.keywords[0].length, 100);
    assert.equal(result.summary.hierarchy.length, 10);
    assert.equal(result.summary.confidence, 0.9);
  });

  test('LLM extraction tolerates extra fact fields', async () => {
    const provider = new OpenAiCompatibleLlmProvider({
      url: 'https://llm.example.test/v1',
      model: 'test-model',
      fetch: (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    facts: [
                      {
                        entity: 'organisation',
                        attribute: 'rto',
                        value: '24 hours',
                        modality: 'unknown',
                        evidence: 'RTO: 24 hours',
                        effectiveDate: null,
                        confidence: 0.9,
                        extraModelField: 'ignored',
                      },
                    ],
                    extraTopLevelField: 'ignored',
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        )) as typeof fetch,
    });

    test('LLM extraction caps oversized fact arrays', async () => {
      const fact = {
        entity: 'organisation',
        attribute: 'rto',
        value: '24 hours',
        modality: 'unknown',
        evidence: 'RTO: 24 hours',
        effectiveDate: null,
        confidence: 0.9,
      };
      const provider = new OpenAiCompatibleLlmProvider({
        url: 'https://llm.example.test/v1',
        model: 'test-model',
        fetch: (async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      facts: Array.from({ length: 125 }, () => fact),
                    }),
                  },
                },
              ],
            }),
            { status: 200 },
          )) as typeof fetch,
      });
      const result = await provider.extract('RTO: 24 hours');
      assert.equal(result.claims.length, 100);
      assert.deepEqual(result.warnings, []);
    });
    const result = await provider.extract('RTO: 24 hours');
    assert.equal(result.claims.length, 1);
    assert.deepEqual(result.warnings, []);
  });
  const result = await provider.summarize('RTO: 24 hours', 'page:2');
  assert.equal(result.summary.hierarchy.length, 10);
  assert.equal(result.summary.hierarchy.at(-1), 'Level 10');
});

test('LLM facts with evidence that does not contain the extracted value are rejected', async () => {
  const provider = new OpenAiCompatibleLlmProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  facts: [
                    {
                      entity: 'organisation',
                      attribute: 'rto',
                      value: '4 hours',
                      modality: 'unknown',
                      evidence: 'ERP',
                      effectiveDate: null,
                      confidence: 0.9,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  const result = await provider.extract('Harrowgate ERP RTO: 4 hours');
  assert.equal(result.claims.length, 0);
  assert.match(result.warnings[0], /value absent from evidence/);
});

test('hybrid extraction preserves deterministic facts when LLM fails', async () => {
  const provider = new HybridExtractionProvider(
    {
      extract: async () => ({
        claims: [
          {
            entity: 'organisation',
            attribute: 'rto',
            value: '24 hours',
            modality: 'unknown',
            evidence: 'RTO: 24 hours',
            effectiveDate: null,
            extractionMethod: 'deterministic',
            confidence: 1,
          },
        ],
        warnings: [],
      }),
    },
    {
      extract: async () => {
        throw new Error('model unavailable');
      },
    },
  );
  const result = await provider.extract('RTO: 24 hours');
  assert.equal(result.claims.length, 1);
  assert.match(result.warnings[0], /model unavailable/);
});

test('PageIndex builds and searches source-section entries', () => {
  const entries = buildPageIndex(
    [{ id: 'section-1', documentId: 'doc-1', location: 'page:2', text: 'RTO is 24 hours' }],
    [
      {
        id: 'fact-1',
        documentId: 'doc-1',
        sectionId: 'section-1',
        entity: 'organisation',
        attribute: 'rto',
        value: '24 hours',
        modality: 'unknown',
        evidence: 'RTO is 24 hours',
      },
    ],
    'doc-1',
  );
  assert.equal(entries.length, 1);
  assert.equal(entries[0].factCount, 1);
  assert.equal(searchPageIndex(entries, 'RTO', 'policy.docx')[0].score, 1);
});

test('graph traversal expands through multiple hops', () => {
  const graph = mergeGraphs([
    {
      nodes: [
        { id: 'doc', type: 'Document' },
        { id: 'section', type: 'Section' },
        { id: 'fact', type: 'Assertion' },
        { id: 'entity', type: 'Entity' },
      ],
      edges: [
        { fromId: 'doc', toId: 'section', type: 'CONTAINS' },
        { fromId: 'section', toId: 'fact', type: 'ASSERTS' },
        { fromId: 'fact', toId: 'entity', type: 'ABOUT' },
      ],
    },
  ]);
  assert.equal(traverseGraph(graph, { startId: 'doc', depth: 2 }).nodes.length, 3);
  assert.equal(traverseGraph(graph, { query: 'entity', depth: 1 }).nodes.length, 2);
});

test('PageIndex provider creates LLM TOC metadata', async () => {
  const provider = new OpenAiCompatiblePageIndexProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Recovery objectives',
                  summary: 'Defines recovery targets.',
                  keywords: ['RTO', 'recovery'],
                  hierarchy: ['Security policy', 'Recovery objectives'],
                  confidence: 0.9,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  const result = await provider.summarize('RTO: 24 hours', 'page:2');
  assert.equal(result.method, 'llm');
  assert.equal(result.summary.title, 'Recovery objectives');
  assert.deepEqual(result.summary.keywords, ['RTO', 'recovery']);
});

test('PageIndex hybrid provider preserves deterministic metadata when LLM fails', async () => {
  const provider = new HybridPageIndexProvider(
    {
      summarize: async (text, location) => ({
        summary: {
          title: location,
          summary: text.slice(0, 500),
          keywords: ['rto'],
          hierarchy: [location],
          confidence: 1,
        },
        warnings: [],
        method: 'deterministic',
      }),
    },
    {
      summarize: async () => {
        throw new Error('model unavailable');
      },
    },
  );
  const result = await provider.summarize('RTO: 24 hours', 'page:2');
  assert.equal(result.method, 'deterministic');
  assert.equal(result.fallback, 'llm_unavailable');
  assert.match(result.warnings[0], /model unavailable/);
});

test('agent evaluation framework produces threshold metrics', async () => {
  const framework = new AgentEvaluationFramework(
    {
      providerType: 'deterministic',
      extract: async () => ({
        claims: [
          {
            entity: 'organisation',
            attribute: 'rto',
            value: '24 hours',
            modality: 'unknown',
            evidence: 'RTO: 24 hours',
            effectiveDate: null,
          },
        ],
        warnings: [],
      }),
    },
    {
      providerType: 'deterministic',
      summarize: async (text, location) => ({
        summary: {
          title: location,
          summary: text,
          keywords: ['rto', '24', 'hours'],
          hierarchy: [location],
          confidence: 1,
        },
        warnings: [],
        method: 'deterministic',
      }),
    },
  );
  const report = await framework.evaluate([
    {
      id: 'evaluation-fixture',
      sourceText: 'RTO: 24 hours',
      location: 'page:1',
      expectedFacts: [
        {
          entity: 'organisation',
          attribute: 'rto',
          value: '24 hours',
          modality: 'unknown',
          evidence: 'RTO: 24 hours',
        },
      ],
      expectedPageIndex: { title: 'Page 1', keywords: ['rto', '24', 'hours'] },
      query: 'RTO',
      expectedPageHit: true,
    },
  ]);
  assert.equal(report.aggregate.extractionF1, 1);
  assert.equal(report.aggregate.evidenceMatchRate, 1);
  assert.equal(report.aggregate.retrievalRecall, 1);
  assert.equal(report.aggregate.graphTraversalRecall, 1);
  assert.equal(report.aggregate.llmFailureRate, 0);
  assert.equal(report.aggregate.contradictionAccuracy, null);
});

test('document organizer infers department, classification and domain', async () => {
  const provider = new DeterministicDocumentOrganizerProvider();
  const result = await provider.organize(
    'Security_Policy.docx',
    'This restricted security policy defines RTO and RPO controls.',
  );
  assert.equal(result.department, 'security');
  assert.equal(result.classification, 'restricted');
  assert.equal(result.domain, 'security');
});

test('agent evaluation computes contradiction true-positive and false-positive rates', async () => {
  const provider = {
    providerType: 'deterministic' as const,
    extract: async () => ({
      claims: [
        {
          entity: 'organisation',
          attribute: 'rto',
          value: '4 hours',
          modality: 'actual',
          evidence: 'RTO: 4 hours',
          effectiveDate: null,
        },
      ],
      warnings: [],
    }),
  };
  const page = {
    providerType: 'deterministic' as const,
    summarize: async (text: string, location: string) => ({
      summary: {
        title: location,
        summary: text,
        keywords: ['rto'],
        hierarchy: [location],
        confidence: 1,
      },
      warnings: [],
      method: 'deterministic' as const,
    }),
  };
  const framework = new AgentEvaluationFramework(provider, page);
  const base: FactRecord = {
    id: 'peer',
    documentId: 'peer',
    sectionId: 'peer-section',
    entity: 'organisation',
    attribute: 'rto',
    value: '24 hours',
    modality: 'actual',
    evidence: 'RTO: 24 hours',
  };
  const report = await framework.evaluate([
    {
      id: 'tp',
      sourceText: 'RTO: 4 hours',
      location: 'page:1',
      expectedFacts: [
        {
          entity: 'organisation',
          attribute: 'rto',
          value: '4 hours',
          modality: 'actual',
          evidence: 'RTO: 4 hours',
        },
      ],
      expectedPageIndex: { title: 'Page 1', keywords: ['rto'] },
      query: 'RTO',
      expectedPageHit: true,
      expectedConflict: 'CONTRADICTION',
      peerFact: base,
    },
    {
      id: 'fp',
      sourceText: 'RTO: 4 hours',
      location: 'page:1',
      expectedFacts: [
        {
          entity: 'organisation',
          attribute: 'rto',
          value: '4 hours',
          modality: 'actual',
          evidence: 'RTO: 4 hours',
        },
      ],
      expectedPageIndex: { title: 'Page 1', keywords: ['rto'] },
      query: 'RTO',
      expectedPageHit: true,
      expectedConflict: 'UNCERTAIN',
      peerFact: base,
    },
  ]);
  assert.equal(report.aggregate.contradictionTruePositive, 0.5);
  assert.equal(report.aggregate.contradictionFalsePositive, 0.5);
});

test('agent evaluation calculates cost from provider token usage', async () => {
  const previousInput = process.env.FACTSTORE_EVAL_INPUT_COST_PER_1K;
  const previousOutput = process.env.FACTSTORE_EVAL_OUTPUT_COST_PER_1K;
  process.env.FACTSTORE_EVAL_INPUT_COST_PER_1K = '0.01';
  process.env.FACTSTORE_EVAL_OUTPUT_COST_PER_1K = '0.02';
  try {
    const framework = new AgentEvaluationFramework(
      {
        providerType: 'llm',
        extract: async () => ({
          claims: [
            {
              entity: 'organisation',
              attribute: 'rto',
              value: '24 hours',
              modality: 'unknown',
              evidence: 'RTO: 24 hours',
              effectiveDate: null,
            },
          ],
          warnings: [],
          usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
        }),
      },
      {
        providerType: 'llm',
        summarize: async (text, location) => ({
          summary: {
            title: location,
            summary: text,
            keywords: ['rto'],
            hierarchy: [location],
            confidence: 1,
          },
          warnings: [],
          method: 'llm',
          usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
        }),
      },
    );
    const report = await framework.evaluate([
      {
        id: 'cost',
        sourceText: 'RTO: 24 hours',
        location: 'page:1',
        expectedFacts: [
          {
            entity: 'organisation',
            attribute: 'rto',
            value: '24 hours',
            modality: 'unknown',
            evidence: 'RTO: 24 hours',
          },
        ],
        expectedPageIndex: { title: 'Page 1', keywords: ['rto'] },
        query: 'RTO',
        expectedPageHit: true,
      },
    ]);
    assert.equal(report.aggregate.averageCostUsd, 0.004);
    assert.equal(report.aggregate.totalPromptTokens, 200);
    assert.equal(report.aggregate.totalCompletionTokens, 100);
  } finally {
    if (previousInput === undefined) delete process.env.FACTSTORE_EVAL_INPUT_COST_PER_1K;
    else process.env.FACTSTORE_EVAL_INPUT_COST_PER_1K = previousInput;
    if (previousOutput === undefined) delete process.env.FACTSTORE_EVAL_OUTPUT_COST_PER_1K;
    else process.env.FACTSTORE_EVAL_OUTPUT_COST_PER_1K = previousOutput;
  }
});

test('knowledge overview creates domain, concept, claim and fact nodes', () => {
  const graph = buildKnowledgeOverview(
    [
      {
        id: 'document',
        name: 'Policy.docx',
        sha256: 'hash',
        domain: 'security',
        department: 'operations',
        classification: 'internal',
        tenant: 'harrowgate',
        status: 'accepted',
        uploader: 'test',
        created: 'now',
      },
    ],
    [{ id: 'section', documentId: 'document', location: 'page:1', text: 'RTO: 4 hours' }],
    [
      {
        id: 'fact',
        documentId: 'document',
        sectionId: 'section',
        entity: 'ERP',
        entityId: 'erp',
        entityType: 'system',
        attribute: 'rto',
        value: '4 hours',
        modality: 'unknown',
        evidence: 'RTO: 4 hours',
      },
    ],
    [
      {
        id: 'erp',
        name: 'ERP',
        canonicalName: 'ERP',
        entityType: 'system',
        aliases: ['ERP'],
        confidence: 1,
        resolutionMethod: 'deterministic',
      },
    ],
  );
  assert.ok(graph.nodes.some((node) => node.type === 'Domain'));
  assert.ok(graph.nodes.some((node) => node.type === 'Concept'));
  assert.ok(graph.nodes.some((node) => node.type === 'Claim'));
  assert.ok(graph.nodes.some((node) => node.type === 'Fact'));
  assert.ok(graph.edges.some((edge) => edge.type === 'NORMALIZES'));
});

test('knowledge overview bounds dense graphs by limit and domain', () => {
  const graph = buildKnowledgeOverview(
    [
      {
        id: 'doc-a',
        name: 'A.docx',
        sha256: 'a',
        domain: 'security',
        department: 'operations',
        classification: 'internal',
        tenant: 'harrowgate',
        status: 'accepted',
        uploader: 'test',
        created: 'now',
      },
      {
        id: 'doc-b',
        name: 'B.docx',
        sha256: 'b',
        domain: 'finance',
        department: 'finance',
        classification: 'internal',
        tenant: 'harrowgate',
        status: 'accepted',
        uploader: 'test',
        created: 'now',
      },
    ],
    [
      { id: 'section-a', documentId: 'doc-a', location: 'page:1', text: 'RTO: 4 hours' },
      { id: 'section-b', documentId: 'doc-b', location: 'page:1', text: 'Revenue: £1m' },
    ],
    [
      {
        id: 'fact-a',
        documentId: 'doc-a',
        sectionId: 'section-a',
        entity: 'ERP',
        entityId: 'erp',
        attribute: 'rto',
        value: '4 hours',
        modality: 'unknown',
        evidence: 'RTO: 4 hours',
      },
      {
        id: 'fact-b',
        documentId: 'doc-b',
        sectionId: 'section-b',
        entity: 'Harrowgate',
        entityId: 'harrowgate',
        attribute: 'revenue',
        value: '£1m',
        modality: 'actual',
        evidence: 'Revenue: £1m',
      },
    ],
    [],
  );
  const security = boundKnowledgeOverview(graph, { domain: 'security', limit: 20 });
  assert.ok(security.nodes.every((node) => node.id !== 'doc-b'));
  assert.ok(security.nodes.some((node) => node.id === 'domain:security'));
  assert.equal(boundKnowledgeOverview(graph, { limit: 2 }).nodes.length, 2);
});

test('overview filters retain facts related to the selected domain and entity type', () => {
  const graph: GraphProjection = {
    nodes: [
      { id: 'domain:finance', type: 'Domain' },
      { id: 'document', type: 'Document' },
      { id: 'section', type: 'Section' },
      { id: 'claim-a', type: 'Claim' },
      { id: 'fact-a', type: 'Fact' },
      { id: 'company', type: 'Concept', entityType: 'company' },
      { id: 'claim-b', type: 'Claim' },
      { id: 'fact-b', type: 'Fact' },
      { id: 'risk', type: 'Concept', entityType: 'risk' },
      { id: 'domain:hr', type: 'Domain' },
      { id: 'other', type: 'Document' },
    ],
    edges: [
      { fromId: 'domain:finance', toId: 'document', type: 'DOMAIN_OF' },
      { fromId: 'document', toId: 'section', type: 'CONTAINS' },
      { fromId: 'section', toId: 'claim-a', type: 'HAS_CLAIM' },
      { fromId: 'claim-a', toId: 'fact-a', type: 'NORMALIZES' },
      { fromId: 'fact-a', toId: 'company', type: 'ABOUT' },
      { fromId: 'section', toId: 'claim-b', type: 'HAS_CLAIM' },
      { fromId: 'claim-b', toId: 'fact-b', type: 'NORMALIZES' },
      { fromId: 'fact-b', toId: 'risk', type: 'ABOUT' },
      { fromId: 'domain:hr', toId: 'other', type: 'DOMAIN_OF' },
    ],
  };
  const filtered = filterKnowledgeOverview(graph, { domain: 'finance', entityType: 'company' });
  assert.ok(filtered.nodes.some((node) => node.id === 'fact-a'));
  assert.ok(filtered.nodes.some((node) => node.id === 'section'));
  assert.ok(!filtered.nodes.some((node) => ['fact-b', 'risk', 'other'].includes(node.id)));
});
