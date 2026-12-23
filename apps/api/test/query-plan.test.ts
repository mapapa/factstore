import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DeterministicQuestionQueryPlanProvider,
  OpenAiCompatibleQuestionQueryPlanProvider,
  HybridQuestionQueryPlanProvider,
} from '../src/query-plan.js';

test('deterministic question plan extracts ERP RTO date', async () => {
  const provider = new DeterministicQuestionQueryPlanProvider();
  const result = await provider.create('What was the ERP RTO in 2026?');
  assert.equal(result.plan.entity, 'erp');
  assert.equal(result.plan.attribute, 'rto');
  assert.equal(result.plan.effectiveDate, '2026');
});

test('LLM question plan validates typed output', async () => {
  const provider = new OpenAiCompatibleQuestionQueryPlanProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  entity: 'ERP',
                  attribute: 'rto',
                  effectiveDate: '2026',
                  limit: 20,
                }),
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  });

  test('hybrid question plan falls back when LLM entity/attribute semantics differ', async () => {
    const provider = new HybridQuestionQueryPlanProvider(
      {
        create: async () => ({
          plan: { entity: 'erp', attribute: 'rto', effectiveDate: '2026', limit: 20 },
          warnings: [],
        }),
      },
      {
        create: async () => ({
          plan: {
            entity: 'ERP RTO',
            attribute: 'ERP RTO',
            value: '2026',
            effectiveDate: '2026-01-01',
            limit: 20,
          },
          warnings: [],
        }),
      },
    );
    const result = await provider.create('What was the ERP RTO in 2026?', 'security');
    assert.equal(result.plan.entity, 'erp');
    assert.equal(result.plan.attribute, 'rto');
    assert.match(result.warnings[0], /did not match/);
  });
  const result = await provider.create('What was the ERP RTO in 2026?', 'security');
  assert.equal(result.plan.entity, 'ERP');
  assert.equal(result.plan.attribute, 'rto');
  assert.equal(result.plan.limit, 20);
});
