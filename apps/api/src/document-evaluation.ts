import * as z from 'zod';
import type { FactRecord, FindingRecord, SectionRecord } from './types.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const expectedClaim = z.object({
  entity: text(200),
  attribute: text(200),
  value: text(500),
  modality: text(100),
  evidence: text(5000),
});
export const documentEvaluationSchema = z
  .object({
    sections: z
      .array(
        z.object({
          sectionId: text(200),
          expected: z.array(expectedClaim).max(100),
        }),
      )
      .max(100),
    comparisons: z
      .array(
        z.object({
          sourceFactId: text(200),
          peerDocumentId: text(200),
          peerFactId: text(200),
          expected: z.enum([
            'NONE',
            'CONTRADICTION',
            'UNCERTAIN',
            'COMPLIANCE_GAP',
            'APPARENT_DIFFERENCE',
            'LEGITIMATE_UPDATE',
          ]),
        }),
      )
      .max(100),
  })
  .refine(
    (value) => value.sections.length > 0 || value.comparisons.length > 0,
    'At least one labelled section or comparison is required',
  );

export type DocumentEvaluationInput = z.infer<typeof documentEvaluationSchema>;
export interface DocumentEvaluationRecord {
  id: string;
  documentId: string;
  proposedBy: string;
  created: string;
  status: 'pending' | 'approved' | 'rejected';
  input: DocumentEvaluationInput;
  metrics: DocumentEvaluationMetrics;
  snapshot: DocumentEvaluationSnapshot;
  decidedBy?: string;
  decidedAt?: string;
  reason?: string;
}
type SnapshotClaim = Pick<
  FactRecord,
  'id' | 'documentId' | 'sectionId' | 'entity' | 'attribute' | 'value' | 'modality' | 'evidence'
>;
export interface DocumentEvaluationSnapshot {
  claims: SnapshotClaim[];
  comparisons: Array<{ source: SnapshotClaim; peer: SnapshotClaim; recordedKinds: string[] }>;
}
export function evaluationSnapshot(
  input: DocumentEvaluationInput,
  facts: FactRecord[],
  peerFacts: FactRecord[],
  findings: FindingRecord[],
): DocumentEvaluationSnapshot {
  const project = ({
    id,
    documentId,
    sectionId,
    entity,
    attribute,
    value,
    modality,
    evidence,
  }: FactRecord) => ({ id, documentId, sectionId, entity, attribute, value, modality, evidence });
  const lookup = new Map([...facts, ...peerFacts].map((fact) => [fact.id, fact]));
  const selected = new Set(input.sections.map((section) => section.sectionId));
  return {
    claims: facts.filter((fact) => selected.has(fact.sectionId)).map(project),
    comparisons: input.comparisons.map((pair) => {
      const source = lookup.get(pair.sourceFactId);
      const peer = lookup.get(pair.peerFactId);
      if (!source || !peer) throw new Error('Comparison snapshot unavailable');
      return {
        source: project(source),
        peer: project(peer),
        recordedKinds: [
          ...new Set(
            findings
              .filter(
                (finding) =>
                  (finding.factA === source.id && finding.factB === peer.id) ||
                  (finding.factB === source.id && finding.factA === peer.id),
              )
              .map((finding) => finding.kind),
          ),
        ],
      };
    }),
  };
}
export interface DocumentEvaluationMetrics {
  extraction: {
    truePositive: number;
    falsePositive: number;
    falseNegative: number;
    precision: number | null;
    recall: number | null;
  };
  comparisons: {
    scored: number;
    ambiguous: number;
    correct: number;
    truePositive: number;
    falsePositive: number;
    falseNegative: number;
    accuracy: number | null;
    precision: number | null;
    recall: number | null;
  };
}
const ratio = (a: number, b: number) => (b ? a / b : null);
const key = (claim: z.infer<typeof expectedClaim>) =>
  JSON.stringify(
    [claim.entity, claim.attribute, claim.value, claim.modality, claim.evidence].map((item) =>
      item.toLowerCase().trim(),
    ),
  );

export function scoreDocumentEvaluation(
  input: DocumentEvaluationInput,
  sections: SectionRecord[],
  facts: FactRecord[],
  peerFacts: FactRecord[],
  findings: FindingRecord[],
): DocumentEvaluationMetrics {
  const sectionMap = new Map(sections.map((section) => [section.id, section]));
  const factMap = new Map([...facts, ...peerFacts].map((fact) => [fact.id, fact]));
  const seenSections = new Set<string>();
  let truePositive = 0,
    falsePositive = 0,
    falseNegative = 0;
  for (const labelled of input.sections) {
    const section = sectionMap.get(labelled.sectionId);
    if (!section || seenSections.has(labelled.sectionId))
      throw new Error('Invalid or duplicate labelled section');
    seenSections.add(labelled.sectionId);
    const expected = new Set<string>();
    for (const claim of labelled.expected) {
      if (!section.text.includes(claim.evidence))
        throw new Error('Expected evidence must appear in its section');
      const claimKey = key(claim);
      if (expected.has(claimKey)) throw new Error('Duplicate expected claim');
      expected.add(claimKey);
    }
    for (const actual of facts.filter((fact) => fact.sectionId === section.id)) {
      if (expected.delete(key(actual))) truePositive++;
      else falsePositive++;
    }
    falseNegative += expected.size;
  }
  const pairs = new Set<string>();
  let scored = 0,
    ambiguous = 0,
    correct = 0,
    tp = 0,
    fp = 0,
    fn = 0;
  for (const pair of input.comparisons) {
    const source = factMap.get(pair.sourceFactId);
    const peer = factMap.get(pair.peerFactId);
    const pairKey = JSON.stringify([pair.sourceFactId, pair.peerFactId]);
    if (
      !source ||
      !peer ||
      !facts.some((fact) => fact.id === source.id) ||
      peer.documentId !== pair.peerDocumentId ||
      source.documentId === peer.documentId ||
      pairs.has(pairKey)
    )
      throw new Error('Invalid or duplicate comparison pair');
    pairs.add(pairKey);
    const kinds = new Set(
      findings
        .filter(
          (finding) =>
            (finding.factA === source.id && finding.factB === peer.id) ||
            (finding.factB === source.id && finding.factA === peer.id),
        )
        .map((finding) => finding.kind),
    );
    if (kinds.size > 1) {
      ambiguous++;
      continue;
    }
    const actual = kinds.size ? [...kinds][0] : 'NONE';
    scored++;
    if (actual === pair.expected) correct++;
    if (actual === 'CONTRADICTION' && pair.expected === 'CONTRADICTION') tp++;
    if (actual === 'CONTRADICTION' && pair.expected !== 'CONTRADICTION') fp++;
    if (actual !== 'CONTRADICTION' && pair.expected === 'CONTRADICTION') fn++;
  }
  return {
    extraction: {
      truePositive,
      falsePositive,
      falseNegative,
      precision: ratio(truePositive, truePositive + falsePositive),
      recall: ratio(truePositive, truePositive + falseNegative),
    },
    comparisons: {
      scored,
      ambiguous,
      correct,
      truePositive: tp,
      falsePositive: fp,
      falseNegative: fn,
      accuracy: ratio(correct, scored),
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, tp + fn),
    },
  };
}
