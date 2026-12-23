import * as z from 'zod';
import type { DomainSkillName, EntityRecord } from './types.js';
import { selectDomainSkill } from './domain-skills.js';
import { tokenUsage, type UsageTotals } from './usage.js';

export interface EntityResolutionCandidate {
  mention: string;
  evidence: string;
  domain: DomainSkillName;
  entityType?: string;
}
export interface EntityResolutionResult {
  id: string;
  canonicalName: string;
  entityType: string;
  aliases: string[];
  confidence: number;
  method: 'deterministic' | 'embedding' | 'llm' | 'hybrid';
}
export interface EntityResolutionProvider {
  providerType?: 'deterministic' | 'embedding' | 'llm' | 'hybrid';
  resolve(
    candidates: EntityResolutionCandidate[],
    existingEntities: EntityRecord[],
    onUsage?: (usage: UsageTotals) => void,
  ): Promise<EntityResolutionResult[]>;
}

export interface EntityResolutionConfig {
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export interface HuggingFaceEntityResolutionConfig {
  model: string;
  threshold?: number;
  embedder?: (texts: string[]) => Promise<number[][]>;
}

const normalizeName = (value: string) =>
  value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
const entityId = (name: string) =>
  normalizeName(name)
    .replace(/[^a-z0-9]/g, '_')
    .replace(/^_+|_+$/g, '');
const parseAliases = (aliases?: string[] | string): string[] => {
  if (Array.isArray(aliases)) return aliases;
  if (!aliases) return [];
  try {
    const parsed = JSON.parse(aliases);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : [];
  } catch {
    return [];
  }
};

const llmResolution = z.strictObject({
  candidateIndex: z.number().int().min(0),
  matchedEntityId: z.string().trim().min(1).nullable().optional(),
  canonicalName: z.string().trim().min(1).max(200),
  entityType: z.string().trim().min(1).max(100),
  aliases: z.array(z.string().trim().min(1).max(200)).max(20),
  confidence: z.number().min(0).max(1),
});
const llmResponse = z.strictObject({ resolutions: z.array(llmResolution).max(100) });

export class DeterministicEntityResolutionProvider implements EntityResolutionProvider {
  readonly providerType = 'deterministic' as const;
  async resolve(
    candidates: EntityResolutionCandidate[],
    existingEntities: EntityRecord[],
  ): Promise<EntityResolutionResult[]> {
    return candidates.map((candidate) => {
      const normalized = normalizeName(candidate.mention);
      const existing = existingEntities.find((entity) =>
        [entity.canonicalName, entity.name, ...parseAliases(entity.aliases)].some(
          (value) => value && normalizeName(value) === normalized,
        ),
      );
      const canonicalName = existing?.canonicalName || candidate.mention.trim();
      const entityType = candidate.entityType || selectDomainSkill(candidate.domain).entityTypes[0];
      return {
        id: existing?.id || entityId(canonicalName),
        canonicalName,
        entityType: existing?.entityType || entityType,
        aliases: parseAliases(existing?.aliases).length
          ? parseAliases(existing?.aliases)
          : [candidate.mention],
        confidence: existing ? 1 : 0.8,
        method: 'deterministic',
      };
    });
  }
}

const cosineSimilarity = (left: number[], right: number[]) => {
  if (!left.length || left.length !== right.length) return 0;
  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index++) {
    dot += left[index] * right[index];
    leftMagnitude += left[index] ** 2;
    rightMagnitude += right[index] ** 2;
  }
  if (!leftMagnitude || !rightMagnitude) return 0;
  return dot / Math.sqrt(leftMagnitude * rightMagnitude);
};

const vectorFromOutput = (output: unknown): number[] => {
  if (!Array.isArray(output)) throw new Error('Hugging Face embedding output was not an array');
  const first = output[0];
  const values = Array.isArray(first) ? first : output;
  return values.map((value) => {
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error('Hugging Face embedding contained a non-numeric value');
    return value;
  });
};

export class HuggingFaceEntityResolutionProvider implements EntityResolutionProvider {
  readonly providerType = 'embedding' as const;
  private readonly threshold: number;
  private readonly embedder?: (texts: string[]) => Promise<number[][]>;
  private extractorPromise?: Promise<(texts: string[]) => Promise<number[][]>>;
  constructor(private readonly config: HuggingFaceEntityResolutionConfig) {
    this.threshold = config.threshold ?? 0.82;
    this.embedder = config.embedder;
  }
  private async extractor(): Promise<(texts: string[]) => Promise<number[][]>> {
    if (this.embedder) return this.embedder;
    if (!this.extractorPromise) {
      this.extractorPromise = import('@huggingface/transformers').then(async ({ pipeline }) => {
        const extractor = await pipeline('feature-extraction', this.config.model);
        return async (texts: string[]) => {
          const tensor = await extractor(texts, { pooling: 'mean', normalize: true });
          const rows = tensor.tolist();
          if (!Array.isArray(rows)) throw new Error('Hugging Face embedding output was invalid');
          return rows.map(vectorFromOutput);
        };
      });
    }
    return this.extractorPromise;
  }
  async resolve(
    candidates: EntityResolutionCandidate[],
    existingEntities: EntityRecord[],
  ): Promise<EntityResolutionResult[]> {
    if (!candidates.length) return [];
    const entityTexts = existingEntities.flatMap((entity) => [
      entity.canonicalName || entity.name,
      ...parseAliases(entity.aliases),
    ]);
    const embed = await this.extractor();
    const vectors = await embed([
      ...candidates.map((candidate) => candidate.mention),
      ...entityTexts,
    ]);
    if (vectors.length !== candidates.length + entityTexts.length)
      throw new Error('Hugging Face embedding count did not match input count');
    return candidates.map((candidate, candidateIndex) => {
      let best: { entity: EntityRecord; similarity: number; alias: string } | undefined;
      let entityOffset = candidates.length;
      for (const entity of existingEntities) {
        const aliases = [entity.canonicalName || entity.name, ...parseAliases(entity.aliases)];
        for (const alias of aliases) {
          const similarity = cosineSimilarity(vectors[candidateIndex], vectors[entityOffset]);
          if (!best || similarity > best.similarity) best = { entity, similarity, alias };
          entityOffset++;
        }
      }
      if (best && best.similarity >= this.threshold) {
        return {
          id: best.entity.id,
          canonicalName: best.entity.canonicalName || best.entity.name,
          entityType: best.entity.entityType || candidate.entityType || 'organisation',
          aliases: parseAliases(best.entity.aliases),
          confidence: best.similarity,
          method: 'embedding',
        };
      }
      const canonicalName = candidate.mention.trim();
      return {
        id: entityId(canonicalName),
        canonicalName,
        entityType: candidate.entityType || selectDomainSkill(candidate.domain).entityTypes[0],
        aliases: [candidate.mention],
        confidence: 0.8,
        method: 'embedding',
      };
    });
  }
}

export class OpenAiCompatibleEntityResolutionProvider implements EntityResolutionProvider {
  readonly providerType = 'llm' as const;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly config: EntityResolutionConfig) {
    this.fetchImpl = config.fetch ?? fetch;
  }

  async resolve(
    candidates: EntityResolutionCandidate[],
    existingEntities: EntityRecord[],
    onUsage?: (usage: UsageTotals) => void,
  ): Promise<EntityResolutionResult[]> {
    if (!candidates.length) return [];
    const endpoint = this.config.url.replace(/\/$/, '').endsWith('/chat/completions')
      ? this.config.url.replace(/\/$/, '')
      : `${this.config.url.replace(/\/$/, '')}/chat/completions`;
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (this.config.apiKey) headers.set('Authorization', `Bearer ${this.config.apiKey}`);
    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: this.config.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Resolve entity mentions to canonical entities. Use the existingEntities list when the mention refers to the same entity. Return JSON with resolutions. Each resolution must contain candidateIndex, matchedEntityId (or null), canonicalName, entityType, aliases, and confidence. Do not invent source evidence. entityType must be a domain-appropriate type.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              candidates,
              existingEntities: existingEntities.map((entity) => ({
                id: entity.id,
                canonicalName: entity.canonicalName,
                name: entity.name,
                entityType: entity.entityType,
                aliases: parseAliases(entity.aliases),
              })),
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 30000),
    });
    if (!response.ok) throw new Error(`Entity resolution returned HTTP ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: unknown;
    };
    const usage = tokenUsage(payload.usage);
    if (usage) onUsage?.(usage);
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('Entity resolution returned no JSON content');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(content);
    } catch {
      throw new Error('Entity resolution returned malformed JSON');
    }
    const parsed = llmResponse.safeParse(parsedJson);
    if (!parsed.success)
      throw new Error(`Entity resolution returned invalid output: ${parsed.error.message}`);
    const byIndex = new Map(
      parsed.data.resolutions.map((resolution) => [resolution.candidateIndex, resolution]),
    );
    if (byIndex.size !== candidates.length)
      throw new Error('Entity resolution did not return every candidate');
    return candidates.map((candidate, index) => {
      const resolution = byIndex.get(index);
      if (!resolution) throw new Error(`Entity resolution missing candidate ${index}`);
      const allowedTypes = selectDomainSkill(candidate.domain).entityTypes;
      if (!allowedTypes.includes(resolution.entityType))
        throw new Error(`Entity resolution used invalid entity type ${resolution.entityType}`);
      const existing = resolution.matchedEntityId
        ? existingEntities.find((entity) => entity.id === resolution.matchedEntityId)
        : undefined;
      if (resolution.matchedEntityId && !existing)
        throw new Error(`Entity resolution matched unknown entity ${resolution.matchedEntityId}`);
      const canonicalName = existing?.canonicalName || resolution.canonicalName;
      return {
        id: existing?.id || entityId(canonicalName),
        canonicalName,
        entityType: resolution.entityType,
        aliases: [...new Set([candidate.mention, ...resolution.aliases])],
        confidence: resolution.confidence,
        method: 'llm',
      };
    });
  }
}

export class HybridEntityResolutionProvider implements EntityResolutionProvider {
  readonly providerType = 'hybrid' as const;
  constructor(
    private readonly deterministic: EntityResolutionProvider,
    private readonly llm?: EntityResolutionProvider,
    private readonly embedding?: EntityResolutionProvider,
  ) {}
  async resolve(
    candidates: EntityResolutionCandidate[],
    existingEntities: EntityRecord[],
    onUsage?: (usage: UsageTotals) => void,
  ): Promise<EntityResolutionResult[]> {
    const [deterministic, embedding, llm] = await Promise.allSettled([
      this.deterministic.resolve(candidates, existingEntities),
      this.embedding
        ? this.embedding.resolve(candidates, existingEntities)
        : Promise.resolve(undefined),
      this.llm
        ? this.llm.resolve(candidates, existingEntities, onUsage)
        : Promise.resolve(undefined),
    ]);
    if (deterministic.status === 'rejected') throw deterministic.reason;
    const embeddingValue = embedding.status === 'fulfilled' ? embedding.value : undefined;
    const llmValue = llm.status === 'fulfilled' ? llm.value : undefined;
    return deterministic.value.map((fallback, index) => {
      const choices = [fallback, embeddingValue?.[index], llmValue?.[index]].filter(
        (value): value is EntityResolutionResult => !!value,
      );
      const best = choices.reduce((highest, value) =>
        value.confidence > highest.confidence ? value : highest,
      );
      return best === fallback ? fallback : { ...best, method: 'hybrid' };
    });
  }
}

export function createEntityResolutionProvider(
  env: NodeJS.ProcessEnv = process.env,
): EntityResolutionProvider {
  const deterministic = new DeterministicEntityResolutionProvider();
  const url = env.FACTSTORE_LLM_URL;
  const model = env.FACTSTORE_LLM_MODEL;
  const embeddingModel = env.FACTSTORE_ENTITY_EMBEDDING_MODEL;
  const embeddingThreshold = Number(env.FACTSTORE_ENTITY_EMBEDDING_THRESHOLD ?? 0.82);
  if (!Number.isFinite(embeddingThreshold) || embeddingThreshold < 0 || embeddingThreshold > 1)
    throw new Error('FACTSTORE_ENTITY_EMBEDDING_THRESHOLD must be between 0 and 1');
  const timeout = Number(env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000);
  if (!Number.isFinite(timeout) || timeout < 1000)
    throw new Error('FACTSTORE_LLM_TIMEOUT_MS must be at least 1000');
  const llm =
    url && model
      ? new OpenAiCompatibleEntityResolutionProvider({
          url,
          model,
          apiKey: env.FACTSTORE_LLM_API_KEY,
          timeoutMs: timeout,
        })
      : undefined;
  const embedding = embeddingModel
    ? new HuggingFaceEntityResolutionProvider({
        model: embeddingModel,
        threshold: embeddingThreshold,
      })
    : undefined;
  if (!llm && !embedding) return deterministic;
  return new HybridEntityResolutionProvider(deterministic, llm, embedding);
}
