import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DeterministicEntityResolutionProvider,
  HybridEntityResolutionProvider,
  HuggingFaceEntityResolutionProvider,
  OpenAiCompatibleEntityResolutionProvider,
} from '../src/entity-resolution.js';

test('deterministic entity resolution preserves legacy entity IDs', async () => {
  const provider = new DeterministicEntityResolutionProvider();
  const resolved = await provider.resolve(
    [
      {
        mention: 'Harrowgate Fluid Systems Ltd',
        evidence: 'Harrowgate Fluid Systems Ltd',
        domain: 'finance',
      },
    ],
    [
      {
        id: 'harrowgate_fluid_systems_ltd',
        name: 'Harrowgate Fluid Systems Ltd',
        canonicalName: 'Harrowgate Fluid Systems Ltd',
        entityType: 'organisation',
        aliases: ['Harrowgate'],
        confidence: 1,
        resolutionMethod: 'deterministic',
      },
    ],
  );
  assert.equal(resolved[0].id, 'harrowgate_fluid_systems_ltd');
  assert.equal(resolved[0].entityType, 'organisation');
});

test('LLM entity resolution can match an existing canonical entity', async () => {
  const provider = new OpenAiCompatibleEntityResolutionProvider({
    url: 'https://llm.example.test/v1',
    model: 'test-model',
    fetch: (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  resolutions: [
                    {
                      candidateIndex: 0,
                      matchedEntityId: 'harrowgate',
                      canonicalName: 'Harrowgate Fluid Systems Ltd',
                      entityType: 'organisation',
                      aliases: ['Harrowgate'],
                      confidence: 0.95,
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
  const resolved = await provider.resolve(
    [{ mention: 'Harrowgate', evidence: 'Harrowgate', domain: 'finance' }],
    [
      {
        id: 'harrowgate',
        name: 'Harrowgate Fluid Systems Ltd',
        canonicalName: 'Harrowgate Fluid Systems Ltd',
        entityType: 'organisation',
        aliases: ['Harrowgate'],
        confidence: 1,
        resolutionMethod: 'deterministic',
      },
    ],
  );
  assert.equal(resolved[0].id, 'harrowgate');
  assert.equal(resolved[0].method, 'llm');
});

test('hybrid entity resolution falls back to deterministic output', async () => {
  const provider = new HybridEntityResolutionProvider(
    {
      resolve: async () => [
        {
          id: 'harrowgate',
          canonicalName: 'Harrowgate',
          entityType: 'organisation',
          aliases: ['Harrowgate'],
          confidence: 0.8,
          method: 'deterministic',
        },
      ],
    },
    {
      resolve: async () => {
        throw new Error('model unavailable');
      },
    },
  );
  const resolved = await provider.resolve(
    [{ mention: 'Harrowgate', evidence: 'Harrowgate', domain: 'general' }],
    [],
  );
  assert.equal(resolved[0].id, 'harrowgate');
});

test('hybrid resolution records reported LLM usage even when it falls back', async () => {
  const provider = new HybridEntityResolutionProvider(
    new DeterministicEntityResolutionProvider(),
    new OpenAiCompatibleEntityResolutionProvider({
      url: 'http://127.0.0.1:11434/v1',
      model: 'test',
      fetch: async () =>
        Response.json({
          choices: [{ message: { content: 'invalid JSON' } }],
          usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 },
        }),
    }),
  );
  const usage: object[] = [];
  const result = await provider.resolve(
    [{ mention: 'Acme', evidence: 'Acme', domain: 'finance' }],
    [],
    (value) => usage.push(value),
  );
  assert.equal(result[0].method, 'deterministic');
  assert.deepEqual(usage, [{ promptTokens: 7, completionTokens: 2, totalTokens: 9 }]);
});

test('Hugging Face embeddings match a canonical entity alias', async () => {
  const provider = new HuggingFaceEntityResolutionProvider({
    model: 'test-model',
    threshold: 0.82,
    embedder: async () => [
      [1, 0],
      [0.99, 0.01],
      [0.95, 0.05],
    ],
  });
  const resolved = await provider.resolve(
    [{ mention: 'Harrowgate', evidence: 'Harrowgate', domain: 'finance' }],
    [
      {
        id: 'harrowgate',
        name: 'Harrowgate Fluid Systems Ltd',
        canonicalName: 'Harrowgate Fluid Systems Ltd',
        entityType: 'organisation',
        aliases: ['Harrowgate'],
        confidence: 1,
        resolutionMethod: 'deterministic',
      },
    ],
  );
  assert.equal(resolved[0].id, 'harrowgate');
  assert.equal(resolved[0].method, 'embedding');
});
