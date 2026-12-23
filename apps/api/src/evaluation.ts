import * as z from 'zod';
import { createExtractionProvider, createPageIndexProvider } from './extraction.js';
import { buildPageIndex, classifyConflict, searchPageIndex, traverseGraph } from './knowledge.js';
import type { FactRecord, GraphProjection, PageIndexEntry } from './types.js';

export interface EvaluationCase {
  id: string;
  documentId?: string;
  sourceFile?: string;
  sectionId?: string;
  sourceText: string;
  location: string;
  expectedFacts: Array<{
    entity: string;
    attribute: string;
    value: string;
    modality: string;
    evidence: string;
  }>;
  query: string;
  expectedPageHit: boolean;
  expectedConflict?: 'CONTRADICTION' | 'UNCERTAIN' | 'APPARENT_DIFFERENCE' | 'LEGITIMATE_UPDATE';
  peerFact?: FactRecord;
  expectedPageIndex: { title: string; keywords: string[]; hierarchy?: string[]; summary?: string };
  expectedRelevantDocumentIds?: string[];
  expectedEvidenceIds?: string[];
  expectedWorkflow?: {
    resumeSuccess: boolean;
    selfApprovalRejected: boolean;
    checkpointDurable: boolean;
  };
  groundTruth?: string;
}

export interface EvaluationMetrics {
  caseId: string;
  extractionPrecision: number;
  extractionRecall: number;
  extractionF1: number;
  evidenceMatchRate: number;
  pageIndexKeywordRecall: number;
  pageIndexSummaryRelevance: number;
  pageIndexHierarchyCorrectness: number;
  retrievalRecall: number;
  retrievalRecallAtK: number;
  retrievalMrr: number;
  evidenceRelevance: number;
  graphTraversalRecall: number;
  contradictionCorrect: boolean | null;
  contradictionTruePositive: number | null;
  contradictionFalsePositive: number | null;
  llmCallCount: number;
  llmFailureCount: number;
  latencyMs: number;
  costUsd: number;
  promptTokens: number;
  completionTokens: number;
}

const exactFact = (
  actual:
    | FactRecord
    | { entity: string; attribute: string; value: string; modality: string; evidence: string },
  expected: EvaluationCase['expectedFacts'][number],
) =>
  actual.entity.toLowerCase() === expected.entity.toLowerCase() &&
  actual.attribute.toLowerCase() === expected.attribute.toLowerCase() &&
  actual.value.toLowerCase() === expected.value.toLowerCase() &&
  actual.modality.toLowerCase() === expected.modality.toLowerCase() &&
  actual.evidence.toLowerCase() === expected.evidence.toLowerCase();

const ratio = (numerator: number, denominator: number) =>
  denominator === 0 ? (numerator === 0 ? 1 : 0) : numerator / denominator;
const f1 = (precision: number, recall: number) =>
  precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

export class AgentEvaluationFramework {
  constructor(
    private readonly extractionProvider = createExtractionProvider(),
    private readonly pageIndexProvider = createPageIndexProvider(),
    private readonly concurrency = 4,
  ) {}
  async evaluateCase(testCase: EvaluationCase): Promise<EvaluationMetrics> {
    const started = Date.now();
    const extractionCalls =
      this.extractionProvider.providerType === 'llm' ||
      this.extractionProvider.providerType === 'hybrid'
        ? 1
        : 0;
    const pageIndexCalls =
      this.pageIndexProvider.providerType === 'llm' ||
      this.pageIndexProvider.providerType === 'hybrid'
        ? 1
        : 0;
    let llmCallCount = extractionCalls + pageIndexCalls,
      llmFailureCount = 0;
    let extracted: any[] = [];
    let pageIndex: any = { summary: { title: '', keywords: [] } };
    let promptTokens = 0,
      completionTokens = 0;
    try {
      const result = await this.extractionProvider.extract(testCase.sourceText);
      extracted = result.claims;
      promptTokens += result.usage?.promptTokens || 0;
      completionTokens += result.usage?.completionTokens || 0;
      if (result.warnings.length) llmFailureCount++;
    } catch {
      llmFailureCount++;
    }
    try {
      pageIndex = await this.pageIndexProvider.summarize(testCase.sourceText, testCase.location);
      promptTokens += pageIndex.usage?.promptTokens || 0;
      completionTokens += pageIndex.usage?.completionTokens || 0;
      if (pageIndex.warnings.length) llmFailureCount++;
    } catch {
      llmFailureCount++;
    }
    const expected = testCase.expectedFacts;
    const matchedExpected = expected.filter((e) => extracted.some((a) => exactFact(a, e))).length;
    const matchedActual = extracted.filter((a) => expected.some((e) => exactFact(a, e))).length;
    const precision = ratio(matchedActual, extracted.length);
    const recall = ratio(matchedExpected, expected.length);
    const evidenceMatched = extracted.filter((a) =>
      testCase.sourceText.toLowerCase().includes(a.evidence.toLowerCase()),
    ).length;
    const expectedKeywords = new Set(
      testCase.expectedPageIndex.keywords.map((x) => x.toLowerCase()),
    );
    const actualKeywords = new Set(pageIndex.summary.keywords.map((x: string) => x.toLowerCase()));
    const keywordMatches = [...expectedKeywords].filter((x) => actualKeywords.has(x)).length;
    const expectedSummary =
      testCase.expectedPageIndex.summary?.toLowerCase() || testCase.sourceText.toLowerCase();
    const actualSummary = String(pageIndex.summary.summary || '').toLowerCase();
    const summaryTerms = [...new Set(expectedSummary.match(/[a-z0-9]{2,}/g) || [])];
    const summaryMatches = summaryTerms.filter((term) => actualSummary.includes(term)).length;
    const summaryRelevance = ratio(summaryMatches, summaryTerms.length);
    const expectedHierarchy = testCase.expectedPageIndex.hierarchy || [];
    const actualHierarchy = pageIndex.summary.hierarchy || [];
    const hierarchyCorrectness = expectedHierarchy.length
      ? ratio(
          expectedHierarchy.filter(
            (x: string, i: number) => actualHierarchy[i]?.toLowerCase() === x.toLowerCase(),
          ).length,
          expectedHierarchy.length,
        )
      : actualHierarchy.length > 0
        ? 1
        : 0;
    const documentId = testCase.documentId || 'document';
    const sectionId = testCase.sectionId || 'section';
    const pageEntries = buildPageIndex(
      [
        {
          id: sectionId,
          documentId,
          location: testCase.location,
          text: testCase.sourceText,
        },
      ],
      [],
      documentId,
    );
    const retrievalHits = searchPageIndex(
      pageEntries,
      testCase.query,
      testCase.sourceFile || 'fixture.docx',
    );
    const retrievalRecall = testCase.expectedPageHit
      ? retrievalHits.length > 0
        ? 1
        : 0
      : retrievalHits.length === 0
        ? 1
        : 0;
    const relevantIds = new Set(testCase.expectedRelevantDocumentIds || [documentId]);
    const topK = retrievalHits.slice(0, 5);
    const relevantAtK = topK.filter((hit) => relevantIds.has(hit.documentId)).length;
    const recallAtK = ratio(relevantAtK, relevantIds.size);
    const firstRelevant = topK.findIndex((hit) => relevantIds.has(hit.documentId));
    const mrr = firstRelevant < 0 ? 0 : 1 / (firstRelevant + 1);
    const expectedEvidence = new Set(testCase.expectedEvidenceIds || []);
    const evidenceRelevant = expectedEvidence.size
      ? ratio(topK.filter((hit) => expectedEvidence.has(hit.id)).length, expectedEvidence.size)
      : topK.length
        ? 1
        : 0;
    const graph: GraphProjection = {
      nodes: [
        { id: 'document', type: 'Document' },
        { id: 'section', type: 'Section' },
        { id: 'fact', type: 'Assertion' },
        { id: 'entity', type: 'Entity' },
      ],
      edges: [
        { fromId: 'document', toId: 'section', type: 'CONTAINS' },
        { fromId: 'section', toId: 'fact', type: 'ASSERTS' },
        { fromId: 'fact', toId: 'entity', type: 'ABOUT' },
      ],
    };
    const graphTraversalRecall =
      traverseGraph(graph, { startId: 'document', depth: 2 }).nodes.length === 3 ? 1 : 0;
    const inputCostPer1K = Number(process.env.FACTSTORE_EVAL_INPUT_COST_PER_1K || 0);
    const outputCostPer1K = Number(process.env.FACTSTORE_EVAL_OUTPUT_COST_PER_1K || 0);
    const costUsd =
      (promptTokens / 1000) * inputCostPer1K + (completionTokens / 1000) * outputCostPer1K;
    let contradictionCorrect: null | boolean = null;
    let contradictionTruePositive: null | number = null;
    let contradictionFalsePositive: null | number = null;
    if (testCase.expectedConflict && testCase.peerFact) {
      const actual = extracted[0] as FactRecord | undefined;
      if (actual) {
        const actualKind = classifyConflict(testCase.peerFact, {
          ...actual,
          id: 'current',
          documentId: 'current',
          sectionId: 'section',
        })?.kind;
        contradictionCorrect = actualKind === testCase.expectedConflict;
        contradictionTruePositive =
          testCase.expectedConflict === 'CONTRADICTION'
            ? actualKind === 'CONTRADICTION'
              ? 1
              : 0
            : 0;
        contradictionFalsePositive =
          testCase.expectedConflict === 'CONTRADICTION'
            ? 0
            : actualKind === 'CONTRADICTION'
              ? 1
              : 0;
      }
    }
    return {
      caseId: testCase.id,
      extractionPrecision: precision,
      extractionRecall: recall,
      extractionF1: f1(precision, recall),
      evidenceMatchRate: ratio(evidenceMatched, extracted.length),
      pageIndexKeywordRecall: ratio(keywordMatches, expectedKeywords.size),
      pageIndexSummaryRelevance: summaryRelevance,
      pageIndexHierarchyCorrectness: hierarchyCorrectness,
      retrievalRecall,
      retrievalRecallAtK: recallAtK,
      retrievalMrr: mrr,
      evidenceRelevance: evidenceRelevant,
      graphTraversalRecall,
      contradictionCorrect,
      contradictionTruePositive,
      contradictionFalsePositive,
      llmCallCount,
      llmFailureCount,
      latencyMs: Date.now() - started,
      costUsd,
      promptTokens,
      completionTokens,
    };
  }
  async evaluate(cases: EvaluationCase[]) {
    const metrics: EvaluationMetrics[] = [];
    const concurrency = Math.max(1, Math.trunc(this.concurrency));
    for (let index = 0; index < cases.length; index += concurrency) {
      const batch = cases.slice(index, index + concurrency);
      metrics.push(...(await Promise.all(batch.map((testCase) => this.evaluateCase(testCase)))));
    }
    const contradictionCases = metrics.filter((x) => x.contradictionCorrect !== null);
    const aggregate = (field: keyof EvaluationMetrics) =>
      metrics.reduce((sum, row) => sum + (typeof row[field] === 'number' ? row[field] : 0), 0) /
      metrics.length;
    return {
      generatedAt: new Date().toISOString(),
      model: process.env.FACTSTORE_LLM_MODEL || 'deterministic',
      promptVersions: { extraction: 'fact-extraction-v1', pageIndex: 'page-index-v1' },
      cases: metrics,
      aggregate: {
        extractionPrecision: aggregate('extractionPrecision'),
        extractionRecall: aggregate('extractionRecall'),
        extractionF1: aggregate('extractionF1'),
        evidenceMatchRate: aggregate('evidenceMatchRate'),
        pageIndexKeywordRecall: aggregate('pageIndexKeywordRecall'),
        pageIndexSummaryRelevance: aggregate('pageIndexSummaryRelevance'),
        pageIndexHierarchyCorrectness: aggregate('pageIndexHierarchyCorrectness'),
        retrievalRecall: aggregate('retrievalRecall'),
        retrievalRecallAtK: aggregate('retrievalRecallAtK'),
        retrievalMrr: aggregate('retrievalMrr'),
        evidenceRelevance: aggregate('evidenceRelevance'),
        graphTraversalRecall: aggregate('graphTraversalRecall'),
        contradictionAccuracy: contradictionCases.length
          ? contradictionCases.reduce((sum, x) => sum + (x.contradictionCorrect ? 1 : 0), 0) /
            contradictionCases.length
          : null,
        contradictionTruePositive: contradictionCases.length
          ? contradictionCases.reduce((sum, x) => sum + (x.contradictionTruePositive || 0), 0) /
            contradictionCases.length
          : null,
        contradictionFalsePositive: contradictionCases.length
          ? contradictionCases.reduce((sum, x) => sum + (x.contradictionFalsePositive || 0), 0) /
            contradictionCases.length
          : null,
        llmFailureRate:
          metrics.reduce((sum, x) => sum + x.llmFailureCount, 0) /
          Math.max(
            1,
            metrics.reduce((sum, x) => sum + x.llmCallCount, 0),
          ),
        averageLatencyMs: aggregate('latencyMs'),
        averageCostUsd: aggregate('costUsd'),
        totalPromptTokens: metrics.reduce((sum, row) => sum + row.promptTokens, 0),
        totalCompletionTokens: metrics.reduce((sum, row) => sum + row.completionTokens, 0),
      },
    };
  }
}

export const evaluationCaseSchema = z.object({
  id: z.string().min(1),
  documentId: z.string().optional(),
  sourceFile: z.string().optional(),
  sectionId: z.string().optional(),
  sourceText: z.string().min(1),
  location: z.string().min(1),
  expectedFacts: z.array(
    z.object({
      entity: z.string(),
      attribute: z.string(),
      value: z.string(),
      modality: z.string(),
      evidence: z.string(),
    }),
  ),
  expectedPageIndex: z.object({
    title: z.string(),
    keywords: z.array(z.string()),
    hierarchy: z.array(z.string()).optional(),
    summary: z.string().optional(),
  }),
  query: z.string().min(1),
  expectedPageHit: z.boolean(),
  expectedConflict: z
    .enum(['CONTRADICTION', 'UNCERTAIN', 'APPARENT_DIFFERENCE', 'LEGITIMATE_UPDATE'])
    .optional(),
  peerFact: z
    .object({
      id: z.string(),
      documentId: z.string(),
      sectionId: z.string(),
      entity: z.string(),
      attribute: z.string(),
      value: z.string(),
      modality: z.string(),
      evidence: z.string(),
      effectiveDate: z.string().nullable().optional(),
    })
    .optional(),
  expectedRelevantDocumentIds: z.array(z.string()).optional(),
  expectedEvidenceIds: z.array(z.string()).optional(),
  expectedWorkflow: z
    .object({
      resumeSuccess: z.boolean(),
      selfApprovalRejected: z.boolean(),
      checkpointDurable: z.boolean(),
    })
    .optional(),
  groundTruth: z.string().optional(),
});
