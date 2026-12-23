import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DeterministicExtractionProvider,
  HybridExtractionProvider,
  OpenAiCompatibleLlmProvider,
  createExtractionProvider,
  extractDemoSections,
  type ExtractionProvider,
} from '../src/extraction.js';
import { extractWorkflowFacts } from '../src/workflow.js';
import type { ExtractedClaim } from '../src/parsers.js';

function claim(entity: string, evidence: string): ExtractedClaim {
  return {
    entity,
    attribute: 'revenue',
    value: '$42',
    modality: 'actual',
    evidence,
    effectiveDate: null,
    extractionMethod: 'llm',
    confidence: 0.9,
  };
}

test('demo extraction checks all sections with rules and samples at most 12 LLM windows', async () => {
  const sections = Array.from({ length: 30 }, (_, index) => {
    const entity = `Acme-${String(index).padStart(2, '0')}`;
    return {
      id: `section-${index}`,
      text: `${entity} revenue is $42. RTO: 4 hours ${'x'.repeat(2000)}`,
    };
  });
  const inputs: string[] = [];
  const provider: ExtractionProvider = {
    providerType: 'llm',
    async extract(text) {
      inputs.push(text);
      const evidence = text.match(/Acme-\d{2} revenue is \$42\./)?.[0];
      assert.ok(evidence);
      const result = claim(evidence.slice(0, 7), evidence);
      return {
        claims: [result, { ...result, confidence: 0.5 }],
        warnings: [],
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      };
    },
  };
  const result = await extractDemoSections(sections, provider, 'finance');
  assert.equal(inputs.length, 12);
  assert.ok(inputs.every((input) => input.length <= 2800));
  assert.ok(inputs[0].includes('Acme-00'));
  assert.ok(inputs.at(-1)?.includes('Acme-29'));
  assert.equal(result.claims.filter(({ claim }) => claim.attribute === 'rto').length, 30);
  const llmClaims = result.claims.filter(({ claim }) => claim.attribute === 'revenue');
  assert.equal(llmClaims.length, 12);
  for (const { sectionId, claim: extracted } of llmClaims) {
    assert.ok(
      sections.find((section) => section.id === sectionId)?.text.includes(extracted.evidence),
    );
  }
  assert.match(result.warnings[0].warnings[0], /12 of 30 text windows/);
  assert.equal(result.warnings.length, 1);
  assert.match(
    result.warnings[0].warnings[0],
    /12 sections fully covered, 0 partially covered, 18 not covered/,
  );
  assert.deepEqual(result.usage, { promptTokens: 120, completionTokens: 60, totalTokens: 180 });
  assert.equal(result.coverage.totalWindows, 30);
  assert.equal(result.coverage.attemptedWindows, 12);
  assert.equal(result.coverage.successfulWindows, 12);
  assert.equal(result.coverage.sections.filter((section) => section.status === 'full').length, 12);
  assert.equal(result.coverage.sections.filter((section) => section.status === 'none').length, 18);
});

test('demo extraction supports the higher 36-window limit without exceeding input bounds', async () => {
  const sections = Array.from({ length: 50 }, (_, index) => ({
    id: `section-${index}`,
    text: `Section ${index}: ${'x'.repeat(2000)}`,
  }));
  const inputs: string[] = [];
  const result = await extractDemoSections(
    sections,
    {
      providerType: 'llm',
      extract: async (text) => {
        inputs.push(text);
        return { claims: [], warnings: [] };
      },
    },
    'general',
    { maxWindows: 36 },
  );
  assert.equal(inputs.length, 36);
  assert.ok(inputs.every((input) => input.length <= 2800));
  assert.match(inputs[0], /Section 0:/);
  assert.match(inputs[35], /Section 49:/);
  assert.match(result.warnings[0].warnings[0], /36 of 50 text windows/);
});

test('demo extraction rejects ambiguous and ungrounded LLM facts', async () => {
  const sections = [
    { id: 'one', text: 'Acme revenue is $42.' },
    { id: 'two', text: 'Acme revenue is $42.' },
    { id: 'three', text: 'Revenue was $42.' },
  ];
  const provider: ExtractionProvider = {
    providerType: 'llm',
    async extract() {
      return {
        claims: [
          claim('Acme', 'Acme revenue is $42.'),
          claim('Imaginary company', 'Revenue was $42.'),
          claim('Acme', 'Acme revenue is $43.'),
        ],
        warnings: [],
      };
    },
  };
  const result = await extractDemoSections(sections, provider, 'finance');
  assert.equal(result.claims.length, 0);
  assert.match(result.warnings[0].warnings[0], /Rejected 3 LLM fact/);
});

test('demo extraction preserves separate source evidence for similar facts', async () => {
  const sections = [
    { id: 'one', text: 'Acme revenue is $42 in Europe.' },
    { id: 'two', text: 'Acme revenue is $42 in Asia.' },
  ];
  const provider: ExtractionProvider = {
    providerType: 'llm',
    extract: async () => ({
      claims: sections.map((section) => claim('Acme', section.text)),
      warnings: [],
    }),
  };
  const result = await extractDemoSections(sections, provider, 'finance');
  assert.deepEqual(
    result.claims.map(({ sectionId }) => sectionId),
    ['one', 'two'],
  );
});

test('demo extraction reports partial coverage of a long section', async () => {
  const result = await extractDemoSections(
    [{ id: 'long', text: 'x'.repeat(2800 * 15) }],
    { providerType: 'llm', extract: async () => ({ claims: [], warnings: [] }) },
    'general',
  );
  assert.match(result.warnings[0].warnings[0], /12 of 16 text windows/);
  assert.match(
    result.warnings[0].warnings[0],
    /0 sections fully covered, 1 partially covered, 0 not covered/,
  );
  assert.equal(result.coverage.sections[0].status, 'partial');
  assert.ok(
    result.coverage.sections[0].coveredCharacters < result.coverage.sections[0].totalCharacters,
  );
});

test('demo extraction validates labels and reports distinct grounding failures without source text', async () => {
  const sections = [
    { id: 'one', text: 'Acme revenue is $42.' },
    { id: 'two', text: 'Acme revenue is $42.' },
    { id: 'three', text: 'Beta revenue is $42.' },
    { id: 'four', text: 'Gamma revenue is $42.' },
  ];
  const good = claim('Beta', sections[2].text);
  const candidates = [
    { claim: good, sectionLabel: 'S99' },
    { claim: good, sectionLabel: 'S4' },
    { claim: claim('Acme', sections[0].text), sectionLabel: 'S1' },
    { claim: claim('Beta', 'beta revenue is $42.'), sectionLabel: 'S3' },
    { claim: claim('Invented', sections[2].text), sectionLabel: 'S3' },
    { claim: { ...good, value: '$99' }, sectionLabel: 'S3' },
    { claim: good, sectionLabel: 'S3' },
  ];
  const result = await extractDemoSections(
    sections,
    {
      providerType: 'llm',
      extract: async (text, _domain, context) => {
        assert.match(text, /^\[SECTION S1\]/);
        assert.deepEqual(context?.sectionLabels, ['S1', 'S2', 'S3', 'S4']);
        return {
          claims: candidates.map(({ claim }) => claim),
          sourceCandidates: candidates,
          warnings: [],
        };
      },
    },
    'finance',
  );
  assert.equal(result.claims.length, 1);
  assert.equal(result.claims[0].sectionId, 'three');
  assert.equal('sectionLabel' in result.claims[0].claim, false);
  const warning = result.warnings[0].warnings[0];
  for (const reason of [
    'missing or invalid section label',
    'section label does not match evidence',
    'ambiguous source',
    'nonmatching exact evidence',
    'entity absent from evidence',
    'value absent from evidence',
  ])
    assert.ok(warning.includes(`${reason}: 1`));
  assert.ok(!warning.includes('Beta'));
});

test('LLM reports invalid fields and evidence reasons without exposing source text', async () => {
  const valid = {
    sectionId: 'S1',
    entity: 'Acme',
    attribute: 'revenue',
    value: '$42',
    modality: 'actual',
    evidence: 'Acme revenue is $42.',
    effectiveDate: null,
    confidence: 0.9,
  };
  const provider = new OpenAiCompatibleLlmProvider({
    url: 'http://127.0.0.1:11434/v1',
    model: 'test',
    fetch: async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                facts: [
                  valid,
                  { ...valid, entity: 42, confidence: 2 },
                  { ...valid, evidence: 'Invented evidence' },
                  { ...valid, value: '$99' },
                ],
              }),
            },
          },
        ],
      }),
  });
  const result = await provider.extract(`[SECTION S1]\n${valid.evidence}`, 'finance', {
    sectionLabels: ['S1'],
  });
  assert.equal(result.claims.length, 1);
  assert.equal(result.sourceCandidates?.[0].sectionLabel, 'S1');
  assert.ok(
    result.warnings.some((warning) => /invalid structure.*entity: 1.*confidence: 1/.test(warning)),
  );
  assert.ok(result.warnings.some((warning) => warning.includes('nonmatching source evidence')));
  assert.ok(result.warnings.some((warning) => warning.includes('value absent from evidence')));
  assert.ok(
    result.warnings.every((warning) => !warning.includes('Acme') && !warning.includes('Invented')),
  );
  const demo = await extractDemoSections(
    [{ id: 'real-section-id', text: valid.evidence }],
    provider,
    'finance',
  );
  assert.equal(demo.claims.length, 1);
  assert.equal(demo.claims[0].sectionId, 'real-section-id');
  assert.equal('sectionLabel' in demo.claims[0].claim, false);
});

test('demo extraction removes ISO effective-date years absent from the source fragment', async () => {
  const text = 'Acme revenue is $42. Report date: 1 August 2025.';
  const sourceClaim = claim('Acme', 'Acme revenue is $42.');
  const candidates = [
    { claim: { ...sourceClaim, effectiveDate: '2023-04-01' }, sectionLabel: 'S1' },
    { claim: { ...sourceClaim, effectiveDate: '2025-08-01' }, sectionLabel: 'S1' },
  ];
  const result = await extractDemoSections(
    [{ id: 'one', text }],
    {
      providerType: 'llm',
      extract: async () => ({
        claims: candidates.map(({ claim }) => claim),
        sourceCandidates: candidates,
        warnings: [],
      }),
    },
    'finance',
  );
  assert.deepEqual(
    result.claims.map(({ claim }) => claim.effectiveDate),
    [null, '2025-08-01'],
  );
  assert.match(result.warnings[0].warnings[0], /Removed 1 LLM effective date/);
  assert.ok(!result.warnings[0].warnings[0].includes('Acme'));
});

test('failed or unconfigured LLM extraction reports incomplete coverage', async () => {
  const sections = [{ id: 'one', text: 'Acme RTO: 4 hours.' }];
  const hybrid = new HybridExtractionProvider(new DeterministicExtractionProvider(), {
    extract: async () => {
      throw new Error('offline');
    },
  });
  const failed = await extractDemoSections(sections, hybrid, 'security');
  assert.match(failed.warnings[0].warnings[0], /0 of 1 text windows/);
  assert.match(failed.warnings[0].warnings[0], /1 not covered/);
  assert.match(failed.warnings[1].warnings[0], /LLM extraction unavailable/);
  assert.equal(failed.claims.length, 1);
  assert.equal(failed.coverage.sections[0].status, 'none');
  assert.equal(failed.coverage.attemptedWindows, 1);
  assert.equal(failed.coverage.successfulWindows, 0);
  const unconfigured = await extractDemoSections(
    sections,
    new DeterministicExtractionProvider(),
    'security',
  );
  assert.match(unconfigured.warnings[0].warnings[0], /no LLM provider is active/);
  assert.equal(unconfigured.claims.length, 1);
  assert.equal(unconfigured.coverage.totalWindows, null);
  assert.equal(unconfigured.coverage.sections[0].status, 'none');
  assert.equal(unconfigured.coverage.ruleBased, true);
});

test('demo extraction stops after two consecutive LLM failures', async () => {
  let calls = 0;
  const sections = Array.from({ length: 15 }, (_, index) => ({
    id: `section-${index}`,
    text: 'x'.repeat(2000),
  }));
  const provider: ExtractionProvider = {
    providerType: 'llm',
    extract: async () => {
      calls++;
      throw new Error('offline');
    },
  };
  const result = await extractDemoSections(sections, provider, 'general');
  assert.equal(calls, 2);
  assert.equal(result.coverage.attemptedWindows, 2);
  assert.equal(result.coverage.successfulWindows, 0);
  assert.match(result.warnings[0].warnings[0], /0 of 15 text windows/);
  assert.ok(
    result.warnings.some(({ warnings }) =>
      warnings.some((warning) => /Stopped demo/.test(warning)),
    ),
  );
});

test('configured demo LLM prompt requests a bounded number of facts', async () => {
  let prompt = '';
  const provider = new OpenAiCompatibleLlmProvider({
    url: 'http://127.0.0.1:11434/v1',
    model: 'test',
    maxFacts: 10,
    fetch: async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      prompt = body.messages[0].content;
      return Response.json({ choices: [{ message: { content: '{"facts":[]}' } }] });
    },
  });
  await provider.extract('A source section.', 'general');
  assert.match(prompt, /at most 10 facts/);
  assert.match(prompt, /include both the entity and value/);
  assert.equal(
    createExtractionProvider(
      { FACTSTORE_LLM_URL: 'http://127.0.0.1:11434/v1', FACTSTORE_LLM_MODEL: 'test' },
      { maxFacts: 10, llmOnly: true },
    ).providerType,
    'llm',
  );
});

test('LLM token usage is unavailable when the provider omits a token field', async () => {
  let includeTotal = false;
  const provider = new OpenAiCompatibleLlmProvider({
    url: 'http://127.0.0.1:11434/v1',
    model: 'test',
    fetch: async () =>
      Response.json({
        choices: [{ message: { content: '{"facts":[]}' } }],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 3,
          ...(includeTotal ? { total_tokens: 13 } : {}),
        },
      }),
  });
  assert.equal((await provider.extract('Source text.', 'general')).usage, undefined);
  includeTotal = true;
  assert.deepEqual((await provider.extract('Source text.', 'general')).usage, {
    promptTokens: 10,
    completionTokens: 3,
    totalTokens: 13,
  });
});

test('workflow reuses the initial extraction result even when it contains zero facts', async () => {
  let calls = 0;
  const repo = {
    extract: async () => {
      calls++;
      return 3;
    },
  };
  assert.deepEqual(await extractWorkflowFacts(repo, { documentId: 'one', facts: 0 }), { facts: 0 });
  assert.equal(calls, 0);
  assert.deepEqual(await extractWorkflowFacts(repo, { documentId: 'one' }), { facts: 3 });
  assert.equal(calls, 1);
});
