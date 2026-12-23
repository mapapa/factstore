import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { randomBytes, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { KnowledgeRepository } from './knowledge.js';
import {
  ReviewContextUnavailableError,
  UnresolvedFindingsError,
  WorkflowService,
} from './workflow.js';
import { parse, route } from './parsers.js';
import { can, demoUsers, LEGACY_TENANT_ID, permissions } from './security.js';
import { applyRuntimeConfigToEnv, readRuntimeConfig } from './config.js';
import {
  boundKnowledgeOverview,
  filterKnowledgeOverview,
  mergeGraphs,
  searchPageIndex,
  traverseGraph,
} from './knowledge.js';
import { feedbackSummary, registrySnapshot } from './registry.js';
import {
  bootstrapUploadedDocuments,
  mapWithConcurrency,
  normalizeConcurrency,
} from './bootstrap.js';
import { resetDatabases } from './reset.js';
import { createQuestionQueryPlanProvider } from './query-plan.js';
import {
  evidenceSuggestionCandidates,
  businessFactCandidates,
  businessPageIndexTerms,
  businessSuggestionCandidates,
  graphSuggestionCandidates,
  pageIndexSuggestionCandidates,
  selectBusinessSuggestions,
  sourceSectionBusinessCandidates,
  suggestSearches,
  type BusinessSuggestion,
} from './graph-suggestions.js';
import { BootstrapProgressService } from './bootstrap-progress.js';
import { ArcadeBootstrapProgressRepository } from './bootstrap-repository.js';
import { selectDomainSkill } from './domain-skills.js';
import {
  documentEvaluationSchema,
  evaluationSnapshot,
  scoreDocumentEvaluation,
} from './document-evaluation.js';
import * as z from 'zod';
import { DOMAIN_SKILLS } from './types.js';
import type {
  Principal,
  DocumentRecord,
  SectionRecord,
  FeedbackRecord,
  DomainSkillName,
} from './types.js';

type Session = { user: Principal; csrf: string; expires: number };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const secureEquals = (a: string, b: string) => {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
export async function build(repo: KnowledgeRepository, workflows: WorkflowService) {
  const apiInstanceId = randomUUID();
  const apiStartedAt = new Date().toISOString();
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: 15 * 1024 * 1024, files: 1000, fields: 8, parts: 1000 },
  });
  const sessions = new Map<string, Session>();
  const progress = new BootstrapProgressService(new ArcadeBootstrapProgressRepository(repo));
  app.get('/api/health', async () => ({
    status: 'ok',
    instanceId: apiInstanceId,
    startedAt: apiStartedAt,
    processingMode: process.env.FACTSTORE_PROCESSING_MODE || 'full',
    runtime: 'fastify',
    knowledge: 'arcadedb',
    checkpoints: 'postgresql',
  }));
  app.post<{ Querystring: { role: string } }>('/api/demo/login', async (req, reply) => {
    if (
      (process.env.FACTSTORE_DEMO ?? process.env.HARROWGATE_DEMO) !== 'yes' ||
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip)
    )
      return reply.code(404).send({ error: 'Demo disabled' });
    const user = demoUsers[req.query.role];
    if (!user) return reply.code(400).send({ error: 'Unknown persona' });
    const token = randomBytes(32).toString('base64url'),
      csrf = randomBytes(32).toString('base64url');
    sessions.set(digest(token), { user, csrf, expires: Date.now() + 3600000 });
    reply.setCookie('factstore_session', token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: false,
      path: '/api',
      maxAge: 3600,
    });
    return { user, csrf, permissions: permissions(user) };
  });
  app.addHook('onRequest', async (req, reply) => {
    if (
      !req.url.startsWith('/api/') ||
      req.url.startsWith('/api/demo/login') ||
      req.url.startsWith('/api/me') ||
      req.url.startsWith('/api/health')
    )
      return;
    const token = req.cookies?.factstore_session;
    const session = token ? sessions.get(digest(token)) : undefined;
    if (!session || session.expires < Date.now())
      return reply.code(401).send({ error: 'Authentication required' });
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (!secureEquals(String(req.headers['x-csrf-token'] || ''), session.csrf))
        return reply.code(403).send({ error: 'CSRF rejected' });
      const origin = req.headers.origin;
      if (
        origin &&
        !['http://127.0.0.1:5173', 'http://localhost:5173', 'http://127.0.0.1:8000'].includes(
          origin,
        )
      )
        return reply.code(403).send({ error: 'Origin rejected' });
    }
    req.user = session.user;
    req.csrf = session.csrf;
  });
  const visible = async (p: Principal) => (await repo.documents()).filter((d) => can(p, 'read', d));
  const scoped = async (p: Principal, id: string) => {
    const doc = await repo.document(id);
    return doc && can(p, 'read', doc) ? doc : undefined;
  };
  const forbidden = (reply: any) => reply.code(403).send({ error: 'Forbidden' });
  const missing = (reply: any) => reply.code(404).send({ error: 'Not found' });
  const vote = z.object({ approve: z.boolean(), reason: z.string().min(5).max(2000) });
  const recommendation = z.object({
    decision: z.enum(['accept', 'reject']),
    reason: z.string().min(5).max(2000),
  });
  app.get('/api/me', async (req) => {
    const token = req.cookies?.factstore_session;
    const session = token ? sessions.get(digest(token)) : undefined;
    if (!session || session.expires < Date.now()) return null;
    return {
      user: session.user,
      csrf: session.csrf,
      permissions: permissions(session.user),
    };
  });
  app.get('/api/registry', async (req) => ({
    ...registrySnapshot(),
    feedback: feedbackSummary(await repo.feedbackRows()),
  }));
  app.post<{ Body: unknown }>('/api/feedback', async (req, reply) => {
    if (!can(req.user, 'read')) return forbidden(reply);
    const parsed = z
      .object({
        targetType: z.enum(['fact', 'entity', 'page_index', 'finding', 'workflow']),
        targetId: z.string().trim().min(1).max(200),
        rating: z.number().int().min(1).max(5),
        accepted: z.boolean(),
        comment: z.string().trim().max(2000),
        skill: z.enum(DOMAIN_SKILLS).optional(),
        promptVersion: z.string().trim().min(1).max(100).optional(),
        model: z.string().trim().min(1).max(100).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid feedback' });
    const feedback: FeedbackRecord = {
      id: randomUUID(),
      actor: req.user.id,
      ...parsed.data,
      skill: parsed.data.skill as DomainSkillName | undefined,
      createdAt: new Date().toISOString(),
    };
    try {
      await repo.saveFeedback(feedback);
      return { id: feedback.id, status: 'recorded' };
    } catch (error) {
      app.log.error(error);
      return reply.code(422).send({ error: 'Feedback could not be recorded' });
    }
  });
  app.post('/api/bootstrap/upload', async (req, reply) => {
    if (req.user.role !== 'admin') return forbidden(reply);
    const fields: Record<string, string> = {};
    const files: Array<{ name: string; bytes: Buffer }> = [];
    try {
      for await (const part of req.parts()) {
        if (part.type === 'field') fields[part.fieldname] = String(part.value);
        else files.push({ name: part.filename, bytes: await part.toBuffer() });
      }
    } catch {
      return reply.code(400).send({ error: 'Invalid or oversized bootstrap upload' });
    }
    if (!files.length) return reply.code(400).send({ error: 'Choose at least one document' });
    if (fields.reset === 'true' && fields.confirm !== 'DELETE ALL FACTSTORE DATA')
      return reply.code(400).send({ error: 'Reset confirmation phrase required' });
    let concurrency: number;
    try {
      concurrency = normalizeConcurrency(
        fields.concurrency === undefined ? undefined : Number(fields.concurrency),
      );
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : 'Invalid document concurrency',
      });
    }
    let run;
    try {
      run = await progress.start({
        actor: req.user.id,
        mode: 'upload',
        reset: fields.reset === 'true',
      });
      await progress.counts(run, files.length, files.length);
    } catch (error) {
      app.log.error(error);
      return reply.code(422).send({ error: 'Unable to start bootstrap run' });
    }
    void (async () => {
      try {
        if (fields.reset === 'true') {
          const config = readRuntimeConfig();
          await resetDatabases({
            arcade: config.arcade,
            postgresUrl: config.langGraphPostgresUrl,
            confirm: fields.confirm!,
          });
          await progress.transition(run, 'resetting', 'completed', 'Databases reset');
        }
        const result = await bootstrapUploadedDocuments(
          repo,
          files,
          {
            department: fields.department,
            classification: fields.classification === 'restricted' ? 'restricted' : 'internal',
            uploader: req.user.id,
            concurrency,
          },
          progress,
          run,
          async (documentId, fileName) => {
            await progress.transition(
              run,
              'extracting',
              'started',
              'Extracting facts and evidence',
              { documentId, file: fileName },
            );
            const { usage } = await repo.withUsageScope(() =>
              workflows.start(documentId, async (warning) => {
                await progress.transition(
                  run,
                  'extracting',
                  'started',
                  warning.kind === 'extraction'
                    ? 'Extraction guardrail warning'
                    : 'PageIndex guardrail warning',
                  {
                    documentId,
                    file: fileName,
                    sectionId: warning.sectionId,
                    warnings: warning.warnings,
                  },
                );
              }),
            );
            await progress.transition(
              run,
              'extracting',
              'completed',
              'Document processing reached human review',
              { documentId, file: fileName },
            );
            const facts = await repo.facts(documentId);
            const findings = (await repo.findings()).filter(
              (finding) => finding.documentA === documentId || finding.documentB === documentId,
            );
            const promptTokens = usage.promptTokens;
            const completionTokens = usage.completionTokens;
            const totalTokens = usage.totalTokens;
            const inputCost = Number(process.env.FACTSTORE_EVAL_INPUT_COST_PER_1K || 0);
            const outputCost = Number(process.env.FACTSTORE_EVAL_OUTPUT_COST_PER_1K || 0);
            return {
              entities: new Set(facts.map((fact) => fact.entityId || fact.entity)).size,
              facts: facts.length,
              claims: facts.length,
              conflicts: findings.length,
              pendingConflicts: findings.filter((finding) => finding.status !== 'resolved').length,
              promptTokens,
              completionTokens,
              totalTokens,
              costUsd: (promptTokens / 1000) * inputCost + (completionTokens / 1000) * outputCost,
            };
          },
        );
        await progress.complete(run, result);
      } catch (error) {
        try {
          await progress.fail(run, error);
        } catch (progressError) {
          app.log.error(progressError);
        }
        app.log.error(error);
      }
    })();
    return reply.code(202).send({
      runId: run.id,
      status: 'queued',
      requested: files.length,
      supported: files.length,
      ingested: 0,
      failed: 0,
      files: [],
    });
  });
  app.get<{ Params: { id: string } }>('/api/bootstrap/:id', async (req, reply) => {
    if (req.user.role !== 'admin') return forbidden(reply);
    const run = await progress.repoRun(req.params.id);
    if (!run) return missing(reply);
    return { run, events: await progress.repoEvents(req.params.id) };
  });
  app.get<{ Params: { id: string } }>('/api/bootstrap/:id/events', async (req, reply) => {
    if (req.user.role !== 'admin') return forbidden(reply);
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache');
    reply.raw.setHeader('Connection', 'keep-alive');
    const existing = await progress.repoEvents(req.params.id);
    for (const event of existing) reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
    const unsubscribe = progress.subscribe(req.params.id, (event) =>
      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`),
    );
    req.raw.on('close', unsubscribe);
    await reply.hijack();
  });
  app.get('/api/feedback', async (req, reply) =>
    can(req.user, 'audit') ? repo.feedbackRows() : forbidden(reply),
  );
  app.post('/api/logout', async (req, reply) => {
    const token = req.cookies.factstore_session;
    if (token) sessions.delete(digest(token));
    reply.clearCookie('factstore_session', { path: '/api' });
    return { ok: true };
  });
  app.get('/api/overview', async (req) => {
    const docs = await visible(req.user);
    const ids = new Set(docs.map((d) => d.id));
    const findings = (await repo.findings()).filter(
      (f) => ids.has(f.documentA) && ids.has(f.documentB),
    );
    return {
      documents: docs.length,
      open: findings.filter((f) => f.status === 'open').length,
      waiting: findings.filter((f) => f.status === 'proposed').length,
    };
  });
  app.get('/api/documents', async (req) => visible(req.user));
  app.get('/api/page-index', async (req) => {
    const docs = await visible(req.user);
    return docs.map((doc) => ({ documentId: doc.id, name: doc.name, status: doc.status }));
  });
  app.get<{ Params: { id: string } }>('/api/page-index/:id', async (req, reply) => {
    if (!(await scoped(req.user, req.params.id))) return missing(reply);
    return repo.pageIndex(req.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/page-index/:id/reindex', async (req, reply) => {
    if (!can(req.user, 'upload')) return forbidden(reply);
    if (!(await scoped(req.user, req.params.id))) return missing(reply);
    try {
      return { created: await repo.reindexPageIndex(req.params.id) };
    } catch {
      return reply.code(422).send({ error: 'PageIndex reindex failed' });
    }
  });
  app.post<{ Body: unknown }>('/api/page-index/search', async (req, reply) => {
    if (!can(req.user, 'query')) return forbidden(reply);
    const parsed = z.object({ query: z.string().trim().min(2).max(500) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid PageIndex query' });
    const ids = (await visible(req.user)).map((doc) => doc.id);
    return repo.searchPageIndex(ids, parsed.data.query);
  });
  app.get<{ Params: { id: string } }>('/api/documents/:id', async (req, reply) => {
    const doc = await scoped(req.user, req.params.id);
    return doc
      ? { ...doc, facts: await repo.facts(doc.id), chunks: await repo.sections(doc.id) }
      : missing(reply);
  });
  app.get<{ Params: { id: string } }>('/api/documents/:id/activity', async (req, reply) => {
    const doc = await scoped(req.user, req.params.id);
    if (!doc) return missing(reply);
    const [
      records,
      facts,
      sections,
      workflow,
      warnings,
      allFindings,
      documents,
      decisions,
      reconsiderations,
    ] = await Promise.all([
      repo.documentActivity(doc.id),
      repo.facts(doc.id),
      repo.sections(doc.id),
      repo.workflow(doc.id),
      repo.processingWarnings(doc.id),
      repo.findings(),
      repo.documents(),
      repo.claimDecisions(),
      repo.claimReconsiderations(),
    ]);
    const locations = new Map(sections.map((section) => [section.id, section.location]));
    const stepSchema = z.object({
      step: z.enum([
        'extract',
        'factExtraction',
        'reuseFacts',
        'pageIndex',
        'entityResolution',
        'persist',
        'retrieveCandidates',
        'verify',
        'project',
      ]),
      status: z.enum(['started', 'completed', 'failed']),
      durationMs: z.number().nonnegative().optional(),
      count: z.number().nonnegative().optional(),
      skill: z.enum(DOMAIN_SKILLS).optional(),
      attributes: z.array(z.string()).optional(),
      attemptId: z.string().optional(),
      failureCategory: z.literal('step_failed').optional(),
      provider: z.enum(['deterministic', 'llm', 'hybrid', 'embedding', 'unknown']).optional(),
      model: z.string().optional(),
      promptVersion: z.string().optional(),
      mode: z.enum(['demo', 'full', 'unknown']).optional(),
      usage: z
        .object({
          promptTokens: z.number().int().nonnegative(),
          completionTokens: z.number().int().nonnegative(),
          totalTokens: z.number().int().nonnegative(),
        })
        .nullable()
        .optional(),
    });
    const coverageSchema = z.object({
      sections: z.array(
        z.object({
          sectionId: z.string(),
          totalCharacters: z.number().int().positive(),
          coveredCharacters: z.number().int().nonnegative(),
          status: z.enum(['full', 'partial', 'none', 'unknown']),
        }),
      ),
      totalWindows: z.number().int().nonnegative().nullable(),
      attemptedWindows: z.number().int().nonnegative().nullable(),
      successfulWindows: z.number().int().nonnegative().nullable(),
      ruleBased: z.boolean().nullable(),
    });
    const pageSummarySchema = z.object({
      llm: z.number().int().nonnegative(),
      deterministic: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
      fallback: z.number().int().nonnegative(),
    });
    const events = records.flatMap((record) => {
      if (record.action !== 'workflow.activity') {
        const human =
          record.action === 'workflow.review'
            ? z
                .object({ decision: z.enum(['accept', 'reject']), reason: z.string() })
                .safeParse(record.details)
            : record.action === 'workflow.approval'
              ? z.object({ approve: z.boolean(), reason: z.string() }).safeParse(record.details)
              : record.action === 'document.finalized'
                ? z.object({ status: z.enum(['accepted', 'rejected']) }).safeParse(record.details)
                : null;
        const coverage =
          record.action === 'workflow.coverage' ? coverageSchema.safeParse(record.details) : null;
        const pageSummary =
          record.action === 'workflow.page_index_summary'
            ? pageSummarySchema.safeParse(record.details)
            : null;
        const upload =
          record.action === 'document.uploaded'
            ? z
                .object({
                  parsing: z.object({
                    startedAt: z.string(),
                    durationMs: z.number().nonnegative(),
                  }),
                })
                .safeParse(record.details)
            : null;
        return [
          {
            id: record.id,
            action: record.action,
            actor: record.actor,
            created: record.created,
            ...(human?.success
              ? record.action === 'document.finalized' && 'status' in human.data
                ? { outcome: human.data.status }
                : human.data
              : {}),
            ...(coverage?.success
              ? {
                  coverageSummary: {
                    full: coverage.data.sections.filter((section) => section.status === 'full')
                      .length,
                    partial: coverage.data.sections.filter(
                      (section) => section.status === 'partial',
                    ).length,
                    none: coverage.data.sections.filter((section) => section.status === 'none')
                      .length,
                    unknown: coverage.data.sections.filter(
                      (section) => section.status === 'unknown',
                    ).length,
                    attemptedWindows: coverage.data.attemptedWindows,
                    successfulWindows: coverage.data.successfulWindows,
                    totalWindows: coverage.data.totalWindows,
                    ruleBased: coverage.data.ruleBased,
                  },
                }
              : {}),
            ...(pageSummary?.success ? { pageSummary: pageSummary.data } : {}),
            ...(upload?.success
              ? {
                  parsingStartedAt: upload.data.parsing.startedAt,
                  parsingDurationMs: upload.data.parsing.durationMs,
                }
              : {}),
          },
        ];
      }
      const parsed = stepSchema.safeParse(record.details);
      if (!parsed.success) throw new Error('Invalid stored workflow activity');
      const { count, ...step } = parsed.data;
      return [
        {
          id: record.id,
          action: record.action,
          actor: record.actor,
          created: record.created,
          ...step,
          ...(['extract', 'factExtraction', 'reuseFacts', 'pageIndex', 'project'].includes(
            step.step,
          )
            ? { count }
            : {}),
        },
      ];
    });
    const recorded = records
      .filter((record) => record.action === 'workflow.activity')
      .map((record) => stepSchema.safeParse(record.details))
      .reverse()
      .find(
        (result) =>
          result.success &&
          result.data.step === 'extract' &&
          result.data.skill &&
          result.data.attributes,
      );
    const recordedObjective = recorded?.success ? recorded.data : undefined;
    const currentSkill = selectDomainSkill(doc.domain);
    const latestCoverage = [...records]
      .reverse()
      .find((record) => record.action === 'workflow.coverage');
    const parsedCoverage = latestCoverage ? coverageSchema.safeParse(latestCoverage.details) : null;
    if (parsedCoverage && !parsedCoverage.success)
      throw new Error('Invalid stored extraction coverage');
    const visibleIds = new Set(
      documents.filter((item) => can(req.user, 'read', item)).map((item) => item.id),
    );
    const related = allFindings.filter(
      (finding) =>
        (finding.documentA === doc.id || finding.documentB === doc.id) &&
        visibleIds.has(finding.documentA) &&
        visibleIds.has(finding.documentB),
    );
    const findings = await mapWithConcurrency(related, 4, async (finding) => {
      const resolution = await repo.findingResolution(finding.id);
      if (!resolution)
        return {
          id: finding.id,
          kind: finding.kind,
          status: finding.status,
          rationale: finding.rationale,
          resolution: null,
        };
      const { sectionText: _a, ...claimA } = resolution.claimA;
      const { sectionText: _b, ...claimB } = resolution.claimB;
      return {
        id: finding.id,
        kind: finding.kind,
        status: finding.status,
        rationale: finding.rationale,
        resolution: { claimA, claimB, review: resolution.review, approval: resolution.approval },
      };
    });
    return {
      document: { id: doc.id, name: doc.name, domain: doc.domain, status: doc.status },
      objective: {
        skill: recordedObjective?.skill ?? currentSkill.name,
        attributes: recordedObjective?.attributes ?? currentSkill.attributeVocabulary,
        recorded: !!recordedObjective,
      },
      workflowStage: workflow?.stage ?? null,
      warningCount: warnings.length,
      events,
      coverage: parsedCoverage?.success
        ? {
            ...parsedCoverage.data,
            sections: parsedCoverage.data.sections
              .filter((section) => locations.has(section.sectionId))
              .map((section) => ({ ...section, location: locations.get(section.sectionId) })),
          }
        : null,
      findings,
      decisionHistory: {
        findings: decisions.filter((decision) =>
          related.some((finding) => finding.id === decision.findingId),
        ),
        reconsiderations: reconsiderations.filter((request) =>
          related.some((finding) => finding.id === request.findingId),
        ),
      },
      claims: facts.map((fact) => ({
        id: fact.id,
        entity: fact.entity,
        attribute: fact.attribute,
        value: fact.value,
        modality: fact.modality,
        evidence: fact.evidence,
        location: locations.get(fact.sectionId) ?? null,
        effectiveDate: fact.effectiveDate,
        unit: fact.unit,
        scope: fact.scope,
        jurisdiction: fact.jurisdiction,
        extractionMethod: fact.extractionMethod,
        confidence: fact.confidence,
        reviewStatus: fact.reviewStatus,
      })),
    };
  });
  app.get<{ Params: { id: string } }>('/api/documents/:id/evaluations', async (req, reply) => {
    if (!(await scoped(req.user, req.params.id))) return missing(reply);
    const ids = new Set((await visible(req.user)).map((doc) => doc.id));
    return (await repo.documentEvaluations(req.params.id)).filter((item) =>
      item.input.comparisons.every((pair) => ids.has(pair.peerDocumentId)),
    );
  });
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/documents/:id/evaluations',
    async (req, reply) => {
      if (!can(req.user, 'propose')) return forbidden(reply);
      const document = await scoped(req.user, req.params.id);
      if (!document) return missing(reply);
      const parsed = documentEvaluationSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Invalid evaluation labels' });
      const peerIds = [...new Set(parsed.data.comparisons.map((pair) => pair.peerDocumentId))];
      const ids = new Set((await visible(req.user)).map((item) => item.id));
      if (peerIds.some((id) => !ids.has(id))) return missing(reply);
      const [sections, facts, peerGroups, findings, history] = await Promise.all([
        repo.sections(document.id),
        repo.facts(document.id),
        mapWithConcurrency(peerIds, 4, (id) => repo.facts(id)),
        repo.findings(),
        repo.documentActivity(document.id),
      ]);
      if (
        parsed.data.comparisons.length &&
        !history.some(
          (event) =>
            event.action === 'workflow.activity' &&
            event.details?.step === 'verify' &&
            event.details?.status === 'completed',
        )
      )
        return reply
          .code(409)
          .send({ error: 'A completed verification is required to evaluate comparisons' });
      let metrics;
      try {
        metrics = scoreDocumentEvaluation(
          parsed.data,
          sections,
          facts,
          peerGroups.flat(),
          findings,
        );
      } catch (error) {
        if (error instanceof Error) return reply.code(400).send({ error: error.message });
        throw error;
      }
      const record = {
        id: randomUUID(),
        documentId: document.id,
        proposedBy: req.user.id,
        created: new Date().toISOString(),
        status: 'pending' as const,
        input: parsed.data,
        metrics,
        snapshot: evaluationSnapshot(parsed.data, facts, peerGroups.flat(), findings),
      };
      await repo.saveDocumentEvaluation(record);
      return reply.code(201).send(record);
    },
  );
  app.post<{ Params: { id: string; evaluationId: string }; Body: unknown }>(
    '/api/documents/:id/evaluations/:evaluationId/decision',
    async (req, reply) => {
      if (!can(req.user, 'approve')) return forbidden(reply);
      if (!(await scoped(req.user, req.params.id))) return missing(reply);
      const parsed = z
        .object({ approve: z.boolean(), reason: z.string().trim().min(5).max(2000) })
        .safeParse(req.body);
      if (!parsed.success)
        return reply.code(400).send({ error: 'A decision and rationale are required' });
      const evaluation = (await repo.documentEvaluations(req.params.id)).find(
        (item) => item.id === req.params.evaluationId,
      );
      const ids = new Set((await visible(req.user)).map((doc) => doc.id));
      if (!evaluation || evaluation.input.comparisons.some((pair) => !ids.has(pair.peerDocumentId)))
        return missing(reply);
      try {
        await repo.decideDocumentEvaluation(
          evaluation.id,
          req.params.id,
          req.user.id,
          parsed.data.approve,
          parsed.data.reason,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          ['Evaluation unavailable for approval', 'Independent approver required'].includes(
            error.message,
          )
        )
          return reply.code(409).send({ error: error.message });
        throw error;
      }
      return { status: parsed.data.approve ? 'approved' : 'rejected' };
    },
  );
  app.post('/api/documents', async (req, reply) => {
    if (!can(req.user, 'upload')) return forbidden(reply);
    let bytes: Buffer | undefined,
      filename = '';
    const fields: Record<string, string> = {};
    try {
      for await (const part of req.parts()) {
        if (part.type === 'field') fields[part.fieldname] = String(part.value);
        else {
          if (bytes) return reply.code(400).send({ error: 'One file only' });
          bytes = await part.toBuffer();
          filename = part.filename;
        }
      }
    } catch {
      return reply.code(400).send({ error: 'Invalid or oversized multipart upload' });
    }
    if (!bytes || !['pdf', 'docx', 'xlsx'].includes(filename.toLowerCase().split('.').at(-1) || ''))
      return reply.code(400).send({ error: 'PDF/DOCX/XLSX only' });
    const department = fields.department || req.user.department,
      classification = fields.classification || 'internal';
    if (
      !['finance', 'hr', 'legal', 'security', 'operations'].includes(department) ||
      !['internal', 'restricted'].includes(classification)
    )
      return reply.code(400).send({ error: 'Invalid metadata' });
    if (
      classification === 'restricted' &&
      department !== req.user.department &&
      req.user.role !== 'admin'
    )
      return forbidden(reply);
    try {
      const parsingStarted = Date.now();
      const content = await parse(filename, bytes);
      const parsing = {
        startedAt: new Date(parsingStarted).toISOString(),
        durationMs: Date.now() - parsingStarted,
      };
      if (!content.length)
        return reply.code(422).send({ error: 'No extractable text; document may require OCR' });
      const documentId = randomUUID();
      const doc: DocumentRecord = {
        id: documentId,
        name: filename.slice(0, 200),
        sha256: digest(bytes.toString('base64')),
        domain: route(filename),
        department,
        classification: classification as 'internal' | 'restricted',
        tenant: LEGACY_TENANT_ID,
        status: 'pending',
        uploader: req.user.id,
        created: new Date().toISOString(),
      };
      const sections: SectionRecord[] = content.map((s) => ({
        ...s,
        id: randomUUID(),
        documentId,
      }));
      await repo.saveUpload(doc, sections, parsing);
      const graph = await workflows.start(documentId);
      return reply.code(201).send({ document: doc, sections: sections.length, workflow: graph });
    } catch (e) {
      app.log.error(e);
      return reply
        .code(422)
        .send({ error: 'Ingestion or workflow failed; inspect document and workflow status' });
    }
  });
  app.post<{ Body: unknown }>('/api/query', async (req, reply) => {
    if (!can(req.user, 'query')) return forbidden(reply);
    const result = z.object({ prompt: z.string().trim().min(2).max(500) }).safeParse(req.body);
    return result.success
      ? repo.evidence(req.user, result.data.prompt)
      : reply.code(400).send({ error: 'Invalid query' });
  });
  app.post<{ Body: unknown }>('/api/query-plan', async (req, reply) => {
    if (!can(req.user, 'query')) return forbidden(reply);
    const parsed = z
      .object({
        prompt: z.string().trim().min(2).max(500),
        domain: z.enum(DOMAIN_SKILLS).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid question' });
    try {
      const provider = createQuestionQueryPlanProvider();
      const result = await provider.create(parsed.data.prompt, parsed.data.domain);
      if (
        !result.plan.entity &&
        !result.plan.attribute &&
        !result.plan.value &&
        !result.plan.effectiveDate &&
        !result.plan.modality &&
        !result.plan.documentIds?.length &&
        !result.plan.status
      )
        return reply.code(422).send({
          error:
            'Could not identify a searchable entity or attribute. Rephrase the question or select a suggested fact.',
        });
      const evidence = await repo.queryPlanEvidence(req.user, result.plan);
      return { plan: result.plan, warnings: result.warnings, ...evidence };
    } catch (error) {
      app.log.error(error);
      return reply.code(422).send({ error: 'Question query plan failed' });
    }
  });
  app.post<{ Body: unknown }>('/api/query-plan/suggestion', async (req, reply) => {
    if (!can(req.user, 'query')) return forbidden(reply);
    const parsed = z
      .object({
        documentId: z.string().trim().min(1).max(200),
        factId: z.string().trim().min(1).max(200),
      })
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Document and fact required' });
    const document = await scoped(req.user, parsed.data.documentId);
    if (!document) return missing(reply);
    const fact = (await repo.facts(document.id)).find((item) => item.id === parsed.data.factId);
    if (!fact) return missing(reply);
    const plan = {
      factId: fact.id,
      entity: fact.entity,
      attribute: fact.attribute,
      documentIds: [document.id],
      limit: 1,
    };
    const evidence = await repo.queryPlanEvidence(req.user, plan);
    if (!evidence.hits.length) return missing(reply);
    return { plan, warnings: [], ...evidence };
  });
  app.get('/api/findings', async (req) => {
    const ids = new Set((await visible(req.user)).map((d) => d.id));
    const findings = await repo.findings();
    const docs = await repo.documents();
    return findings
      .filter((f) => ids.has(f.documentA) && ids.has(f.documentB))
      .map((f) => ({
        ...f,
        nameA: docs.find((d) => d.id === f.documentA)?.name,
        nameB: docs.find((d) => d.id === f.documentB)?.name,
      }));
  });
  app.get('/api/declined-claims', async (req, reply) => {
    if (!can(req.user, 'read')) return forbidden(reply);
    const docs = await visible(req.user);
    const ids = new Set(docs.map((doc) => doc.id));
    const [facts, findings, decisions, requests] = await Promise.all([
      repo.facts(undefined, { includeDeclined: true }),
      repo.findings(),
      repo.claimDecisions(),
      repo.claimReconsiderations(),
    ]);
    const visibleFindings = new Map(
      findings
        .filter((finding) => ids.has(finding.documentA) && ids.has(finding.documentB))
        .map((finding) => [finding.id, finding]),
    );
    const declines = new Map<string, (typeof decisions)[number]>();
    for (const decision of decisions
      .filter((entry) => entry.approved && entry.claimDecision === 'declined')
      .sort((a, b) => (b.created || '').localeCompare(a.created || ''))) {
      if (
        decision.claimId &&
        decision.approved &&
        decision.claimDecision === 'declined' &&
        visibleFindings.get(decision.findingId)?.factB === decision.claimId &&
        !declines.has(decision.claimId)
      )
        declines.set(decision.claimId, decision);
    }
    const candidates = facts.filter(
      (fact) =>
        ids.has(fact.documentId) &&
        (fact.reviewStatus === 'declined' ||
          (fact.reviewStatus === 'accepted' && declines.has(fact.id))),
    );
    const sectionGroups = await Promise.all(
      [...new Set(candidates.map((fact) => fact.documentId))].map((id) => repo.sections(id)),
    );
    const sections = new Map(sectionGroups.flat().map((section) => [section.id, section]));
    const documents = new Map(docs.map((doc) => [doc.id, doc]));
    return candidates.map((fact) => {
      const decline = declines.get(fact.id);
      const section = sections.get(fact.sectionId);
      return {
        ...fact,
        documentName: documents.get(fact.documentId)?.name || 'Unknown document',
        sectionLocation: section?.location || 'Unknown source location',
        sectionText: section?.text,
        decline: decline
          ? {
              findingId: decline.findingId,
              actor: decline.actor,
              reason: decline.reason,
              created: decline.created,
            }
          : null,
        reconsiderations: requests
          .filter(
            (request) => request.claimId === fact.id && visibleFindings.has(request.findingId),
          )
          .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)),
        reconsiderationPending: !!fact.pendingReconsiderationId,
        pendingReconsiderationId: undefined,
      };
    });
  });
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/claims/:id/reconsider',
    async (req, reply) => {
      if (!can(req.user, 'propose')) return forbidden(reply);
      const parsed = z
        .object({
          findingId: z.string().trim().min(1),
          reason: z.string().trim().min(5).max(2000),
        })
        .safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Finding and reason required' });
      const finding = await repo.finding(parsed.data.findingId);
      if (
        !finding ||
        finding.factB !== req.params.id ||
        !(await scoped(req.user, finding.documentA)) ||
        !(await scoped(req.user, finding.documentB))
      )
        return missing(reply);
      try {
        const id = await repo.requestClaimReconsideration(
          req.params.id,
          finding.id,
          req.user.id,
          parsed.data.reason,
        );
        return { id, status: 'pending' };
      } catch (error) {
        app.log.error(error);
        return reply.code(409).send({ error: 'Claim cannot currently be reconsidered' });
      }
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/claim-reconsiderations/:id/decide',
    async (req, reply) => {
      if (!can(req.user, 'approve')) return forbidden(reply);
      const parsed = vote.safeParse(req.body);
      if (!parsed.success || parsed.data.reason.trim().length < 5)
        return reply.code(400).send({ error: 'Reason required' });
      const request = await repo.claimReconsideration(req.params.id);
      const finding = request && (await repo.finding(request.findingId));
      if (
        !request ||
        !finding ||
        finding.factB !== request.claimId ||
        !(await scoped(req.user, finding.documentA)) ||
        !(await scoped(req.user, finding.documentB))
      )
        return missing(reply);
      try {
        await repo.decideClaimReconsideration(
          request.id,
          req.user.id,
          parsed.data.approve,
          parsed.data.reason.trim(),
        );
        return { status: parsed.data.approve ? 'approved' : 'rejected' };
      } catch (error) {
        app.log.error(error);
        return reply.code(409).send({ error: 'Reconsideration cannot currently be decided' });
      }
    },
  );
  app.get<{ Params: { id: string } }>('/api/findings/:id/resolution', async (req, reply) => {
    const finding = await repo.finding(req.params.id);
    if (
      !finding ||
      !(await scoped(req.user, finding.documentA)) ||
      !(await scoped(req.user, finding.documentB))
    )
      return missing(reply);
    return (await repo.findingResolution(req.params.id)) || missing(reply);
  });
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/findings/:id/propose',
    async (req, reply) => {
      if (!can(req.user, 'propose')) return forbidden(reply);
      const finding = await repo.finding(req.params.id);
      if (
        !finding ||
        !(await scoped(req.user, finding.documentA)) ||
        !(await scoped(req.user, finding.documentB))
      )
        return missing(reply);
      const r = z
        .object({
          note: z.string().trim().min(5).max(2000),
          claimRecommendation: z.enum(['accept', 'decline']).optional(),
        })
        .safeParse(req.body);
      if (!r.success) return reply.code(400).send({ error: 'Reason required' });
      try {
        await repo.proposal(finding.id, req.user.id, r.data.note, r.data.claimRecommendation);
        return { status: 'proposed' };
      } catch {
        return reply.code(409).send({ error: 'Finding cannot currently be proposed' });
      }
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/findings/:id/decide',
    async (req, reply) => {
      if (!can(req.user, 'approve')) return forbidden(reply);
      const f = await repo.finding(req.params.id);
      if (!f || !(await scoped(req.user, f.documentA)) || !(await scoped(req.user, f.documentB)))
        return missing(reply);
      const r = vote.safeParse(req.body);
      if (!r.success) return reply.code(400).send({ error: 'Reason required' });
      try {
        await repo.decideFinding(f.id, req.user.id, r.data.approve, r.data.reason);
        return { status: r.data.approve ? 'resolved' : 'open' };
      } catch (error) {
        if (error instanceof Error && error.message === 'Claim has a pending reconsideration')
          return reply.code(409).send({
            error: 'Decide the pending claim reconsideration before changing this claim.',
          });
        return reply.code(409).send({ error: 'Finding cannot currently be decided' });
      }
    },
  );
  app.get('/api/workflows', async (req) => {
    const allowed = new Set((await visible(req.user)).map((d) => d.id));
    return (await workflows.list()).filter((w) => allowed.has(w.documentId));
  });
  app.get<{ Params: { id: string } }>('/api/workflows/:id', async (req, reply) =>
    !(await scoped(req.user, req.params.id))
      ? missing(reply)
      : (await workflows.get(req.params.id)) || missing(reply),
  );
  app.get<{ Params: { id: string } }>('/api/workflows/:id/review-context', async (req, reply) => {
    const document = await scoped(req.user, req.params.id);
    if (!document || !(await repo.workflow(document.id))) return missing(reply);
    const [facts, sections, allFindings, documents, warnings] = await Promise.all([
      repo.facts(document.id, { includeDeclined: true }),
      repo.sections(document.id),
      repo.findings(),
      repo.documents(),
      repo.processingWarnings(document.id),
    ]);
    const sectionById = new Map(sections.map((section) => [section.id, section]));
    const visibleIds = new Set(
      documents.filter((doc) => can(req.user, 'read', doc)).map((doc) => doc.id),
    );
    const related = allFindings.filter(
      (finding) => finding.documentA === document.id || finding.documentB === document.id,
    );
    const findings = await mapWithConcurrency(
      related.filter(
        (finding) => visibleIds.has(finding.documentA) && visibleIds.has(finding.documentB),
      ),
      4,
      async (finding) => ({
        id: finding.id,
        kind: finding.kind,
        status: finding.status,
        rationale: finding.rationale,
        resolution: (await repo.findingResolution(finding.id)) ?? null,
      }),
    );
    sections.sort((a, b) => a.location.localeCompare(b.location, undefined, { numeric: true }));
    return {
      document,
      sections: sections.map(({ id, location, text }) => ({ id, location, text })),
      facts: facts.map((fact) => ({
        ...fact,
        sectionLocation: sectionById.get(fact.sectionId)?.location ?? null,
        sectionText: sectionById.get(fact.sectionId)?.text ?? null,
      })),
      findings,
      acceptanceBlocked: related.some((finding) => finding.status !== 'resolved'),
      warnings,
    };
  });
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/workflows/:id/recommend',
    async (req, reply) => {
      if (!can(req.user, 'propose')) return forbidden(reply);
      if (!(await scoped(req.user, req.params.id))) return missing(reply);
      const r = recommendation.safeParse(req.body);
      if (!r.success) return reply.code(400).send({ error: 'Reason required' });
      try {
        return await workflows.recommend(req.params.id, { actor: req.user.id, ...r.data });
      } catch {
        return reply.code(409).send({ error: 'Cannot resume review; inspect workflow state' });
      }
    },
  );
  app.post<{ Params: { id: string }; Body: unknown }>(
    '/api/workflows/:id/approve',
    async (req, reply) => {
      if (!can(req.user, 'approve')) return forbidden(reply);
      if (!(await scoped(req.user, req.params.id))) return missing(reply);
      const r = vote.safeParse(req.body);
      if (!r.success) return reply.code(400).send({ error: 'Reason required' });
      try {
        return await workflows.approve(req.params.id, { actor: req.user.id, ...r.data });
      } catch (error) {
        if (
          error instanceof UnresolvedFindingsError ||
          error instanceof ReviewContextUnavailableError
        )
          return reply.code(409).send({ error: error.message });
        app.log.error(error);
        return reply
          .code(409)
          .send({ error: 'Cannot resume approval; inspect workflow and outstanding findings' });
      }
    },
  );
  app.post<{ Params: { id: string }; Querystring: { purpose?: string } }>(
    '/api/graph/:id/suggestions',
    async (req, reply) => {
      if (!can(req.user, 'query')) return forbidden(reply);
      if (!(await scoped(req.user, req.params.id))) return missing(reply);
      const url = process.env.FACTSTORE_LLM_URL;
      const model = process.env.FACTSTORE_LLM_MODEL;
      if (!url || !model)
        return reply
          .code(503)
          .send({ error: 'Configure local Ollama to enable graph suggestions.' });
      try {
        const graph = await repo.graphDocument(req.params.id);
        if (req.query.purpose === 'business') {
          const ids = new Set(
            graph.nodes.filter((node) => node.type === 'Assertion').map((node) => node.id),
          );
          const candidates = businessFactCandidates(await repo.facts(req.params.id)).filter(
            (candidate) => ids.has(candidate.nodeId),
          );
          const choices = await selectBusinessSuggestions(candidates, {
            url,
            model,
            apiKey: process.env.FACTSTORE_LLM_API_KEY,
            timeoutMs: Number(process.env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000),
          });
          return { suggestions: choices.map((choice) => choice.query), choices };
        }
        const suggestions = await suggestSearches(graphSuggestionCandidates(graph.nodes), {
          url,
          model,
          apiKey: process.env.FACTSTORE_LLM_API_KEY,
          timeoutMs: Number(process.env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000),
        });
        return { suggestions };
      } catch (error) {
        app.log.error(error);
        return reply.code(503).send({
          error:
            'Graph suggestions unavailable. Check the local Ollama endpoint and model, then retry.',
        });
      }
    },
  );
  app.post<{ Body: unknown }>('/api/search-suggestions', async (req, reply) => {
    if (!can(req.user, 'query')) return forbidden(reply);
    const parsed = z
      .discriminatedUnion('kind', [
        z.object({
          kind: z.literal('page-index'),
          documentId: z.string().min(1),
          purpose: z.literal('business').optional(),
        }),
        z.object({ kind: z.literal('source-sections'), documentId: z.string().min(1) }),
        z.object({
          kind: z.literal('overview'),
          documentId: z.string().min(1),
          domain: z.string().min(1).optional(),
          entityType: z.string().min(1).optional(),
          limit: z.number().int().min(1).max(3000).optional(),
          purpose: z.literal('business').optional(),
        }),
        z.object({ kind: z.literal('evidence'), purpose: z.literal('business').optional() }),
      ])
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid suggestion request' });
    const input = parsed.data;
    if (input.kind !== 'evidence' && !(await scoped(req.user, input.documentId)))
      return missing(reply);
    let candidates: string[];
    let businessCandidates: BusinessSuggestion[] | undefined;
    try {
      if (input.kind === 'page-index') {
        const entries = await repo.pageIndex(input.documentId);
        if (input.purpose === 'business') {
          const facts = await repo.facts(input.documentId);
          const factById = new Map(facts.map((fact) => [fact.id, fact]));
          const entriesBySection = new Map(entries.map((entry) => [entry.sectionId, entry]));
          businessCandidates = businessFactCandidates(facts).flatMap((choice) => {
            const fact = factById.get(choice.nodeId);
            const entry = fact && entriesBySection.get(fact.sectionId);
            if (!fact || !entry) return [];
            const query = `${fact.entity} ${fact.attribute.replaceAll('_', ' ')}`.trim();
            return query.length <= 200 && searchPageIndex([entry], query, '').length
              ? [{ ...choice, query }]
              : [];
          });
          businessCandidates.push(
            ...businessPageIndexTerms(entries).map((query, index) => ({
              label: query,
              query,
              nodeId: `page-index-term:${index}`,
            })),
          );
          businessCandidates = businessCandidates.slice(0, 80);
          candidates = businessCandidates.map((candidate) => candidate.label);
        } else {
          candidates = pageIndexSuggestionCandidates(entries);
        }
      } else if (input.kind === 'source-sections') {
        const [facts, sections] = await Promise.all([
          repo.facts(input.documentId),
          repo.sections(input.documentId),
        ]);
        businessCandidates = sourceSectionBusinessCandidates(facts, sections);
        candidates = businessCandidates.map((candidate) => candidate.label);
      } else if (input.kind === 'overview') {
        const graph = await repo.knowledgeOverview([input.documentId]);
        const options = {
          domain: input.domain,
          entityType: input.entityType,
        };
        if (input.purpose === 'business') {
          businessCandidates = businessSuggestionCandidates(
            filterKnowledgeOverview(graph, options),
          );
          candidates = businessCandidates.map((candidate) => candidate.label);
        } else {
          const bounded = boundKnowledgeOverview(graph, { ...options, limit: input.limit });
          candidates = graphSuggestionCandidates(bounded.nodes);
        }
      } else {
        const docs = await visible(req.user);
        const factGroups = [];
        for (const doc of docs) {
          const group = await repo.facts(doc.id);
          if (input.purpose === 'business') {
            const size = Math.min(group.length, 12);
            factGroups.push(
              Array.from(
                { length: size },
                (_, index) =>
                  group[size === 1 ? 0 : Math.round((index * (group.length - 1)) / (size - 1))],
              ),
            );
          } else {
            factGroups.push(group);
            if (factGroups.flat().length >= 80) break;
          }
        }
        const facts = factGroups.flat();
        if (input.purpose === 'business') {
          const byId = new Map(facts.map((fact) => [fact.id, fact]));
          businessCandidates = businessFactCandidates(facts).flatMap((candidate) => {
            const fact = byId.get(candidate.nodeId);
            if (!fact || !candidate.label.startsWith(`${fact.entity.trim()} · `)) return [];
            if (
              /^(?:approved|rejected|noted|agreed|reported|concluded|reviewed|discussed|resolved|met|increased|decreased|changed|improved|declined|moved|closed|undertook)\b/i.test(
                fact.attribute.trim(),
              ) ||
              /^(?:began|started|finished|completed|participated|attended)\b/i.test(
                fact.attribute.trim(),
              ) ||
              /^(?:role|position|title|location|name|address|postcode|city|chair)$/i.test(
                fact.attribute.trim(),
              ) ||
              /\d+(?:[.,]\d+)?\s*%/.test(fact.attribute)
            )
              return [];
            const query = `What does the document report about ${fact.attribute.replaceAll('_', ' ')} for ${fact.entity}?`;
            return query.length <= 200
              ? [
                  {
                    ...candidate,
                    label: query,
                    query,
                    documentId: fact.documentId,
                    rankingLabel: `${candidate.label} — ${query}`,
                  },
                ]
              : [];
          });
          const seen = new Set<string>();
          businessCandidates = businessCandidates.filter((candidate) => {
            const key = candidate.query.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          candidates = businessCandidates.map((candidate) => candidate.label);
        } else {
          candidates = evidenceSuggestionCandidates(facts);
        }
      }
    } catch (error) {
      app.log.error(error);
      return reply
        .code(503)
        .send({ error: 'Unable to load authorized data for search suggestions.' });
    }
    if (!candidates.length) return { suggestions: [] };
    const url = process.env.FACTSTORE_LLM_URL;
    const model = process.env.FACTSTORE_LLM_MODEL;
    if (!url || !model)
      return reply
        .code(503)
        .send({ error: 'Configure local Ollama to enable search suggestions.' });
    try {
      if (businessCandidates) {
        const choices = await selectBusinessSuggestions(businessCandidates, {
          url,
          model,
          apiKey: process.env.FACTSTORE_LLM_API_KEY,
          timeoutMs: Number(process.env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000),
        });
        return { suggestions: choices.map((choice) => choice.query), choices };
      }
      const selected = await suggestSearches(candidates, {
        url,
        model,
        apiKey: process.env.FACTSTORE_LLM_API_KEY,
        timeoutMs: Number(process.env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000),
      });
      return { suggestions: selected };
    } catch (error) {
      app.log.error(error);
      return reply.code(503).send({
        error:
          'Search suggestions unavailable. Check the local Ollama endpoint and model, then retry.',
      });
    }
  });
  app.get<{
    Querystring: {
      query?: string;
      start?: string;
      depth?: string;
      documentId?: string;
    };
  }>('/api/graph', async (req, reply) => {
    const docs = await visible(req.user);
    const selectedDocs = req.query.documentId
      ? docs.filter((document) => document.id === req.query.documentId)
      : docs;
    if (req.query.documentId && !selectedDocs.length) return missing(reply);
    const graphs = await Promise.all(selectedDocs.map((d) => repo.graphDocument(d.id)));
    const graph = mergeGraphs(graphs);
    const depth = Number(req.query.depth ?? 1);
    const safeDepth = Number.isFinite(depth) ? Math.max(0, Math.min(4, Math.trunc(depth))) : 1;
    return traverseGraph(graph, {
      query: req.query.query,
      startId: req.query.start,
      depth: safeDepth,
    });
  });
  app.get<{
    Querystring: {
      query?: string;
      start?: string;
      depth?: string;
      domain?: string;
      entityType?: string;
      limit?: string;
      documentId?: string;
    };
  }>('/api/knowledge-overview', async (req, reply) => {
    const docs = await visible(req.user);
    const selectedDocs = req.query.documentId
      ? docs.filter((document) => document.id === req.query.documentId)
      : docs;
    if (req.query.documentId && !selectedDocs.length) return missing(reply);
    const graph = await repo.knowledgeOverview(selectedDocs.map((document) => document.id));
    const depth = Number(req.query.depth ?? 2);
    const safeDepth = Number.isFinite(depth) ? Math.max(0, Math.min(4, Math.trunc(depth))) : 2;
    const filtered = filterKnowledgeOverview(graph, {
      domain: req.query.domain,
      entityType: req.query.entityType,
    });
    const traversed = traverseGraph(filtered, {
      query: req.query.query,
      startId: req.query.start,
      depth: safeDepth,
    });
    const query = req.query.query?.trim().toLowerCase();
    if (query || req.query.start) {
      const isSeed = (node: (typeof traversed.nodes)[number]) =>
        node.id === req.query.start ||
        (!!query && `${node.id} ${node.type} ${node.label ?? ''}`.toLowerCase().includes(query));
      traversed.nodes.sort((a, b) => Number(isSeed(b)) - Number(isSeed(a)));
    }
    return boundKnowledgeOverview(traversed, { limit: Number(req.query.limit ?? 750) });
  });
  app.get('/api/audit', async (req, reply) =>
    can(req.user, 'audit') ? repo.auditRows() : forbidden(reply),
  );
  app.addHook('onClose', async () => workflows.close());
  await app.ready();
  return app;
}
declare module 'fastify' {
  interface FastifyRequest {
    user: Principal;
    csrf: string;
  }
}
if ((process.env.FACTSTORE_AUTOSTART ?? process.env.HARROWGATE_AUTOSTART) !== 'no') {
  try {
    const config = readRuntimeConfig();
    applyRuntimeConfigToEnv(config);
    const repo = new KnowledgeRepository(
      config.arcade,
      undefined,
      undefined,
      undefined,
      config.conflictRules.length ? config.conflictRules : undefined,
      config.processing.mode,
      config.processing.demoMaxWindows,
    );
    await repo.initialize();
    const workflows = await WorkflowService.create(repo, config.langGraphPostgresUrl);
    const app = await build(repo, workflows);
    const port = Number(process.env.PORT || 8000);
    await app.listen({ port, host: '127.0.0.1' });
    console.log(`FactStore API listening locally on ${port}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
