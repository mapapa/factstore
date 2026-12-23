import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { resolve, extname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { parse, extractClaims } from '../src/parsers.ts';

const corpus = resolve(process.argv[2] || '../../data');
const output = resolve(process.argv[3] || 'evaluation/corpus');
const supported = new Set(['.pdf', '.docx', '.xlsx']);
const documentPattern = /^(\d{2})_/;

const normalize = (value) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const terms = (text) => [...new Set(normalize(text).match(/[a-z0-9]{2,}/g) || [])].slice(0, 12);

const splitRow = (row) =>
  row
    .split('|')
    .slice(1, -1)
    .map((value) => value.trim());

const parseAnswerKey = (markdown) => {
  const groups = {
    genuine: [],
    updates: [],
    traps: [],
  };
  let group = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('## Genuine contradictions')) group = 'genuine';
    else if (line.startsWith('## Legitimate updates')) group = 'updates';
    else if (line.startsWith('## Traps')) group = 'traps';
    else if (line.startsWith('## Suggested interview probes')) group = null;
    if (!group || !line.startsWith('|')) continue;
    const columns = splitRow(line);
    if (!columns.length || columns[0] === 'ID' || /^-+$/.test(columns[0])) continue;
    if (group === 'genuine') {
      const [id, topic, where, conflict, level, resolution] = columns;
      groups.genuine.push({ id, topic, where, conflict, level, resolution });
    } else if (group === 'updates') {
      const [id, where, change] = columns;
      groups.updates.push({ id, where, change });
    } else {
      const [id, where, reason] = columns;
      groups.traps.push({ id, where, reason });
    }
  }
  return groups;
};

const documentRefs = (where, files) => {
  const refs = [...where.matchAll(/(?:^|[;,])\s*(0[1-9]|1[0-9]|2[0-5])\b/g)].map(
    (match) => match[1],
  );
  return [...new Set(refs)]
    .map((prefix) => files.find((file) => file.startsWith(`${prefix}_`)))
    .filter(Boolean);
};

const files = (await readdir(corpus, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && supported.has(extname(entry.name).toLowerCase()))
  .map((entry) => entry.name)
  .filter((name) => documentPattern.test(name))
  .sort((a, b) => a.localeCompare(b));

const answerKeyPath = resolve(corpus, 'Harrowgate_Contradictions_Answer_Key_INTERVIEWERS_ONLY.md');
const answerKey = parseAnswerKey(await readFile(answerKeyPath, 'utf8'));

const inventory = [];
const evaluationCases = [];
const parseFailures = [];
const parsedByFile = new Map();

for (const filename of files) {
  const path = resolve(corpus, filename);
  const data = await readFile(path);
  const row = {
    filename,
    bytes: data.byteLength,
    sha256: createHash('sha256').update(data).digest('hex'),
    format: extname(filename).toLowerCase(),
    status: 'pending',
    sections: 0,
    deterministicFacts: 0,
    error: null,
  };
  try {
    const sections = await parse(filename, data);
    parsedByFile.set(filename, sections);
    row.sections = sections.length;
    row.status = sections.length ? 'parsed' : 'failed';
    for (const section of sections) {
      const expectedFacts = extractClaims(section.text);
      row.deterministicFacts += expectedFacts.length;
      const documentId = filename.replace(extname(filename), '');
      const entryId = `${documentId}:${section.location}`;
      const title = section.location
        .replace(/^page:/i, 'Page ')
        .replace(/^sheet:/i, 'Sheet ')
        .replace(/^paragraph:/i, 'Paragraph ');
      const keywords = terms(section.text);
      evaluationCases.push({
        id: entryId,
        documentId,
        sourceFile: filename,
        sectionId: section.location,
        sourceText: section.text,
        location: section.location,
        expectedFacts,
        expectedPageIndex: {
          title,
          summary: section.text.slice(0, 500),
          keywords,
          hierarchy: [title],
        },
        query: keywords[0] || title,
        expectedPageHit: true,
        expectedRelevantDocumentIds: [documentId],
        expectedEvidenceIds: [entryId],
        groundTruth: 'review-required-deterministic-baseline',
      });
    }
  } catch (error) {
    row.status = 'failed';
    row.error = error instanceof Error ? error.message : String(error);
    parseFailures.push({ filename, error: row.error });
  }
  inventory.push(row);
}

const contradictionCases = answerKey.genuine.map((label) => ({
  ...label,
  labelClass: 'genuine-contradiction',
  documents: documentRefs(label.where, files),
}));
const evidenceTerms = (text) =>
  [
    ...new Set(
      normalize(text)
        .split(' ')
        .filter(
          (term) =>
            term.length > 2 &&
            ![
              'and',
              'the',
              'for',
              'from',
              'with',
              'versus',
              'where',
              'what',
              'why',
              'same',
              'both',
              'other',
              'than',
              'into',
              'this',
              'that',
            ].includes(term),
        ),
    ),
  ].slice(0, 30);

const updateCases = answerKey.updates.map((label) => ({
  ...label,
  labelClass: 'legitimate-update',
  documents: documentRefs(label.where, files),
}));
const trapCases = answerKey.traps.map((label) => ({
  ...label,
  labelClass: 'non-contradiction-trap',
  documents: documentRefs(label.where, files),
}));
const reviewQueue = [...contradictionCases, ...updateCases, ...trapCases].map((label) => {
  const labelTerms = evidenceTerms(
    `${label.topic || ''} ${label.where || ''} ${label.conflict || label.change || label.reason || ''}`,
  );
  const evidenceCandidates = [];
  const candidateFiles = label.documents.length ? label.documents : files;
  for (const filename of candidateFiles) {
    const sections = parsedByFile.get(filename) || [];
    const ranked = sections
      .map((section) => {
        const normalized = normalize(section.text);
        const score = labelTerms.filter((term) => normalized.includes(term)).length;
        return { ...section, filename, score };
      })
      .filter((section) => section.score > 0)
      .sort((a, b) => b.score - a.score || a.location.localeCompare(b.location))
      .slice(0, 3);
    evidenceCandidates.push(...ranked);
  }
  return {
    id: label.id,
    labelClass: label.labelClass,
    topic: label.topic || null,
    where: label.where,
    conflict: label.conflict || null,
    change: label.change || null,
    reason: label.reason || null,
    level: label.level || null,
    resolution: label.resolution || null,
    documents: label.documents,
    evidenceCandidates,
    evidenceCandidateCount: evidenceCandidates.length,
    expectedFacts: [],
    expectedClassification: null,
    expectedResolution: null,
    reviewStatus: 'pending',
  };
});
const representativeCases = [];
const represented = new Set();
for (const testCase of evaluationCases) {
  if (represented.has(testCase.sourceFile)) continue;
  represented.add(testCase.sourceFile);
  representativeCases.push(testCase);
}

const csv = (rows, columns) =>
  [
    columns.join(','),
    ...rows.map((row) =>
      columns.map((column) => `"${String(row[column] ?? '').replaceAll('"', '""')}"`).join(','),
    ),
  ].join('\r\n');

await mkdir(output, { recursive: true });
await writeFile(
  resolve(output, 'corpus-inventory.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      corpus,
      expectedDocuments: 25,
      actualDocuments: inventory.length,
      parseFailures,
      inventory,
    },
    null,
    2,
  ),
);
await writeFile(
  resolve(output, 'contradiction-review-queue.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      warning:
        'Candidate evidence is rank-scored from the answer-key topic/conflict text. A human reviewer must verify source evidence and assign expected facts/classification/resolution.',
      cases: reviewQueue,
    },
    null,
    2,
  ),
);
await writeFile(
  resolve(output, 'contradiction-review-queue.csv'),
  csv(reviewQueue, [
    'id',
    'labelClass',
    'topic',
    'where',
    'conflict',
    'change',
    'reason',
    'level',
    'resolution',
    'documents',
    'evidenceCandidateCount',
    'reviewStatus',
  ]),
);
await writeFile(
  resolve(output, 'corpus-inventory.csv'),
  csv(inventory, [
    'filename',
    'bytes',
    'sha256',
    'format',
    'status',
    'sections',
    'deterministicFacts',
    'error',
  ]),
);
await writeFile(
  resolve(output, 'corpus-evaluation-cases.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      warning:
        'expectedFacts and expectedPageIndex are deterministic baselines, not semantic ground truth. Human review is required before using these labels as gold.',
      cases: evaluationCases,
    },
    null,
    2,
  ),
);
await writeFile(
  resolve(output, 'corpus-evaluation-cases-sample.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      warning:
        'One review-required deterministic baseline case per numbered document. Use this sample for fast model evaluation.',
      cases: representativeCases,
    },
    null,
    2,
  ),
);
await writeFile(
  resolve(output, 'contradiction-golden-cases.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      source: basename(answerKeyPath),
      warning:
        'Labels originate from the interviewer answer key. Source evidence must be reviewed before production use.',
      genuineContradictions: contradictionCases,
      legitimateUpdates: updateCases,
      nonContradictionTraps: trapCases,
    },
    null,
    2,
  ),
);
await writeFile(
  resolve(output, 'contradiction-golden-cases.csv'),
  csv(
    [...contradictionCases, ...updateCases, ...trapCases],
    [
      'id',
      'labelClass',
      'topic',
      'where',
      'conflict',
      'level',
      'resolution',
      'change',
      'reason',
      'documents',
    ],
  ),
);
await writeFile(
  resolve(output, 'dataset-manifest.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      corpus,
      sourceDocuments: inventory.length,
      formatCounts: Object.fromEntries(
        [...new Set(inventory.map((row) => row.format))].map((format) => [
          format,
          inventory.filter((row) => row.format === format).length,
        ]),
      ),
      parsedSections: inventory.reduce((sum, row) => sum + row.sections, 0),
      deterministicFacts: inventory.reduce((sum, row) => sum + row.deterministicFacts, 0),
      parseFailures: parseFailures.length,
      fullEvaluationCases: evaluationCases.length,
      representativeEvaluationCases: representativeCases.length,
      genuineContradictions: contradictionCases.length,
      legitimateUpdates: updateCases.length,
      nonContradictionTraps: trapCases.length,
      reviewQueueCases: reviewQueue.length,
      datasets: {
        inventory: ['corpus-inventory.json', 'corpus-inventory.csv'],
        evaluation: ['corpus-evaluation-cases.json', 'corpus-evaluation-cases-sample.json'],
        contradictions: [
          'contradiction-golden-cases.json',
          'contradiction-golden-cases.csv',
          'contradiction-review-queue.json',
          'contradiction-review-queue.csv',
        ],
      },
      limitations: [
        'Deterministic extraction labels are baselines, not semantic ground truth.',
        'The current deterministic extractor found zero facts across the 13,731 parsed sections.',
        'PageIndex summaries and hierarchy are source-text baselines awaiting human review.',
        'Contradiction labels originate from the interviewer answer key and require source-evidence review.',
        'The extra Software Engineering task PDF is excluded from the 25-document corpus.',
      ],
    },
    null,
    2,
  ),
);

console.log(
  JSON.stringify(
    {
      documents: inventory.length,
      parsed: inventory.filter((row) => row.status === 'parsed').length,
      failures: parseFailures.length,
      evaluationCases: evaluationCases.length,
      representativeCases: representativeCases.length,
      genuineContradictions: contradictionCases.length,
      legitimateUpdates: updateCases.length,
      traps: trapCases.length,
      reviewQueueCases: reviewQueue.length,
      output,
    },
    null,
    2,
  ),
);
