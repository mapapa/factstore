import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectDomainSkill, validateDomainClaims } from '../src/domain-skills.js';
import { route } from '../src/parsers.js';

test('domain skill selection uses explicit domain and aliases', () => {
  assert.equal(selectDomainSkill('legal').name, 'legal');
  assert.equal(selectDomainSkill('security-policy').name, 'security');
  assert.equal(selectDomainSkill('unknown').name, 'general');
});

test('filename routing chooses broad governance and financial report skills', () => {
  assert.equal(route('03_Board_Minutes_Jul-Nov_2025.docx'), 'governance');
  assert.equal(route('04_Board_Minutes_Jan-Mar_2026.docx'), 'governance');
  assert.equal(route('01_Annual_Report_FY2026.pdf'), 'finance');
  assert.equal(route('02_Investor_Briefing_FY2026.pdf'), 'finance');
  assert.equal(route('05_Employee_Handbook_v4.2.docx'), 'hr');
  assert.equal(selectDomainSkill('governance').name, 'governance');
});

test('filename routing treats spaces, underscores and hyphens equivalently', () => {
  for (const separator of [' ', '_', '-']) {
    assert.equal(route(`BOARD${separator}MINUTES.pdf`), 'governance');
    assert.equal(route(`ANNUAL${separator}REPORT.pdf`), 'finance');
    assert.equal(route(`INVESTOR${separator}BRIEFING.pdf`), 'finance');
    assert.equal(route(`Security Board${separator}Minutes.pdf`), 'security');
    assert.equal(route(`Board${separator}Minutes Budget.pdf`), 'governance');
  }
});

test('domain skill validates structured claims', () => {
  const claims = validateDomainClaims('finance', [
    {
      entity: 'Harrowgate Fluid Systems Ltd',
      attribute: 'revenue',
      value: '61.4m',
      modality: 'actual',
      evidence: 'Revenue was £61.4m',
      effectiveDate: '2026-03-31',
      confidence: 0.9,
    },
  ]);
  assert.equal(claims[0].attribute, 'revenue');
});

test('domain skill rejects malformed claims', () => {
  assert.throws(() =>
    validateDomainClaims('legal', [
      {
        entity: 'Contract',
        attribute: 'term',
        value: '',
        modality: 'actual',
        evidence: 'Term: 5 years',
      },
    ]),
  );
});
