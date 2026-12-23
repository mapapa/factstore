import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AgentEvaluationFramework, evaluationCaseSchema } from './evaluation.js';
import type { EvaluationCase } from './evaluation.js';

const input = process.argv[2];
if (!input) {
  console.error('Usage: npm run evaluate -- <golden-cases.json>');
  process.exit(2);
}
const raw = JSON.parse(await readFile(resolve(input), 'utf8'));
const cases = Array.isArray(raw) ? raw : raw.cases;
const parsed = evaluationCaseSchema.array().safeParse(cases);
if (!parsed.success) {
  console.error(parsed.error.message);
  process.exit(2);
}
const framework = new AgentEvaluationFramework();
const report = await framework.evaluate(parsed.data as EvaluationCase[]);
await writeFile('factstore-evaluation-report.json', JSON.stringify(report, null, 2));
const fields = [
  'caseId',
  'extractionPrecision',
  'extractionRecall',
  'extractionF1',
  'evidenceMatchRate',
  'pageIndexKeywordRecall',
  'pageIndexSummaryRelevance',
  'pageIndexHierarchyCorrectness',
  'retrievalRecall',
  'retrievalRecallAtK',
  'retrievalMrr',
  'evidenceRelevance',
  'graphTraversalRecall',
  'contradictionCorrect',
  'contradictionTruePositive',
  'contradictionFalsePositive',
  'llmCallCount',
  'llmFailureCount',
  'latencyMs',
  'costUsd',
  'promptTokens',
  'completionTokens',
];
const quote = (value: unknown) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
const csv = [
  fields.join(','),
  ...report.cases.map((row) =>
    fields.map((field) => quote(row[field as keyof typeof row])).join(','),
  ),
].join('\r\n');
await writeFile('factstore-evaluation-report.csv', csv, 'utf8');
console.log(JSON.stringify(report.aggregate, null, 2));
const thresholds = {
  extractionF1: Number(process.env.FACTSTORE_EVAL_MIN_EXTRACTION_F1 ?? 0.8),
  evidenceMatchRate: Number(process.env.FACTSTORE_EVAL_MIN_EVIDENCE_MATCH ?? 1),
  retrievalRecall: Number(process.env.FACTSTORE_EVAL_MIN_RETRIEVAL_RECALL ?? 1),
  graphTraversalRecall: Number(process.env.FACTSTORE_EVAL_MIN_GRAPH_RECALL ?? 1),
  pageIndexKeywordRecall: Number(process.env.FACTSTORE_EVAL_MIN_PAGE_INDEX_RECALL ?? 0.5),
  pageIndexSummaryRelevance: Number(process.env.FACTSTORE_EVAL_MIN_PAGE_INDEX_SUMMARY ?? 0.5),
  pageIndexHierarchyCorrectness: Number(process.env.FACTSTORE_EVAL_MIN_PAGE_INDEX_HIERARCHY ?? 1),
  retrievalRecallAtK: Number(process.env.FACTSTORE_EVAL_MIN_RECALL_AT_K ?? 1),
  retrievalMrr: Number(process.env.FACTSTORE_EVAL_MIN_MRR ?? 1),
  evidenceRelevance: Number(process.env.FACTSTORE_EVAL_MIN_EVIDENCE_RELEVANCE ?? 1),
  llmFailureRate: Number(process.env.FACTSTORE_EVAL_MAX_LLM_FAILURE_RATE ?? 0.1),
};
const failures = [
  ['extractionF1', report.aggregate.extractionF1, thresholds.extractionF1, '>='],
  ['evidenceMatchRate', report.aggregate.evidenceMatchRate, thresholds.evidenceMatchRate, '>='],
  ['retrievalRecall', report.aggregate.retrievalRecall, thresholds.retrievalRecall, '>='],
  [
    'graphTraversalRecall',
    report.aggregate.graphTraversalRecall,
    thresholds.graphTraversalRecall,
    '>=',
  ],
  [
    'pageIndexKeywordRecall',
    report.aggregate.pageIndexKeywordRecall,
    thresholds.pageIndexKeywordRecall,
    '>=',
  ],
  [
    'pageIndexSummaryRelevance',
    report.aggregate.pageIndexSummaryRelevance,
    thresholds.pageIndexSummaryRelevance,
    '>=',
  ],
  [
    'pageIndexHierarchyCorrectness',
    report.aggregate.pageIndexHierarchyCorrectness,
    thresholds.pageIndexHierarchyCorrectness,
    '>=',
  ],
  ['retrievalRecallAtK', report.aggregate.retrievalRecallAtK, thresholds.retrievalRecallAtK, '>='],
  ['retrievalMrr', report.aggregate.retrievalMrr, thresholds.retrievalMrr, '>='],
  ['evidenceRelevance', report.aggregate.evidenceRelevance, thresholds.evidenceRelevance, '>='],
  ['llmFailureRate', report.aggregate.llmFailureRate, thresholds.llmFailureRate, '<='],
].filter(([name, value, threshold, operator]) =>
  operator === '>='
    ? (value as number) < (threshold as number)
    : (value as number) > (threshold as number),
);
if (failures.length) {
  console.error('Evaluation thresholds failed:', failures);
  process.exitCode = 1;
}
