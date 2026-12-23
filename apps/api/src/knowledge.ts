/** Typed ArcadeDB knowledge repository. No SQLite business state. */
import { createClient, basicAuth } from '@arcadedb/driver';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type {
  Principal,
  DocumentRecord,
  SectionRecord,
  FactRecord,
  FindingRecord,
  FindingResolution,
  WorkflowRecord,
  EvidenceHit,
  FindingKind,
  PageIndexEntry,
  PageIndexHit,
  GraphNode,
  GraphEdge,
  GraphProjection,
  EntityRecord,
  FeedbackRecord,
  ConflictRule,
  BootstrapRunRecord,
  BootstrapEventRecord,
  ClaimReconsideration,
  ClaimDecisionRecord,
} from './types.js';
import type { QueryPlanEvidenceHit } from './query-plan.js';
import type { QueryPlanExecutionResult } from './query-plan.js';
import type { QueryPlan } from './query-plan.js';
import { can } from './security.js';
import {
  createExtractionProvider,
  extractDemoSections,
  createPageIndexProvider,
  OpenAiCompatiblePageIndexProvider,
  DeterministicPageIndexProvider,
  HybridPageIndexProvider,
  type ExtractionProvider,
  type ExtractionCoverage,
  type PageIndexProvider,
} from './extraction.js';
import { traceWorkflowStep } from './processing-trace.js';
import type { UsageTotals } from './usage.js';
import type { DocumentEvaluationRecord } from './document-evaluation.js';
export type { UsageTotals } from './usage.js';
import {
  createEntityResolutionProvider,
  DeterministicEntityResolutionProvider,
  type EntityResolutionResult,
  type EntityResolutionProvider,
} from './entity-resolution.js';

// Container compatibility: types here are intentionally structural so transaction
// callbacks cannot accidentally use the non-transactional outer handle.
type QueryRequest = { language: 'sql'; command: string; params?: Record<string, unknown> };
type QueryResult = { result: Record<string, unknown>[]; truncated?: boolean };
type Runner = { command: (r: any) => Promise<any>; query: (r: any) => Promise<any> };
export interface ExtractionWarning {
  kind: 'extraction' | 'page_index';
  sectionId?: string;
  warnings: string[];
}
interface UsageScope {
  usage: UsageTotals;
  reported: boolean;
  parent?: UsageScope;
}

export function uniqueEntityResolutions(
  resolutions: EntityResolutionResult[],
): EntityResolutionResult[] {
  return [...new Map(resolutions.map((resolution) => [resolution.id, resolution])).values()];
}
const SQL = (command: string, params: Record<string, unknown> = {}): QueryRequest => ({
  language: 'sql',
  command,
  params,
});
const strip = (r: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith('@')));
const DOC = 'HGDocument',
  SEC = 'HGSection',
  FACT = 'HGFact',
  ENT = 'HGEntity',
  FIND = 'HGFinding',
  PAGE = 'HGPageIndex',
  FEEDBACK = 'HGFeedback';
const BOOTSTRAP_RUN = 'HGBootstrapRun',
  BOOTSTRAP_EVENT = 'HGBootstrapEvent';
const schema = [
  'CREATE VERTEX TYPE HGDocument IF NOT EXISTS',
  'CREATE VERTEX TYPE HGSection IF NOT EXISTS',
  'CREATE VERTEX TYPE HGFact IF NOT EXISTS',
  'CREATE VERTEX TYPE HGEntity IF NOT EXISTS',
  'CREATE VERTEX TYPE HGPageIndex IF NOT EXISTS',
  'CREATE VERTEX TYPE HGFinding IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGDecision IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGClaimReconsideration IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGDocumentEvaluation IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGAudit IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGWorkflow IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGFeedback IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGBootstrapRun IF NOT EXISTS',
  'CREATE DOCUMENT TYPE HGBootstrapEvent IF NOT EXISTS',
  'CREATE EDGE TYPE HGContains IF NOT EXISTS',
  'CREATE EDGE TYPE HGAsserts IF NOT EXISTS',
  'CREATE EDGE TYPE HGAbout IF NOT EXISTS',
  'CREATE EDGE TYPE HGContradicts IF NOT EXISTS',
  'CREATE EDGE TYPE HGResolves IF NOT EXISTS',
  'CREATE EDGE TYPE HGIndexes IF NOT EXISTS',
  'CREATE EDGE TYPE HGPageSummarizes IF NOT EXISTS',
  'CREATE PROPERTY HGDocument.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGSection.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFact.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFact.unit IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFact.jurisdiction IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFact.scope IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFact.version IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFact.reviewStatus IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFact.pendingReconsiderationId IF NOT EXISTS STRING',
  'CREATE PROPERTY HGClaimReconsideration.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGDocumentEvaluation.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFinding.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFinding.claimRecommendation IF NOT EXISTS STRING',
  'CREATE PROPERTY HGWorkflow.documentId IF NOT EXISTS STRING',
  'CREATE PROPERTY HGPageIndex.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.name IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.canonicalName IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.entityType IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.aliases IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.confidence IF NOT EXISTS DOUBLE',
  'CREATE PROPERTY HGEntity.resolutionMethod IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.model IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.promptVersion IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.createdAt IF NOT EXISTS STRING',
  'CREATE PROPERTY HGEntity.updatedAt IF NOT EXISTS STRING',
  'CREATE PROPERTY HGFeedback.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGBootstrapRun.id IF NOT EXISTS STRING',
  'CREATE PROPERTY HGBootstrapRun.documents IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.entities IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.facts IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.claims IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.conflicts IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.pendingConflicts IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.promptTokens IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.completionTokens IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.totalTokens IF NOT EXISTS INTEGER',
  'CREATE PROPERTY HGBootstrapRun.costUsd IF NOT EXISTS DOUBLE',
  'CREATE PROPERTY HGBootstrapEvent.id IF NOT EXISTS STRING',
  'CREATE INDEX IF NOT EXISTS ON HGDocument (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGSection (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGFact (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGClaimReconsideration (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGDocumentEvaluation (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGEntity (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGFinding (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGPageIndex (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGWorkflow (documentId) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGFeedback (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGBootstrapRun (id) UNIQUE',
  'CREATE INDEX IF NOT EXISTS ON HGBootstrapEvent (id) UNIQUE',
];

export function classifyConflict(
  a: FactRecord,
  b: FactRecord,
  rules: ConflictRule[] = defaultConflictRules,
): { kind: FindingKind; rationale: string } | null {
  if (a.entity !== b.entity || a.attribute !== b.attribute) return null;
  const conditions: Record<ConflictRule['condition'], boolean> = {
    same_document: a.documentId === b.documentId,
    same_value: a.value === b.value,
    different_effective_date:
      !!a.effectiveDate && !!b.effectiveDate && a.effectiveDate !== b.effectiveDate,
    unknown_modality: a.modality === 'unknown' || b.modality === 'unknown',
    same_modality: a.modality === b.modality,
    different_modality: a.modality !== b.modality,
    different_scope: (a.scope || a.jurisdiction || '') !== (b.scope || b.jurisdiction || ''),
  };
  const rule = [...rules]
    .sort((left, right) => left.priority - right.priority)
    .find((candidate) => conditions[candidate.condition]);
  if (!rule || rule.kind === null) return null;
  const rationales: Record<FindingKind, string> = {
    CONTRADICTION: 'Different values for the same entity, attribute and modality.',
    LEGITIMATE_UPDATE: 'Different effective dates; authority requires confirmation.',
    UNCERTAIN: 'Different values but unknown modality or scope; needs human review.',
    APPARENT_DIFFERENCE: 'Different modalities; not automatically a contradiction.',
    COMPLIANCE_GAP: 'A policy or contractual requirement is not met.',
  };
  return { kind: rule.kind, rationale: rationales[rule.kind] };
}

export const defaultConflictRules: ConflictRule[] = [
  { id: 'same-document', priority: 10, kind: null, condition: 'same_document' },
  { id: 'same-value', priority: 20, kind: null, condition: 'same_value' },
  {
    id: 'different-scope',
    priority: 30,
    kind: 'APPARENT_DIFFERENCE',
    condition: 'different_scope',
  },
  {
    id: 'different-effective-date',
    priority: 40,
    kind: 'LEGITIMATE_UPDATE',
    condition: 'different_effective_date',
  },
  { id: 'unknown-modality', priority: 50, kind: 'UNCERTAIN', condition: 'unknown_modality' },
  { id: 'same-modality', priority: 60, kind: 'CONTRADICTION', condition: 'same_modality' },
  {
    id: 'different-modality',
    priority: 70,
    kind: 'APPARENT_DIFFERENCE',
    condition: 'different_modality',
  },
];

export function buildPageIndex(
  sections: SectionRecord[],
  facts: FactRecord[],
  documentId: string,
): PageIndexEntry[] {
  return sections.map((section) => {
    const sectionFacts = facts.filter((fact) => fact.sectionId === section.id);
    const location = section.location || 'section';
    return {
      id: `${documentId}:${location}`,
      documentId,
      sectionId: section.id,
      location,
      title: location.replace(/^page:/i, 'Page ').replace(/^sheet:/i, 'Sheet '),
      summary: section.text.slice(0, 500),
      keywords: [...new Set(section.text.toLowerCase().match(/[a-z0-9]{2,}/g) || [])].slice(0, 10),
      hierarchy: [location.replace(/^page:/i, 'Page ').replace(/^sheet:/i, 'Sheet ')],
      text: section.text,
      textPreview: section.text.slice(0, 500),
      factIds: sectionFacts.map((fact) => fact.id),
      factCount: sectionFacts.length,
      extractionMethod: 'deterministic',
      confidence: 1,
      promptVersion: 'page-index-v1',
      createdAt: new Date().toISOString(),
    };
  });
}

export function buildKnowledgeOverview(
  documents: DocumentRecord[],
  sections: SectionRecord[],
  facts: FactRecord[],
  entities: EntityRecord[],
): GraphProjection {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  const addNode = (node: GraphNode) => {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  };
  const addEdge = (edge: GraphEdge) => {
    const key = `${edge.fromId}|${edge.type}|${edge.toId}`;
    if (!edges.has(key)) edges.set(key, edge);
  };
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));

  for (const document of documents) {
    const domainId = `domain:${document.domain}`;
    addNode({ id: domainId, type: 'Domain', label: document.domain });
    addNode({ id: document.id, type: 'Document', label: document.name });
    addEdge({ fromId: domainId, toId: document.id, type: 'DOMAIN_OF' });
  }

  for (const section of sections) {
    addNode({ id: section.id, type: 'Section', label: section.location });
    addEdge({ fromId: section.documentId, toId: section.id, type: 'CONTAINS' });
  }
  for (const fact of facts) {
    const document = documents.find((item) => item.id === fact.documentId);
    const claimId = `claim:${fact.id}`;
    const factId = `fact:${fact.id}`;
    const entityId = fact.entityId || fact.entity;
    const entity = entityById.get(entityId);
    const conceptId = `concept:${entityId}`;
    addNode({ id: claimId, type: 'Claim', label: fact.evidence.slice(0, 140) });
    addNode({
      id: factId,
      type: 'Fact',
      label: `${fact.attribute}: ${fact.value}`,
    });
    addNode({
      id: conceptId,
      type: 'Concept',
      label: entity?.canonicalName || entity?.name || fact.entity,
      entityType: entity?.entityType || fact.entityType,
    });
    addEdge({ fromId: fact.sectionId, toId: claimId, type: 'HAS_CLAIM' });
    addEdge({ fromId: claimId, toId: factId, type: 'NORMALIZES' });
    addEdge({ fromId: factId, toId: conceptId, type: 'ABOUT' });
    if (document) {
      addEdge({
        fromId: `domain:${document.domain}`,
        toId: conceptId,
        type: 'HAS_CONCEPT',
      });
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

export function filterKnowledgeOverview(
  graph: GraphProjection,
  options: {
    domain?: string;
    entityType?: string;
  },
): GraphProjection {
  let nodes = graph.nodes;
  if (options.domain) {
    const domainId = `domain:${options.domain}`;
    const allowed = new Set([domainId]);
    const children = new Map<string, string[]>();
    for (const edge of graph.edges) {
      const current = children.get(edge.fromId) || [];
      current.push(edge.toId);
      children.set(edge.fromId, current);
    }
    const queue = [domainId];
    for (let index = 0; index < queue.length; index++) {
      for (const child of children.get(queue[index]) || []) {
        if (!allowed.has(child)) {
          allowed.add(child);
          queue.push(child);
        }
      }
    }
    nodes = nodes.filter((node) => allowed.has(node.id));
  }
  if (options.entityType) {
    const entityIds = new Set(
      nodes
        .filter((node) => node.type === 'Concept' && node.entityType === options.entityType)
        .map((node) => node.id),
    );
    const allowed = new Set(entityIds);
    const ids = new Set(nodes.map((node) => node.id));
    const parents = new Map<string, string[]>();
    for (const edge of graph.edges) {
      if (!ids.has(edge.fromId) || !ids.has(edge.toId)) continue;
      const current = parents.get(edge.toId) || [];
      current.push(edge.fromId);
      parents.set(edge.toId, current);
    }
    const queue = [...entityIds];
    for (let index = 0; index < queue.length; index++) {
      for (const parent of parents.get(queue[index]) || []) {
        if (!allowed.has(parent)) {
          allowed.add(parent);
          queue.push(parent);
        }
      }
    }
    nodes = nodes.filter((node) => allowed.has(node.id));
  }
  const ids = new Set(nodes.map((node) => node.id));
  return {
    nodes,
    edges: graph.edges.filter((edge) => ids.has(edge.fromId) && ids.has(edge.toId)),
  };
}

export function boundKnowledgeOverview(
  graph: GraphProjection,
  options: {
    domain?: string;
    entityType?: string;
    limit?: number;
  },
): GraphProjection {
  const filtered = filterKnowledgeOverview(graph, options);
  const limit = Math.max(1, Math.min(3000, options.limit || 750));
  const nodes = filtered.nodes.slice(0, limit);
  const ids = new Set(nodes.map((node) => node.id));
  return {
    nodes,
    edges: filtered.edges.filter((edge) => ids.has(edge.fromId) && ids.has(edge.toId)),
  };
}

export function searchPageIndex(
  entries: PageIndexEntry[],
  query: string,
  filename: string,
): PageIndexHit[] {
  const terms = [...new Set(query.toLowerCase().match(/[a-z0-9]{2,}/g) || [])];
  if (!terms.length) return [];
  return entries
    .map((entry) => {
      const haystack =
        `${entry.location} ${entry.title} ${entry.summary} ${entry.keywords.join(' ')} ${entry.hierarchy.join(' ')} ${entry.text}`.toLowerCase();
      const score = terms.reduce((total, term) => total + (haystack.includes(term) ? 1 : 0), 0);
      return { ...entry, filename, score };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.location.localeCompare(b.location));
}

export function mergeGraphs(graphs: GraphProjection[]): GraphProjection {
  const nodes = new Map<string, GraphNode>(),
    edges = new Map<string, GraphEdge>();
  for (const graph of graphs) {
    for (const node of graph.nodes) if (!nodes.has(node.id)) nodes.set(node.id, node);
    for (const edge of graph.edges) {
      const key = `${edge.fromId}|${edge.type}|${edge.toId}`;
      if (!edges.has(key)) edges.set(key, edge);
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

export function traverseGraph(
  graph: GraphProjection,
  options: { startId?: string; query?: string; depth?: number },
): GraphProjection {
  const depth = Math.max(0, Math.min(4, options.depth ?? 1));
  const query = options.query?.trim().toLowerCase();
  const seeds = new Set(
    graph.nodes
      .filter((node) => {
        if (options.startId && node.id === options.startId) return true;
        if (query)
          return `${node.id} ${node.type} ${node.label ?? ''}`.toLowerCase().includes(query);
        return false;
      })
      .map((node) => node.id),
  );
  if (!options.startId && !query) return graph;
  if (!seeds.size) return { nodes: [], edges: [] };
  const visited = new Set(seeds),
    frontier = new Set(seeds);
  for (let level = 0; level < depth; level++) {
    const next = new Set<string>();
    for (const edge of graph.edges) {
      if (frontier.has(edge.fromId) && !visited.has(edge.toId)) {
        visited.add(edge.toId);
        next.add(edge.toId);
      }
      if (frontier.has(edge.toId) && !visited.has(edge.fromId)) {
        visited.add(edge.fromId);
        next.add(edge.fromId);
      }
    }
    frontier.clear();
    for (const id of next) frontier.add(id);
    if (!frontier.size) break;
  }
  return {
    nodes: graph.nodes.filter((node) => visited.has(node.id)),
    edges: graph.edges.filter((edge) => visited.has(edge.fromId) && visited.has(edge.toId)),
  };
}

export class KnowledgeRepository {
  private readonly db: any;
  private readonly extractionProvider: ExtractionProvider;
  private readonly pageIndexProvider: PageIndexProvider;
  private readonly entityResolutionProvider: EntityResolutionProvider;
  private readonly conflictRules: ConflictRule[];
  private readonly processingMode?: 'demo' | 'full';
  private readonly batchDemoExtraction: boolean;
  private readonly demoMaxWindows: 12 | 36;
  private readonly extractionModel?: string;
  private usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  private readonly usageScope = new AsyncLocalStorage<UsageScope>();
  private transactionQueue: Promise<void> = Promise.resolve();
  constructor(
    config: { url: string; database: string; username: string; password: string },
    extractionProvider?: ExtractionProvider,
    pageIndexProvider?: PageIndexProvider,
    entityResolutionProvider?: EntityResolutionProvider,
    conflictRules?: ConflictRule[],
    processingMode?: 'demo' | 'full',
    demoMaxWindows: 12 | 36 = 12,
  ) {
    const client = createClient({
      baseUrl: config.url,
      auth: basicAuth(config.username, config.password),
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(12000) }),
    });
    this.db = client.db(config.database);
    this.processingMode = processingMode;
    this.demoMaxWindows = demoMaxWindows;
    this.batchDemoExtraction = processingMode === 'demo' && !extractionProvider;
    this.extractionProvider =
      extractionProvider ??
      createExtractionProvider(
        process.env,
        processingMode === 'demo' ? { maxFacts: 10, llmOnly: true } : undefined,
      );
    this.extractionModel =
      !extractionProvider && this.extractionProvider.providerType !== 'deterministic'
        ? process.env.FACTSTORE_LLM_MODEL
        : undefined;
    this.pageIndexProvider =
      pageIndexProvider ??
      (processingMode === 'demo' && process.env.FACTSTORE_LLM_URL && process.env.FACTSTORE_LLM_MODEL
        ? new HybridPageIndexProvider(
            new DeterministicPageIndexProvider(),
            new OpenAiCompatiblePageIndexProvider({
              url: process.env.FACTSTORE_LLM_URL || '',
              model: process.env.FACTSTORE_LLM_MODEL || '',
              apiKey: process.env.FACTSTORE_LLM_API_KEY,
              timeoutMs: Number(process.env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000),
            }),
          )
        : processingMode === 'demo'
          ? new DeterministicPageIndexProvider()
          : createPageIndexProvider());
    this.entityResolutionProvider =
      entityResolutionProvider ??
      (processingMode === 'demo'
        ? new DeterministicEntityResolutionProvider()
        : createEntityResolutionProvider());
    this.conflictRules = conflictRules ?? defaultConflictRules;
  }
  private async query<T>(
    runner: Runner,
    command: string,
    params: Record<string, unknown> = {},
  ): Promise<T[]> {
    const result = await runner.query(SQL(command, params));
    if (result.truncated)
      throw new Error('ArcadeDB query was truncated; narrow the query before using results');
    return (result.result || []).map((r: Record<string, unknown>) => strip(r) as T);
  }
  private async command(runner: Runner, command: string, params: Record<string, unknown> = {}) {
    return runner.command(SQL(command, params));
  }
  private async record(runner: Runner, type: string, payload: object) {
    // CONTENT JSON is documented for CREATE VERTEX and INSERT. Input is strictly JSON encoded;
    // never interpolate user-provided SQL identifiers or free-form SQL.
    const verb = [DOC, SEC, FACT, ENT, FIND, PAGE].includes(type)
      ? `CREATE VERTEX ${type}`
      : `INSERT INTO ${type}`;
    await this.command(runner, `${verb} CONTENT ${JSON.stringify(payload)}`);
  }
  private async edge(
    runner: Runner,
    type: string,
    sourceType: string,
    sourceId: string,
    targetType: string,
    targetId: string,
  ) {
    await this.command(
      runner,
      `CREATE EDGE ${type} FROM (SELECT FROM ${sourceType} WHERE id = :source) TO (SELECT FROM ${targetType} WHERE id = :target) IF NOT EXISTS`,
      { source: sourceId, target: targetId },
    );
  }
  async initialize() {
    for (const statement of schema) await this.command(this.db, statement);
  }
  async health() {
    await this.query(this.db, 'SELECT FROM HGDocument LIMIT 1');
    return true;
  }
  usageTotals() {
    return { ...this.usage };
  }
  async withUsageScope<T>(
    run: () => Promise<T>,
    capture?: (usage: UsageTotals | null) => void,
  ): Promise<{ value: T; usage: UsageTotals }> {
    const usage: UsageTotals = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    const scope: UsageScope = { usage, reported: false, parent: this.usageScope.getStore() };
    try {
      const value = await this.usageScope.run(scope, run);
      return { value, usage };
    } finally {
      capture?.(scope.reported ? { ...usage } : null);
    }
  }
  private async captureUsage<T>(
    run: () => Promise<T>,
    capture: (usage: UsageTotals | null) => void,
  ): Promise<T> {
    return (await this.withUsageScope(run, capture)).value;
  }
  recordUsage(usage?: { promptTokens: number; completionTokens: number; totalTokens: number }) {
    if (!usage) return;
    this.usage.promptTokens += usage.promptTokens;
    this.usage.completionTokens += usage.completionTokens;
    this.usage.totalTokens += usage.totalTokens;
    for (let scoped = this.usageScope.getStore(); scoped; scoped = scoped.parent) {
      scoped.reported = true;
      scoped.usage.promptTokens += usage.promptTokens;
      scoped.usage.completionTokens += usage.completionTokens;
      scoped.usage.totalTokens += usage.totalTokens;
    }
  }
  async transaction<T>(f: (tx: Runner) => Promise<T>): Promise<T> {
    const previous = this.transactionQueue;
    let release!: () => void;
    this.transactionQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await this.db.transaction(async (tx: Runner) => f(tx));
    } finally {
      release();
    }
  }
  async documents(): Promise<DocumentRecord[]> {
    return this.query(this.db, 'SELECT FROM HGDocument');
  }
  async document(id: string): Promise<DocumentRecord | undefined> {
    return (
      await this.query<DocumentRecord>(this.db, 'SELECT FROM HGDocument WHERE id = :id', { id })
    )[0];
  }
  async sections(id: string): Promise<SectionRecord[]> {
    return this.query(this.db, 'SELECT FROM HGSection WHERE documentId = :id', { id });
  }
  async pageIndex(documentId: string): Promise<PageIndexEntry[]> {
    return this.query<PageIndexEntry>(
      this.db,
      'SELECT FROM HGPageIndex WHERE documentId = :id ORDER BY location',
      { id: documentId },
    );
  }
  async searchPageIndex(documentIds: string[], query: string): Promise<PageIndexHit[]> {
    const hits: PageIndexHit[] = [];
    for (const documentId of documentIds) {
      const doc = await this.document(documentId);
      if (!doc) continue;
      hits.push(...searchPageIndex(await this.pageIndex(documentId), query, doc.name));
    }
    return hits.sort(
      (a, b) =>
        b.score - a.score ||
        a.filename.localeCompare(b.filename) ||
        a.location.localeCompare(b.location),
    );
  }
  async facts(id?: string, options?: { includeDeclined?: boolean }): Promise<FactRecord[]> {
    const facts = id
      ? await this.query<FactRecord>(this.db, 'SELECT FROM HGFact WHERE documentId = :id', { id })
      : await this.query<FactRecord>(this.db, 'SELECT FROM HGFact');
    return options?.includeDeclined
      ? facts
      : facts.filter((fact) => fact.reviewStatus !== 'declined');
  }
  async entities(): Promise<EntityRecord[]> {
    return this.query<EntityRecord>(this.db, 'SELECT FROM HGEntity');
  }
  async findings(): Promise<FindingRecord[]> {
    return this.query(this.db, 'SELECT FROM HGFinding');
  }
  async claimDecisions(): Promise<ClaimDecisionRecord[]> {
    return this.query(this.db, 'SELECT FROM HGDecision');
  }
  async documentEvaluations(documentId: string): Promise<DocumentEvaluationRecord[]> {
    return this.query(
      this.db,
      'SELECT FROM HGDocumentEvaluation WHERE documentId = :id ORDER BY created',
      { id: documentId },
    );
  }
  async saveDocumentEvaluation(record: DocumentEvaluationRecord) {
    await this.transaction(async (tx) => {
      await this.record(tx, 'HGDocumentEvaluation', record);
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor: record.proposedBy,
        action: 'evaluation.proposed',
        target: record.documentId,
        details: { evaluationId: record.id },
        created: record.created,
      });
    });
  }
  async decideDocumentEvaluation(
    id: string,
    documentId: string,
    actor: string,
    approve: boolean,
    reason: string,
  ) {
    await this.transaction(async (tx) => {
      const current = (
        await this.query<DocumentEvaluationRecord>(
          tx,
          'SELECT FROM HGDocumentEvaluation WHERE id = :id AND documentId = :documentId',
          { id, documentId },
        )
      )[0];
      if (!current || current.status !== 'pending')
        throw new Error('Evaluation unavailable for approval');
      if (current.proposedBy === actor) throw new Error('Independent approver required');
      const decidedAt = new Date().toISOString();
      await this.command(
        tx,
        'UPDATE HGDocumentEvaluation SET status = :status, decidedBy = :actor, decidedAt = :decidedAt, reason = :reason WHERE id = :id AND status = :before',
        {
          id,
          status: approve ? 'approved' : 'rejected',
          actor,
          decidedAt,
          reason,
          before: 'pending',
        },
      );
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor,
        action: 'evaluation.decided',
        target: documentId,
        details: { evaluationId: id, approved: approve },
        created: decidedAt,
      });
    });
  }
  async claimReconsiderations(): Promise<ClaimReconsideration[]> {
    return this.query(this.db, 'SELECT FROM HGClaimReconsideration');
  }
  async claimReconsideration(id: string): Promise<ClaimReconsideration | undefined> {
    return (
      await this.query<ClaimReconsideration>(
        this.db,
        'SELECT FROM HGClaimReconsideration WHERE id = :id',
        { id },
      )
    )[0];
  }
  async finding(id: string): Promise<FindingRecord | undefined> {
    return (
      await this.query<FindingRecord>(this.db, 'SELECT FROM HGFinding WHERE id = :id', { id })
    )[0];
  }
  async findingResolution(id: string): Promise<FindingResolution | undefined> {
    const finding = await this.finding(id);
    if (!finding) return undefined;
    const [factA, factB, documentA, documentB, decision] = await Promise.all([
      this.query<FactRecord>(this.db, 'SELECT FROM HGFact WHERE id = :id', {
        id: finding.factA,
      }).then((rows) => rows[0]),
      this.query<FactRecord>(this.db, 'SELECT FROM HGFact WHERE id = :id', {
        id: finding.factB,
      }).then((rows) => rows[0]),
      this.document(finding.documentA),
      this.document(finding.documentB),
      this.query<{
        actor: string;
        approved: boolean;
        reason: string;
        created: string;
        claimDecision?: 'accepted' | 'declined';
      }>(this.db, 'SELECT FROM HGDecision WHERE findingId = :id ORDER BY created DESC', {
        id,
      }).then((rows) => rows[0]),
    ]);
    if (!factA || !factB || !documentA || !documentB) return undefined;
    const [sectionA, sectionB] = await Promise.all([
      this.query<SectionRecord>(this.db, 'SELECT FROM HGSection WHERE id = :id', {
        id: factA.sectionId,
      }).then((rows) => rows[0]),
      this.query<SectionRecord>(this.db, 'SELECT FROM HGSection WHERE id = :id', {
        id: factB.sectionId,
      }).then((rows) => rows[0]),
    ]);
    const claim = (fact: FactRecord, document: DocumentRecord, section?: SectionRecord) => ({
      documentId: fact.documentId,
      documentName: document.name,
      sectionId: fact.sectionId,
      sectionLocation: section?.location || 'Unknown source location',
      sectionText: section?.text,
      entity: fact.entity,
      attribute: fact.attribute,
      value: fact.value,
      evidence: fact.evidence,
      modality: fact.modality,
      effectiveDate: fact.effectiveDate,
      unit: fact.unit,
      jurisdiction: fact.jurisdiction,
      scope: fact.scope,
      extractionMethod: fact.extractionMethod,
      confidence: fact.confidence,
      version: fact.version,
      entityType: fact.entityType,
      entityResolutionMethod: fact.entityResolutionMethod,
      entityConfidence: fact.entityConfidence,
      reviewStatus: fact.reviewStatus,
    });
    return {
      id: finding.id,
      kind: finding.kind,
      status: finding.status,
      rationale: finding.rationale,
      claimA: claim(factA, documentA, sectionA),
      claimB: claim(factB, documentB, sectionB),
      review: {
        actor: finding.proposedBy,
        note: finding.notes,
        status: finding.status !== 'open' && finding.proposedBy ? 'proposed' : 'pending',
        recommendation: finding.claimRecommendation ?? null,
      },
      approval: {
        actor: finding.status === 'proposed' ? null : decision?.actor || finding.decidedBy,
        approved: finding.status === 'proposed' ? null : (decision?.approved ?? null),
        reason: finding.status === 'proposed' ? '' : decision?.reason || '',
        status:
          finding.status === 'proposed' || !decision
            ? 'pending'
            : decision.approved
              ? 'approved'
              : 'rejected',
        claimDecision:
          finding.status === 'resolved' && decision?.approved
            ? (decision.claimDecision ?? null)
            : null,
      },
    };
  }
  async workflow(id: string) {
    return (
      await this.query<WorkflowRecord>(this.db, 'SELECT FROM HGWorkflow WHERE documentId = :id', {
        id,
      })
    )[0];
  }
  async workflows() {
    return this.query<WorkflowRecord>(this.db, 'SELECT FROM HGWorkflow');
  }
  async audit(actor: string, action: string, target: string, details: object = {}) {
    await this.record(this.db, 'HGAudit', {
      id: randomUUID(),
      actor,
      action,
      target,
      details,
      created: new Date().toISOString(),
    });
  }
  async auditRows() {
    return this.query(this.db, 'SELECT FROM HGAudit');
  }
  async documentActivity(documentId: string) {
    const records = await this.query<{
      id: string;
      action: string;
      actor: string;
      details: Record<string, unknown>;
      created: string;
    }>(this.db, 'SELECT FROM HGAudit WHERE target = :id ORDER BY created', { id: documentId });
    const allowed = new Set([
      'document.uploaded',
      'workflow.activity',
      'workflow.coverage',
      'workflow.page_index_summary',
      'workflow.started',
      'workflow.review_submitted',
      'workflow.review',
      'workflow.approval_submitted',
      'workflow.approval',
      'document.finalized',
    ]);
    return records.filter((record) => allowed.has(record.action));
  }
  async processingWarnings(documentId: string): Promise<ExtractionWarning[]> {
    const [audit, bootstrap] = await Promise.all([
      this.query<{ details: unknown }>(
        this.db,
        'SELECT FROM HGAudit WHERE target = :id AND action = :action ORDER BY created',
        { id: documentId, action: 'workflow.processing_warning' },
      ),
      this.query<{ message: string; details: unknown }>(
        this.db,
        'SELECT FROM HGBootstrapEvent WHERE details.documentId = :id AND (message = :extraction OR message = :pageIndex) ORDER BY createdAt',
        {
          id: documentId,
          extraction: 'Extraction guardrail warning',
          pageIndex: 'PageIndex guardrail warning',
        },
      ),
    ]);
    const parseWarning = (record: { details: unknown; kind?: string }): ExtractionWarning => {
      const details = record.details;
      if (!details || typeof details !== 'object')
        throw new Error('Invalid stored processing warning');
      const fields = details as Record<string, unknown>;
      const kind = record.kind ?? fields.kind;
      if (
        (kind !== 'extraction' && kind !== 'page_index') ||
        !Array.isArray(fields.warnings) ||
        !fields.warnings.every((warning) => typeof warning === 'string') ||
        (fields.sectionId != null && typeof fields.sectionId !== 'string')
      )
        throw new Error('Invalid stored processing warning');
      return {
        kind,
        sectionId: typeof fields.sectionId === 'string' ? fields.sectionId : undefined,
        warnings: fields.warnings,
      };
    };
    const warnings = audit.map((row) => parseWarning({ details: row.details }));
    const auditCounts = new Map<string, number>();
    for (const warning of warnings) {
      const key = JSON.stringify(warning);
      auditCounts.set(key, (auditCounts.get(key) ?? 0) + 1);
    }
    for (const row of bootstrap) {
      const warning = parseWarning({
        details: row.details,
        kind: row.message === 'Extraction guardrail warning' ? 'extraction' : 'page_index',
      });
      const key = JSON.stringify(warning);
      const matches = auditCounts.get(key) ?? 0;
      if (matches) auditCounts.set(key, matches - 1);
      else warnings.push(warning);
    }
    return warnings;
  }
  async saveFeedback(feedback: FeedbackRecord) {
    await this.transaction(async (tx) => {
      await this.record(tx, FEEDBACK, feedback);
    });
  }
  async feedbackRows() {
    return this.query<FeedbackRecord>(this.db, 'SELECT FROM HGFeedback ORDER BY createdAt DESC');
  }
  async saveBootstrapRun(run: BootstrapRunRecord) {
    await this.record(this.db, BOOTSTRAP_RUN, run);
  }
  async updateBootstrapRun(run: BootstrapRunRecord) {
    await this.command(
      this.db,
      'UPDATE HGBootstrapRun SET phase = :phase, requested = :requested, supported = :supported, ingested = :ingested, failed = :failed, documents = :documents, entities = :entities, facts = :facts, claims = :claims, conflicts = :conflicts, pendingConflicts = :pendingConflicts, promptTokens = :promptTokens, completionTokens = :completionTokens, totalTokens = :totalTokens, costUsd = :costUsd, updatedAt = :updatedAt, completedAt = :completedAt, error = :error WHERE id = :id',
      {
        id: run.id,
        phase: run.phase,
        requested: run.requested,
        supported: run.supported,
        ingested: run.ingested,
        failed: run.failed,
        documents: run.documents ?? null,
        entities: run.entities ?? null,
        facts: run.facts ?? null,
        claims: run.claims ?? null,
        conflicts: run.conflicts ?? null,
        pendingConflicts: run.pendingConflicts ?? null,
        promptTokens: run.promptTokens ?? null,
        completionTokens: run.completionTokens ?? null,
        totalTokens: run.totalTokens ?? null,
        costUsd: run.costUsd ?? null,
        updatedAt: run.updatedAt,
        completedAt: run.completedAt ?? null,
        error: run.error ?? null,
      },
    );
  }
  async saveBootstrapEvent(event: BootstrapEventRecord) {
    await this.record(this.db, BOOTSTRAP_EVENT, event);
  }
  async bootstrapRun(id: string) {
    return (
      await this.query<BootstrapRunRecord>(this.db, 'SELECT FROM HGBootstrapRun WHERE id = :id', {
        id,
      })
    )[0];
  }
  async bootstrapEvents(id: string) {
    return this.query<BootstrapEventRecord>(
      this.db,
      'SELECT FROM HGBootstrapEvent WHERE runId = :id ORDER BY createdAt',
      { id },
    );
  }
  async saveUpload(
    doc: DocumentRecord,
    sections: SectionRecord[],
    parsing?: { startedAt: string; durationMs: number },
  ) {
    await this.transaction(async (tx) => {
      const duplicate = (
        await this.query<DocumentRecord>(
          tx,
          'SELECT FROM HGDocument WHERE sha256 = :digest AND status <> :rejected',
          { digest: doc.sha256, rejected: 'rejected' },
        )
      )[0];
      if (duplicate) throw new Error('Duplicate active source document');
      await this.record(tx, DOC, doc);
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor: doc.uploader,
        action: 'document.uploaded',
        target: doc.id,
        details: { name: doc.name, sha256: doc.sha256, ...(parsing ? { parsing } : {}) },
        created: new Date().toISOString(),
      });
      for (const section of sections) {
        await this.record(tx, SEC, section);
        await this.edge(tx, 'HGContains', DOC, doc.id, SEC, section.id);
      }
    });
  }
  async extract(
    documentId: string,
    onWarning?: (warning: ExtractionWarning) => void | Promise<void>,
  ) {
    const existing = await this.facts(documentId, { includeDeclined: true });
    if (existing.length) {
      await traceWorkflowStep(this, documentId, 'reuseFacts', async () => existing.length);
      await this.reindexPageIndex(documentId);
      return existing.length;
    }
    const [doc, sections, existingPageEntries] = await Promise.all([
      this.document(documentId),
      this.sections(documentId),
      this.pageIndex(documentId),
    ]);
    if (!doc) throw new Error('Unknown document');
    const created: FactRecord[] = [];
    const pageEntries: PageIndexEntry[] = [];
    const existingPageMap = new Map(existingPageEntries.map((entry) => [entry.id, entry]));
    const pageIndexTargets = sections.filter(
      (section) => !existingPageMap.has(`${documentId}:${section.id}`),
    );
    const reportExtractionWarning = async (warnings: string[], sectionId?: string) => {
      await onWarning?.({ kind: 'extraction', sectionId, warnings });
      console.warn(
        JSON.stringify({ event: 'extraction_warning', documentId, sectionId, warnings }),
      );
    };
    await traceWorkflowStep(
      this,
      documentId,
      'factExtraction',
      async () => {
        let coverage: ExtractionCoverage;
        if (this.batchDemoExtraction) {
          const extraction = await extractDemoSections(
            sections,
            this.extractionProvider,
            doc.domain,
            {
              maxWindows: this.demoMaxWindows,
            },
          );
          this.recordUsage(extraction.usage);
          for (const warning of extraction.warnings)
            await reportExtractionWarning(warning.warnings, warning.sectionId);
          for (const { sectionId, claim } of extraction.claims)
            created.push({ id: randomUUID(), documentId, sectionId, ...claim });
          coverage = extraction.coverage;
        } else {
          const covered: ExtractionCoverage['sections'] = [];
          for (const section of sections) {
            const extraction = await this.extractionProvider.extract(section.text, doc.domain);
            this.recordUsage(extraction.usage);
            if (extraction.warnings.length)
              await reportExtractionWarning(extraction.warnings, section.id);
            for (const claim of extraction.claims)
              created.push({ id: randomUUID(), documentId, sectionId: section.id, ...claim });
            if (section.text.trim()) {
              const provider = this.extractionProvider.providerType;
              const success =
                extraction.llmStatus !== 'failed' &&
                (provider === 'llm' ||
                  (provider === 'hybrid' && extraction.llmStatus === 'succeeded'));
              const status = success
                ? 'full'
                : provider === 'deterministic' || extraction.llmStatus === 'failed'
                  ? 'none'
                  : 'unknown';
              covered.push({
                sectionId: section.id,
                totalCharacters: section.text.length,
                coveredCharacters: success ? section.text.length : 0,
                status,
              });
            }
          }
          coverage = {
            sections: covered,
            totalWindows: null,
            attemptedWindows: null,
            successfulWindows: null,
            ruleBased: this.extractionProvider.providerType
              ? this.extractionProvider.providerType !== 'llm'
              : null,
          };
        }
        await this.audit('system', 'workflow.coverage', documentId, coverage);
        return created.length;
      },
      {
        provider: this.extractionProvider.providerType ?? 'unknown',
        ...(this.extractionModel
          ? { model: this.extractionModel, promptVersion: `extraction-${doc.domain}-v1` }
          : {}),
        mode: this.processingMode ?? 'unknown',
      },
      this.captureUsage.bind(this),
    );
    if (pageIndexTargets.length) {
      await traceWorkflowStep(
        this,
        documentId,
        'pageIndex',
        async () => {
          const llmPageIndexIds = new Set(
            pageIndexTargets
              .filter((section) => section.text.trim().length >= 80)
              .slice(0, 50)
              .map((section) => section.id),
          );
          const deterministicPageIndex = new DeterministicPageIndexProvider();
          const pageResults: Array<
            | { section: SectionRecord; page: Awaited<ReturnType<PageIndexProvider['summarize']>> }
            | { section: SectionRecord; error: unknown }
          > = [];
          for (let offset = 0; offset < pageIndexTargets.length; offset += 4) {
            const batch = pageIndexTargets.slice(offset, offset + 4);
            const batchResults = await Promise.all(
              batch.map(async (section) => {
                try {
                  const provider =
                    this.processingMode === 'demo' && !llmPageIndexIds.has(section.id)
                      ? deterministicPageIndex
                      : this.pageIndexProvider;
                  const page = await provider.summarize(section.text, section.location);
                  this.recordUsage(page.usage);
                  return { section, page };
                } catch (error) {
                  return { section, error };
                }
              }),
            );
            pageResults.push(...batchResults);
          }
          for (const result of pageResults) {
            if ('error' in result) {
              console.warn(
                JSON.stringify({
                  event: 'page_index_warning',
                  documentId,
                  sectionId: result.section.id,
                  warnings: [
                    `PageIndex LLM unavailable: ${result.error instanceof Error ? result.error.message : String(result.error)}`,
                  ],
                }),
              );
              await onWarning?.({
                kind: 'page_index',
                sectionId: result.section.id,
                warnings: [
                  `PageIndex LLM unavailable: ${result.error instanceof Error ? result.error.message : String(result.error)}`,
                ],
              });
              continue;
            }
            const { section, page } = result;
            if (page.warnings.length) {
              await onWarning?.({
                kind: 'page_index',
                sectionId: section.id,
                warnings: page.warnings,
              });
              console.warn(
                JSON.stringify({
                  event: 'page_index_warning',
                  documentId,
                  sectionId: section.id,
                  warnings: page.warnings,
                }),
              );
            }
            pageEntries.push({
              id: `${documentId}:${section.id}`,
              documentId,
              sectionId: section.id,
              location: section.location,
              title: page.summary.title,
              summary: page.summary.summary,
              keywords: page.summary.keywords,
              hierarchy: page.summary.hierarchy,
              text: section.text,
              textPreview: section.text.slice(0, 500),
              factIds: [],
              factCount: 0,
              extractionMethod: page.method,
              confidence: page.summary.confidence,
              model: process.env.FACTSTORE_LLM_MODEL,
              promptVersion: 'page-index-v1',
              createdAt: new Date().toISOString(),
            });
          }
          await this.audit('system', 'workflow.page_index_summary', documentId, {
            llm: pageEntries.filter((entry) => entry.extractionMethod === 'llm').length,
            deterministic: pageEntries.filter((entry) => entry.extractionMethod === 'deterministic')
              .length,
            failed: pageResults.filter((result) => 'error' in result).length,
            fallback: pageResults.filter(
              (result) => 'page' in result && result.page.fallback === 'llm_unavailable',
            ).length,
          });
          return pageEntries.length;
        },
        { provider: this.pageIndexProvider.providerType ?? 'unknown' },
        this.captureUsage.bind(this),
      );
    }
    const { existingEntities, resolutions } = await traceWorkflowStep(
      this,
      documentId,
      'entityResolution',
      async () => {
        const existingEntities = await this.query<EntityRecord>(this.db, 'SELECT FROM HGEntity');
        const resolutions = await this.entityResolutionProvider.resolve(
          created.map((fact) => ({
            mention: fact.entity,
            evidence: fact.evidence,
            domain: doc.domain,
          })),
          existingEntities,
          (usage) => this.recordUsage(usage),
        );
        if (resolutions.length !== created.length)
          throw new Error('Entity resolution did not return every extracted claim');
        return { existingEntities, resolutions };
      },
      { provider: this.entityResolutionProvider.providerType ?? 'unknown' },
      this.captureUsage.bind(this),
    );
    const uniqueEntities = uniqueEntityResolutions(resolutions);
    const existingEntityMap = new Map(existingEntities.map((entity) => [entity.id, entity]));
    await traceWorkflowStep(this, documentId, 'persist', () =>
      this.transaction(async (tx) => {
        for (const resolution of uniqueEntities) {
          const existing = existingEntityMap.get(resolution.id);
          const now = new Date().toISOString();
          const entity: EntityRecord = {
            id: resolution.id,
            name: resolution.canonicalName,
            canonicalName: resolution.canonicalName,
            entityType: resolution.entityType,
            aliases: JSON.stringify(resolution.aliases),
            confidence: resolution.confidence,
            resolutionMethod: resolution.method,
            model: process.env.FACTSTORE_LLM_MODEL,
            promptVersion: 'entity-resolution-v1',
            createdAt: existing?.createdAt || now,
            updatedAt: now,
          };
          if (!existing) await this.record(tx, ENT, entity);
          else {
            await this.command(
              tx,
              'UPDATE HGEntity SET canonicalName = :canonicalName, entityType = :entityType, aliases = :aliases, confidence = :confidence, resolutionMethod = :resolutionMethod, model = :model, promptVersion = :promptVersion, updatedAt = :updatedAt WHERE id = :id',
              {
                id: entity.id,
                canonicalName: entity.canonicalName,
                entityType: entity.entityType,
                aliases: entity.aliases,
                confidence: entity.confidence,
                resolutionMethod: entity.resolutionMethod,
                model: entity.model,
                promptVersion: entity.promptVersion,
                updatedAt: entity.updatedAt,
              },
            );
          }
        }
        for (const [index, fact] of created.entries()) {
          const resolution = resolutions[index];
          fact.entityId = resolution.id;
          fact.entityType = resolution.entityType;
          fact.entityResolutionMethod = resolution.method;
          fact.entityConfidence = resolution.confidence;
          await this.record(tx, FACT, fact);
          await this.edge(tx, 'HGAsserts', SEC, fact.sectionId, FACT, fact.id);
          await this.edge(tx, 'HGAbout', FACT, fact.id, ENT, resolution.id);
        }
        for (const entry of pageEntries) {
          entry.factIds = created
            .filter((fact) => fact.sectionId === entry.sectionId)
            .map((fact) => fact.id);
          entry.factCount = entry.factIds.length;
          await this.record(tx, PAGE, entry);
          await this.edge(tx, 'HGIndexes', DOC, documentId, PAGE, entry.id);
          await this.edge(tx, 'HGPageSummarizes', PAGE, entry.id, SEC, entry.sectionId);
        }
        for (const entry of existingPageEntries) {
          const factIds = created
            .filter((fact) => fact.sectionId === entry.sectionId)
            .map((fact) => fact.id);
          await this.command(
            tx,
            'UPDATE HGPageIndex SET factIds = :factIds, factCount = :factCount WHERE id = :id',
            { id: entry.id, factIds: JSON.stringify(factIds), factCount: factIds.length },
          );
        }
      }),
    );
    return created.length;
  }
  async reindexPageIndex(documentId: string): Promise<number> {
    return traceWorkflowStep(
      this,
      documentId,
      'pageIndex',
      async () => {
        const [sections, facts, existing] = await Promise.all([
          this.sections(documentId),
          this.facts(documentId),
          this.pageIndex(documentId),
        ]);
        const existingIds = new Set(existing.map((entry) => entry.id));
        const entries: PageIndexEntry[] = [];
        for (const section of sections) {
          const id = `${documentId}:${section.id}`;
          if (existingIds.has(id)) continue;
          const page = await this.pageIndexProvider.summarize(section.text, section.location);
          this.recordUsage(page.usage);
          if (page.warnings.length)
            console.warn(
              JSON.stringify({
                event: 'page_index_warning',
                documentId,
                sectionId: section.id,
                warnings: page.warnings,
              }),
            );
          const factIds = facts
            .filter((fact) => fact.sectionId === section.id)
            .map((fact) => fact.id);
          entries.push({
            id,
            documentId,
            sectionId: section.id,
            location: section.location,
            title: page.summary.title,
            summary: page.summary.summary,
            keywords: page.summary.keywords,
            hierarchy: page.summary.hierarchy,
            text: section.text,
            textPreview: section.text.slice(0, 500),
            factIds,
            factCount: factIds.length,
            extractionMethod: page.method,
            confidence: page.summary.confidence,
            model: process.env.FACTSTORE_LLM_MODEL,
            promptVersion: 'page-index-v1',
            createdAt: new Date().toISOString(),
          });
        }
        if (entries.length)
          await this.transaction(async (tx) => {
            for (const entry of entries) {
              await this.record(tx, PAGE, entry);
              await this.edge(tx, 'HGIndexes', DOC, documentId, PAGE, entry.id);
              await this.edge(tx, 'HGPageSummarizes', PAGE, entry.id, SEC, entry.sectionId);
            }
          });
        return entries.length;
      },
      { provider: this.pageIndexProvider.providerType ?? 'unknown' },
      this.captureUsage.bind(this),
    );
  }
  async countCandidates(documentId: string) {
    const doc = await this.document(documentId);
    if (!doc) throw new Error('Unknown document');
    let count = 0;
    for (const fact of await this.facts(documentId)) {
      const peers = await this.query<FactRecord>(
        this.db,
        'SELECT FROM HGFact WHERE entity = :entity AND attribute = :attr AND documentId <> :documentId',
        { entity: fact.entity, attr: fact.attribute, documentId },
      );
      for (const peer of peers) {
        if (peer.reviewStatus === 'declined') continue;
        const prior = await this.document(peer.documentId);
        if (
          prior &&
          prior.status !== 'rejected' &&
          prior.department === doc.department &&
          prior.classification === doc.classification
        )
          count++;
      }
    }
    return count;
  }
  async verify(documentId: string) {
    const doc = await this.document(documentId);
    if (!doc) throw Error('Unknown document');
    let created = 0;
    for (const fact of await this.facts(documentId)) {
      const others = await this.query<FactRecord>(
        this.db,
        'SELECT FROM HGFact WHERE entity = :entity AND attribute = :attr AND documentId <> :docId',
        { entity: fact.entity, attr: fact.attribute, docId: documentId },
      );
      for (const priorFact of others) {
        if (priorFact.reviewStatus === 'declined') continue;
        const priorDoc = await this.document(priorFact.documentId);
        if (
          !priorDoc ||
          priorDoc.status === 'rejected' ||
          priorDoc.department !== doc.department ||
          priorDoc.classification !== doc.classification
        )
          continue;
        const assessment = classifyConflict(priorFact, fact, this.conflictRules);
        if (!assessment) continue;
        const ident = `${priorFact.id}:${fact.id}`;
        const matching = await this.query<FindingRecord>(
          this.db,
          'SELECT FROM HGFinding WHERE pairKey = :pairKey',
          { pairKey: ident },
        );
        if (matching.length) continue;
        const finding: FindingRecord = {
          id: randomUUID(),
          documentA: priorFact.documentId,
          documentB: documentId,
          factA: priorFact.id,
          factB: fact.id,
          kind: assessment.kind,
          rationale: assessment.rationale,
          status: 'open',
          proposedBy: null,
          decidedBy: null,
          notes: '',
        };
        await this.transaction(async (tx) => {
          await this.record(tx, FIND, { ...finding, pairKey: ident });
          await this.edge(tx, 'HGContradicts', FACT, fact.id, FACT, priorFact.id);
        });
        created++;
      }
    }
    return created;
  }
  async graphDocument(documentId: string) {
    // Read the *native ArcadeDB edges*, not a separately maintained SQLite projection.
    const sections = await this.query<SectionRecord>(
      this.db,
      "SELECT expand(out('HGContains')) FROM HGDocument WHERE id = :id",
      { id: documentId },
    );
    const facts = (
      await this.query<FactRecord>(
        this.db,
        "SELECT expand(out('HGAsserts')) FROM HGSection WHERE documentId = :id",
        { id: documentId },
      )
    ).filter((fact) => fact.reviewStatus !== 'declined');
    const activeEntities = new Set(
      facts.flatMap((fact) => [
        fact.entityId,
        fact.entity.toLowerCase().replace(/[^a-z0-9]/g, '_'),
      ]),
    );
    const entities = (
      await this.query<{ id: string; name: string }>(
        this.db,
        "SELECT expand(out('HGAbout')) FROM HGFact WHERE documentId = :id",
        { id: documentId },
      )
    ).filter((entity) => activeEntities.has(entity.id));
    const declinedSections = new Set(
      (await this.facts(documentId, { includeDeclined: true }))
        .filter((fact) => fact.reviewStatus === 'declined')
        .map((fact) => fact.sectionId),
    );
    const pageIndex = (await this.pageIndex(documentId)).filter(
      (entry) => !declinedSections.has(entry.sectionId),
    );
    const contains: GraphEdge[] = sections.map((s) => ({
      fromId: documentId,
      toId: s.id,
      type: 'CONTAINS',
    }));
    const asserts: GraphEdge[] = facts.map((f) => ({
      fromId: f.sectionId,
      toId: f.id,
      type: 'ASSERTS',
    }));
    const about: GraphEdge[] = facts.map((f) => ({
      fromId: f.id,
      toId: f.entity.toLowerCase().replace(/[^a-z0-9]/g, '_'),
      type: 'ABOUT',
    }));
    const edges: GraphEdge[] = [...contains, ...asserts, ...about];
    const pageEdges: GraphEdge[] = pageIndex.flatMap((entry) => [
      { fromId: documentId, toId: entry.id, type: 'INDEXES' },
      { fromId: entry.id, toId: entry.sectionId, type: 'SUMMARIZES' },
    ]);
    edges.push(...pageEdges);
    const contradictionNodes: GraphNode[] = [];
    for (const fact of facts) {
      const contradictions = await this.query<FactRecord>(
        this.db,
        "SELECT expand(out('HGContradicts')) FROM HGFact WHERE id = :id",
        { id: fact.id },
      );
      for (const prior of contradictions) {
        if (prior.reviewStatus === 'declined') continue;
        edges.push({ fromId: fact.id, toId: prior.id, type: 'CONTRADICTS' });
        contradictionNodes.push({ id: prior.id, type: 'Assertion', label: prior.attribute });
      }
    }
    const documentNode: GraphNode = { id: documentId, type: 'Document', label: documentId };
    const sectionNodes: GraphNode[] = sections.map((s) => ({
      id: s.id,
      type: 'Section',
      label: s.location,
    }));
    const factNodes: GraphNode[] = facts.map((f) => ({
      id: f.id,
      type: 'Assertion',
      label: f.attribute,
    }));
    const entityNodes: GraphNode[] = entities.map((e) => ({
      id: e.id,
      type: 'Entity',
      label: e.name,
    }));
    const pageNodes: GraphNode[] = pageIndex.map((entry) => ({
      id: entry.id,
      type: 'PageIndex',
      label: entry.title,
    }));
    const nodes: GraphNode[] = [
      documentNode,
      ...sectionNodes,
      ...factNodes,
      ...entityNodes,
      ...contradictionNodes,
      ...pageNodes,
    ];
    return {
      nodes: nodes.filter((n, i) => nodes.findIndex((other) => other.id === n.id) === i),
      edges,
    };
  }
  async knowledgeOverview(documentIds: string[]): Promise<GraphProjection> {
    const documents = (await this.documents()).filter((document) =>
      documentIds.includes(document.id),
    );
    const sections = (
      await Promise.all(documents.map((document) => this.sections(document.id)))
    ).flat();
    const facts = (await Promise.all(documents.map((document) => this.facts(document.id)))).flat();
    const entities = await this.entities();
    return buildKnowledgeOverview(documents, sections, facts, entities);
  }
  async evidence(
    user: Principal,
    question: string,
  ): Promise<{ answer: string; hits: EvidenceHit[]; total: number; warnings: string[] }> {
    const words = [...new Set(question.toLowerCase().match(/[a-z0-9]{2,}/g) || [])].filter(
      (w) => w.length >= 2,
    );
    const scoped = (await this.documents()).filter(
      (d) => d.status === 'accepted' && can(user, 'read', d),
    );
    const hits: EvidenceHit[] = [];
    let omittedSections = 0;
    for (const d of scoped) {
      const allFacts = await this.facts(d.id, { includeDeclined: true });
      for (const section of await this.sections(d.id)) {
        const declinedEvidence = new Set(
          allFacts
            .filter((fact) => fact.sectionId === section.id && fact.reviewStatus === 'declined')
            .map((fact) => fact.evidence),
        );
        let searchable = section.text;
        let unredactable = false;
        for (const evidence of declinedEvidence) {
          if (!evidence || !searchable.includes(evidence)) {
            unredactable = true;
            break;
          }
          searchable = searchable.replaceAll(evidence, '[declined claim omitted]');
        }
        if (unredactable) {
          omittedSections++;
          continue;
        }
        const score = words.filter((w) => searchable.toLowerCase().includes(w)).length;
        if (score)
          hits.push({
            documentId: d.id,
            filename: d.name,
            location: section.location,
            snippet: searchable.slice(0, 1500),
            score,
            source: 'section',
          });
      }
      for (const fact of allFacts.filter((fact) => fact.reviewStatus !== 'declined')) {
        const score = words.filter((w) =>
          (fact.attribute + ' ' + fact.value + ' ' + fact.evidence).toLowerCase().includes(w),
        ).length;
        if (score)
          hits.push({
            documentId: d.id,
            filename: d.name,
            location: `fact:${fact.id}`,
            snippet: fact.evidence,
            score: score + 1,
            source: 'fact',
          });
      }
    }
    hits.sort((a, b) => b.score - a.score);
    return {
      answer: 'Evidence results only; do not treat this as a generated authoritative answer.',
      hits: hits.slice(0, 12),
      total: hits.length,
      warnings: omittedSections
        ? [
            `Omitted ${omittedSections} source section(s) because declined claim evidence could not be redacted. Original source text remains available in the Document map.`,
          ]
        : [],
    };
  }
  async queryPlanEvidence(user: Principal, plan: QueryPlan): Promise<QueryPlanExecutionResult> {
    const scoped = (await this.documents()).filter(
      (document) =>
        can(user, 'read', document) &&
        (!plan.status || document.status === plan.status) &&
        (!plan.documentIds || plan.documentIds.includes(document.id)),
    );
    const hits: QueryPlanEvidenceHit[] = [];
    for (const document of scoped) {
      for (const fact of await this.facts(document.id)) {
        if (plan.factId && fact.id !== plan.factId) continue;
        if (plan.entity && fact.entity.toLowerCase() !== plan.entity.toLowerCase()) continue;
        if (plan.attribute && fact.attribute.toLowerCase() !== plan.attribute.toLowerCase())
          continue;
        if (plan.value && fact.value.toLowerCase() !== plan.value.toLowerCase()) continue;
        if (
          plan.effectiveDate &&
          fact.effectiveDate &&
          !fact.effectiveDate.includes(plan.effectiveDate)
        )
          continue;
        if (plan.modality && fact.modality.toLowerCase() !== plan.modality.toLowerCase()) continue;
        hits.push({
          documentId: document.id,
          filename: document.name,
          location: `fact:${fact.id}`,
          snippet: fact.evidence,
          score: 100,
          source: 'fact',
          plan: {
            entity: plan.entity,
            attribute: plan.attribute,
            effectiveDate: plan.effectiveDate,
            jurisdiction: plan.jurisdiction,
            modality: plan.modality,
          },
        });
      }
    }
    hits.sort((a, b) => b.score - a.score);
    const limited = hits.slice(0, plan.limit);
    return {
      answer:
        limited.length > 0
          ? 'Typed query plan matched source-grounded facts.'
          : 'No source-grounded facts matched the typed query plan.',
      hits: limited,
      total: hits.length,
    };
  }
  async proposal(
    findingId: string,
    actor: string,
    note: string,
    claimRecommendation?: 'accept' | 'decline',
  ) {
    await this.transaction(async (tx) => {
      const finding = (
        await this.query<FindingRecord>(tx, 'SELECT FROM HGFinding WHERE id = :id', {
          id: findingId,
        })
      )[0];
      if (!finding || finding.status !== 'open') throw Error('Finding unavailable for review');
      await this.command(
        tx,
        'UPDATE HGFinding SET status = :status, proposedBy = :actor, notes = :note, claimRecommendation = :recommendation WHERE id = :id AND status = :before',
        {
          status: 'proposed',
          actor,
          note,
          recommendation: claimRecommendation ?? null,
          id: findingId,
          before: 'open',
        },
      );
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor,
        action: 'finding.proposed',
        target: findingId,
        details: { note, claimRecommendation: claimRecommendation ?? null, claimId: finding.factB },
      });
    });
  }
  async decideFinding(findingId: string, actor: string, approve: boolean, reason: string) {
    await this.transaction(async (tx) => {
      const finding = (
        await this.query<FindingRecord>(tx, 'SELECT FROM HGFinding WHERE id = :id', {
          id: findingId,
        })
      )[0];
      if (!finding || finding.status !== 'proposed')
        throw Error('Finding unavailable for approval');
      if (finding.proposedBy === actor) throw Error('Two-person approval required');
      if (
        finding.claimRecommendation != null &&
        finding.claimRecommendation !== 'accept' &&
        finding.claimRecommendation !== 'decline'
      )
        throw Error('Invalid claim recommendation');
      const claimDecision =
        approve && finding.claimRecommendation
          ? finding.claimRecommendation === 'accept'
            ? 'accepted'
            : 'declined'
          : null;
      if (claimDecision) {
        const fact = (
          await this.query<FactRecord>(tx, 'SELECT FROM HGFact WHERE id = :id', {
            id: finding.factB,
          })
        )[0];
        if (!fact || fact.documentId !== finding.documentB)
          throw Error('Incoming claim unavailable');
        if (fact.pendingReconsiderationId) throw Error('Claim has a pending reconsideration');
        await this.command(tx, 'UPDATE HGFact SET reviewStatus = :status WHERE id = :id', {
          id: fact.id,
          status: claimDecision,
        });
      }
      await this.command(
        tx,
        'UPDATE HGFinding SET status = :status, decidedBy = :actor WHERE id = :id AND status = :before',
        { status: approve ? 'resolved' : 'open', actor, id: findingId, before: 'proposed' },
      );
      await this.record(tx, 'HGDecision', {
        id: randomUUID(),
        findingId,
        actor,
        approved: approve,
        reason,
        claimId: claimDecision ? finding.factB : null,
        claimDecision,
        created: new Date().toISOString(),
      });
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor,
        action: 'finding.decided',
        target: findingId,
        details: {
          approved: approve,
          reason,
          claimId: claimDecision ? finding.factB : null,
          claimDecision,
        },
      });
    });
  }
  async requestClaimReconsideration(
    claimId: string,
    findingId: string,
    actor: string,
    reason: string,
  ) {
    const id = randomUUID();
    await this.transaction(async (tx) => {
      const fact = (
        await this.query<FactRecord>(tx, 'SELECT FROM HGFact WHERE id = :id', { id: claimId })
      )[0];
      const finding = (
        await this.query<FindingRecord>(tx, 'SELECT FROM HGFinding WHERE id = :id', {
          id: findingId,
        })
      )[0];
      if (!fact || fact.reviewStatus !== 'declined' || fact.pendingReconsiderationId)
        throw Error('Claim is not available for reconsideration');
      if (!finding || finding.factB !== fact.id || finding.documentB !== fact.documentId)
        throw Error('Finding does not match claim');
      const decisions = await this.query<ClaimDecisionRecord>(
        tx,
        'SELECT FROM HGDecision WHERE findingId = :id ORDER BY created DESC',
        { id: findingId },
      );
      if (
        !decisions.some(
          (decision) =>
            decision.approved &&
            decision.claimId === claimId &&
            decision.claimDecision === 'declined',
        )
      )
        throw Error('Decline decision unavailable');
      const requestedAt = new Date().toISOString();
      await this.command(
        tx,
        'UPDATE HGFact SET pendingReconsiderationId = :requestId WHERE id = :id',
        {
          requestId: id,
          id: claimId,
        },
      );
      await this.record(tx, 'HGClaimReconsideration', {
        id,
        claimId,
        findingId,
        requestedBy: actor,
        requestReason: reason,
        requestedAt,
        status: 'pending',
      });
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor,
        action: 'claim.reconsideration_requested',
        target: claimId,
        details: { reconsiderationId: id, findingId, reason },
        created: requestedAt,
      });
    });
    return id;
  }
  async decideClaimReconsideration(id: string, actor: string, approve: boolean, reason: string) {
    await this.transaction(async (tx) => {
      const request = (
        await this.query<ClaimReconsideration>(
          tx,
          'SELECT FROM HGClaimReconsideration WHERE id = :id',
          { id },
        )
      )[0];
      if (!request || request.status !== 'pending') throw Error('Reconsideration unavailable');
      if (request.requestedBy === actor) throw Error('Two-person approval required');
      const fact = (
        await this.query<FactRecord>(tx, 'SELECT FROM HGFact WHERE id = :id', {
          id: request.claimId,
        })
      )[0];
      if (!fact || fact.reviewStatus !== 'declined' || fact.pendingReconsiderationId !== id)
        throw Error('Claim is no longer available for reconsideration');
      const decidedAt = new Date().toISOString();
      await this.command(
        tx,
        'UPDATE HGFact SET reviewStatus = :status, pendingReconsiderationId = null WHERE id = :id',
        { id: fact.id, status: approve ? 'accepted' : 'declined' },
      );
      await this.command(
        tx,
        'UPDATE HGClaimReconsideration SET status = :status, decidedBy = :actor, decisionReason = :reason, decidedAt = :decidedAt WHERE id = :id AND status = :before',
        {
          id,
          status: approve ? 'approved' : 'rejected',
          actor,
          reason,
          decidedAt,
          before: 'pending',
        },
      );
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor,
        action: 'claim.reconsideration_decided',
        target: fact.id,
        details: {
          reconsiderationId: id,
          findingId: request.findingId,
          approved: approve,
          reason,
          claimDecision: approve ? 'accepted' : 'declined',
        },
        created: decidedAt,
      });
    });
  }
  async unresolved(documentId: string) {
    return (await this.findings()).filter(
      (f) => (f.documentA === documentId || f.documentB === documentId) && f.status !== 'resolved',
    ).length;
  }
  async finalize(documentId: string, actor: string, accept: boolean, reason: string) {
    await this.transaction(async (tx) => {
      const doc = (
        await this.query<DocumentRecord>(tx, 'SELECT FROM HGDocument WHERE id = :id', {
          id: documentId,
        })
      )[0];
      if (!doc) throw Error('Document unavailable');
      const status = accept ? 'accepted' : 'rejected';
      if (doc.status === status) return;
      if (doc.status !== 'pending') throw Error('Document already decided');
      if (accept && (await this.unresolved(documentId)))
        throw Error('Unresolved discrepancy findings block acceptance');
      await this.command(
        tx,
        'UPDATE HGDocument SET status = :status WHERE id = :id AND status = :before',
        { status, id: documentId, before: 'pending' },
      );
      await this.record(tx, 'HGDecision', {
        id: randomUUID(),
        documentId,
        actor,
        approved: accept,
        reason,
        created: new Date().toISOString(),
      });
      await this.record(tx, 'HGAudit', {
        id: randomUUID(),
        actor,
        action: 'document.finalized',
        target: documentId,
        details: { status, reason },
        created: new Date().toISOString(),
      });
    });
  }
  async importLegacyFact(fact: FactRecord) {
    // Legacy imports are idempotent on fact ID, never reinterpret evidence.
    if (
      (await this.facts(fact.documentId, { includeDeclined: true })).some((f) => f.id === fact.id)
    )
      return;
    await this.transaction(async (tx) => {
      await this.record(tx, FACT, fact);
      await this.edge(tx, 'HGAsserts', SEC, fact.sectionId, FACT, fact.id);
      const entityKey = fact.entity.toLowerCase().replace(/[^a-z0-9]/g, '_');
      if (!(await this.query(tx, 'SELECT FROM HGEntity WHERE id=:id', { id: entityKey })).length)
        await this.record(tx, ENT, { id: entityKey, name: fact.entity });
      await this.edge(tx, 'HGAbout', FACT, fact.id, ENT, entityKey);
    });
  }
  async importLegacyFinding(finding: FindingRecord) {
    if (await this.finding(finding.id)) return;
    await this.transaction(async (tx) => {
      await this.record(tx, FIND, finding);
      await this.edge(tx, 'HGContradicts', FACT, finding.factB, FACT, finding.factA);
    });
  }
  async stageWorkflow(record: WorkflowRecord) {
    await this.transaction(async (tx) => {
      if (
        (
          await this.query(tx, 'SELECT FROM HGWorkflow WHERE documentId = :id', {
            id: record.documentId,
          })
        ).length
      )
        throw Error('Workflow already exists');
      await this.record(tx, 'HGWorkflow', record);
    });
  }
  async transitionWorkflow(
    documentId: string,
    expected: string,
    next: string,
    updates: Record<string, unknown> = {},
  ) {
    const existing = await this.workflow(documentId);
    if (!existing || existing.stage !== expected)
      throw Error('Workflow stage mismatch / concurrent submission');
    // All update field names originate in this constant allowlist.
    const set = ['stage = :stage', 'updatedAt = :time'];
    const params: Record<string, unknown> = {
      id: documentId,
      prior: expected,
      stage: next,
      time: new Date().toISOString(),
    };
    for (const key of ['reviewer', 'approver'] as const)
      if (Object.prototype.hasOwnProperty.call(updates, key)) {
        set.push(`${key} = :${key}`);
        params[key] = updates[key];
      }
    await this.command(
      this.db,
      `UPDATE HGWorkflow SET ${set.join(', ')} WHERE documentId = :id AND stage = :prior`,
      params,
    );
  }
}
