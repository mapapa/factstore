import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import {
  bootstrapUploadedDocuments,
  mapWithConcurrency,
  resolveBootstrapFiles,
} from '../src/bootstrap.js';
import { BootstrapProgressService } from '../src/bootstrap-progress.js';
import type {
  BootstrapEvent,
  BootstrapProgressRepository,
  BootstrapRun,
} from '../src/bootstrap-progress.js';

test('bootstrap file resolution accepts explicit files', async () => {
  const files = await resolveBootstrapFiles({
    files: ['C:\\temp\\policy.docx', 'C:\\temp\\accounts.xlsx'],
  });
  assert.equal(files.length, 2);
});

test('bootstrap file resolution rejects missing input', async () => {
  await assert.rejects(() => resolveBootstrapFiles({}), /directory or file list/i);
});

test('bootstrap upload reports unsupported files without repository mutation', async () => {
  let saved = false;
  const result = await bootstrapUploadedDocuments(
    {
      saveUpload: async () => {
        saved = true;
      },
    },
    [{ name: 'notes.txt', bytes: Buffer.from('not supported') }],
    {},
  );
  assert.equal(result.failed, 1);
  assert.equal(result.files[0].error, 'Unsupported document format');
  assert.equal(saved, false);
});

test('bootstrap records parsing time for successfully ingested documents', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Sheet').addRow(['Fund revenue', 10]);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  let recorded: { startedAt: string; durationMs: number } | undefined;
  const before = Date.now();
  const result = await bootstrapUploadedDocuments(
    {
      saveUpload: async (_document, _sections, parsing) => {
        recorded = parsing;
      },
    },
    [{ name: 'fund.xlsx', bytes }],
    {},
  );
  const after = Date.now();
  assert.equal(result.ingested, 1);
  assert.ok(recorded);
  assert.ok(Date.parse(recorded.startedAt) >= before && Date.parse(recorded.startedAt) <= after);
  assert.ok(recorded.durationMs >= 0);
});

test('document mapper bounds parallel work and preserves input order', async () => {
  let active = 0;
  let maximumActive = 0;
  const output = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (value) => {
    active++;
    maximumActive = Math.max(maximumActive, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    return value * 10;
  });
  assert.deepEqual(output, [10, 20, 30, 40, 50]);
  assert.equal(maximumActive, 2);
});

test('bootstrap progress persists run and per-file events', async () => {
  const runs = new Map<string, BootstrapRun>();
  const events: BootstrapEvent[] = [];
  const repo: BootstrapProgressRepository = {
    createRun: async (run) => {
      runs.set(run.id, run);
    },
    updateRun: async (run) => {
      runs.set(run.id, run);
    },
    addEvent: async (event) => {
      events.push(event);
    },
    run: async (id) => runs.get(id),
    events: async (id) => events.filter((event) => event.runId === id),
  };
  const service = new BootstrapProgressService(repo);
  const run = await service.start({ actor: 'admin', mode: 'upload', reset: false });
  await service.transition(run, 'ingesting', 'started', 'Ingesting');
  await service.file(run, 'policy.docx', 'completed', 'Document ingested', 'document-1');
  assert.equal((await service.repoRun(run.id))?.phase, 'ingesting');
  assert.equal((await service.repoEvents(run.id)).length, 3);
  assert.equal((await service.repoEvents(run.id))[2].documentId, 'document-1');
});

test('bootstrap completion persists aggregate summary', async () => {
  const runs = new Map<string, BootstrapRun>();
  const events: BootstrapEvent[] = [];
  const repo: BootstrapProgressRepository = {
    createRun: async (run) => {
      runs.set(run.id, run);
    },
    updateRun: async (run) => {
      runs.set(run.id, run);
    },
    addEvent: async (event) => {
      events.push(event);
    },
    run: async (id) => runs.get(id),
    events: async (id) => events.filter((event) => event.runId === id),
  };
  const service = new BootstrapProgressService(repo);
  const run = await service.start({ actor: 'admin', mode: 'upload', reset: false });
  await service.complete(run, {
    requested: 1,
    supported: 1,
    ingested: 1,
    failed: 0,
    files: [],
    summary: {
      documents: 1,
      entities: 3,
      facts: 5,
      claims: 5,
      conflicts: 1,
      pendingConflicts: 1,
      promptTokens: 100,
      completionTokens: 50,
      totalTokens: 150,
      costUsd: 0.002,
    },
  });
  const stored = await service.repoRun(run.id);
  assert.equal(stored?.documents, 1);
  assert.equal(stored?.entities, 3);
  assert.equal(stored?.pendingConflicts, 1);
  assert.equal(stored?.totalTokens, 150);
  const details = events.at(-1)?.details as { summary: { documents: number } };
  assert.equal(details.summary.documents, 1);
});
