/** Offline migration from legacy v0.7-0.9 SQLite facts/vertices into ArcadeDB.
 * Use the extracted SQLite database from your real machine. Does not touch Postgres checkpoints.
 */
import { DatabaseSync } from 'node:sqlite';
import { KnowledgeRepository } from './knowledge.js';
import { LEGACY_TENANT_ID } from './security.js';
import { readArcadeConfig } from './config.js';
import {
  DOMAIN_SKILLS,
  type DocumentRecord,
  type SectionRecord,
  type FactRecord,
  type FindingRecord,
} from './types.js';
import { writeFile } from 'node:fs/promises';
const input = process.argv[2],
  execute = process.argv.includes('--apply');
if (!input) {
  console.error('Usage: npm run migrate:sqlite -- "C:\\path\\to\\legacy-ts.sqlite" [--apply]');
  process.exit(2);
}
const source = new DatabaseSync(input, { readOnly: true });
const rows = <T>(sql: string, ...params: unknown[]): T[] =>
  source.prepare(sql).all(...(params as any[])) as T[];
const docs = rows<any>('SELECT * FROM documents'),
  chunks = rows<any>('SELECT * FROM chunks'),
  facts = rows<any>('SELECT * FROM facts'),
  findings = rows<any>('SELECT * FROM findings');
const summary = {
  documents: docs.length,
  sections: chunks.length,
  facts: facts.length,
  findings: findings.length,
  mode: execute ? 'apply' : 'dryrun',
  problems: [] as string[],
};
if (execute) {
  const cfg = readArcadeConfig();
  const repo = new KnowledgeRepository(cfg);
  await repo.initialize();
  for (const old of docs) {
    try {
      const doc: DocumentRecord = {
        id: String(old.id),
        name: String(old.name),
        sha256: String(old.sha256),
        domain: DOMAIN_SKILLS.find((domain) => domain === String(old.domain)) ?? 'general',
        department: String(old.department || 'operations'),
        classification: old.classification === 'restricted' ? 'restricted' : 'internal',
        tenant: LEGACY_TENANT_ID,
        status:
          old.status === 'accepted'
            ? 'accepted'
            : old.status === 'rejected'
              ? 'rejected'
              : 'pending',
        uploader: String(old.uploader || 'migration'),
        created: String(old.created || new Date().toISOString()),
      };
      if (!(await repo.document(doc.id))) {
        const sections: SectionRecord[] = chunks
          .filter((c) => c.documentId === old.id)
          .map((c) => ({
            id: String(c.id),
            documentId: doc.id,
            location: String(c.location),
            text: String(c.text || ''),
          }));
        await repo.saveUpload(doc, sections);
      }
    } catch (e) {
      summary.problems.push(`document ${old.id}: ${String(e)}`);
    }
  }
  for (const old of facts) {
    try {
      const fact: FactRecord = {
        id: String(old.id),
        documentId: String(old.documentId),
        sectionId: String(old.chunkId),
        entity: String(old.entity),
        attribute: String(old.attribute),
        value: String(old.value),
        modality: String(old.modality || 'unknown'),
        evidence: String(old.evidence || ''),
        effectiveDate: old.effectiveDate ? String(old.effectiveDate) : null,
      };
      await repo.importLegacyFact(fact);
    } catch (e) {
      summary.problems.push(`fact ${old.id}: ${String(e)}`);
    }
  }
  for (const old of findings) {
    try {
      const finding: FindingRecord = {
        id: String(old.id),
        documentA: String(old.documentA),
        documentB: String(old.documentB),
        factA: String(old.factA),
        factB: String(old.factB),
        kind: old.kind,
        status: old.status,
        notes: String(old.notes || ''),
        rationale: String(old.rationale || ''),
        proposedBy: old.proposedBy ?? null,
        decidedBy: old.decidedBy ?? null,
      };
      await repo.importLegacyFinding(finding);
    } catch (e) {
      summary.problems.push(`finding ${old.id}: ${String(e)}`);
    }
  }
  // Human-resolution audit history must be independently reconciled; preserve identifiers.
  try {
    for (const record of rows<any>('SELECT * FROM audit'))
      await repo.audit(
        String(record.actor),
        'legacy.' + String(record.action),
        String(record.target),
        { legacyId: record.id, details: record.details, created: record.created },
      );
  } catch (e) {
    summary.problems.push('audit: ' + String(e));
  }
}
source.close();
await writeFile('migration-report.json', JSON.stringify(summary, null, 2));
console.log(
  JSON.stringify(
    {
      documents: summary.documents,
      sections: summary.sections,
      facts: summary.facts,
      findings: summary.findings,
      problems: summary.problems.length,
      mode: summary.mode,
    },
    null,
    2,
  ),
);
if (summary.problems.length) process.exitCode = 1;
