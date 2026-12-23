import assert from 'node:assert/strict';
import { test } from 'node:test';
import { feedbackSummary, registrySnapshot } from '../src/registry.js';

test('registry exposes versioned skills, prompts and agents', () => {
  const snapshot = registrySnapshot();
  assert.ok(snapshot.skills.some((skill) => skill.name === 'legal'));
  assert.ok(snapshot.prompts.some((prompt) => prompt.id === 'entity-resolution-v1'));
  assert.ok(snapshot.agents.some((agent) => agent.id === 'fact-extraction'));
});

test('feedback summary aggregates rating and acceptance by prompt', () => {
  const summary = feedbackSummary([
    {
      id: '1',
      actor: 'reviewer',
      targetType: 'fact',
      targetId: 'fact-1',
      rating: 5,
      accepted: true,
      comment: 'Correct',
      skill: 'finance',
      promptVersion: 'extraction-finance-v1',
      createdAt: 'now',
    },
    {
      id: '2',
      actor: 'reviewer',
      targetType: 'fact',
      targetId: 'fact-2',
      rating: 3,
      accepted: false,
      comment: 'Incorrect',
      skill: 'finance',
      promptVersion: 'extraction-finance-v1',
      createdAt: 'now',
    },
  ]);
  assert.equal(summary.averageRating, 4);
  assert.equal(summary.accepted, 0.5);
  assert.equal(summary.byPrompt['extraction-finance-v1'].accepted, 0.5);
});
