import * as z from 'zod';
import type { DomainSkillName } from './types.js';
import { selectDomainSkill } from './domain-skills.js';

export interface QueryPlan {
  factId?: string;
  entity?: string;
  attribute?: string;
  value?: string;
  effectiveDate?: string;
  jurisdiction?: string;
  scope?: string;
  modality?: string;
  documentIds?: string[];
  status?: 'pending' | 'accepted' | 'rejected';
  limit: number;
}
export interface QueryPlanEvidenceHit {
  documentId: string;
  filename: string;
  location: string;
  snippet: string;
  score: number;
  source: 'fact';
  plan: {
    entity?: string;
    attribute?: string;
    effectiveDate?: string;
    jurisdiction?: string;
    modality?: string;
  };
}

export interface QueryPlanExecutionResult {
  answer: string;
  hits: QueryPlanEvidenceHit[];
  total: number;
}
export interface QueryPlanResult {
  plan: QueryPlan;
  warnings: string[];
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}
export interface QuestionQueryPlanProvider {
  providerType?: 'deterministic' | 'llm';
  create(question: string, domain?: DomainSkillName): Promise<QueryPlanResult>;
}

const planSchema = z.strictObject({
  entity: z.string().trim().min(1).max(200).optional(),
  attribute: z.string().trim().min(1).max(200).optional(),
  value: z.string().trim().min(1).max(500).optional(),
  effectiveDate: z.string().trim().min(1).max(100).optional(),
  jurisdiction: z.string().trim().min(1).max(200).optional(),
  scope: z.string().trim().min(1).max(200).optional(),
  modality: z.string().trim().min(1).max(100).optional(),
  documentIds: z
    .preprocess(
      (value) =>
        typeof value === 'string'
          ? value
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean)
          : value,
      z.array(z.string().trim().min(1).max(200)).max(50),
    )
    .optional(),
  status: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['pending', 'accepted', 'rejected']).optional(),
  ),
  limit: z.preprocess(
    (value) => (typeof value === 'string' ? Number(value) : value),
    z.number().int().min(1).max(50).default(20),
  ),
});

export class DeterministicQuestionQueryPlanProvider implements QuestionQueryPlanProvider {
  readonly providerType = 'deterministic' as const;
  async create(question: string): Promise<QueryPlanResult> {
    const words = [...new Set(question.toLowerCase().match(/[a-z0-9]{2,}/g) || [])].filter(
      (word) => !['what', 'was', 'the', 'in', 'of', 'for', 'is', 'are'].includes(word),
    );
    const date = question.match(/\b(19|20)\d{2}\b/)?.[0];
    return {
      plan: {
        attribute: words.find((word) => ['rto', 'rpo', 'revenue', 'ebitda'].includes(word)),
        entity: words.find((word) => ['erp', 'organisation', 'company'].includes(word)),
        effectiveDate: date,
        limit: 20,
      },
      warnings: [],
    };
  }
}

export interface QuestionQueryPlanConfig {
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class OpenAiCompatibleQuestionQueryPlanProvider implements QuestionQueryPlanProvider {
  readonly providerType = 'llm' as const;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly config: QuestionQueryPlanConfig) {
    this.fetchImpl = config.fetch ?? fetch;
  }

  async create(question: string, domain?: DomainSkillName): Promise<QueryPlanResult> {
    const skill = selectDomainSkill(domain);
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
            content: `${skill.prompt} Convert the user question into a typed query plan. Return JSON with entity, attribute, value, effectiveDate, jurisdiction, modality, documentIds, status, and limit. Use only fields supported by the question. Never generate SQL. Use the preferred attributes: ${skill.attributeVocabulary.join(', ')}.`,
          },
          {
            role: 'user',
            content: `QUESTION:\n${question}\n\nReturn only valid JSON.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 30000),
    });
    if (!response.ok) throw new Error(`Question query-plan returned HTTP ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string')
      throw new Error('Question query-plan returned no JSON content');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(content);
    } catch {
      throw new Error('Question query-plan returned malformed JSON');
    }

    const parsed = planSchema.safeParse(parsedJson);
    if (!parsed.success)
      throw new Error(`Question query-plan returned invalid output: ${parsed.error.message}`);
    const usage = payload.usage
      ? {
          promptTokens: payload.usage.prompt_tokens ?? 0,
          completionTokens: payload.usage.completion_tokens ?? 0,
          totalTokens: payload.usage.total_tokens ?? 0,
        }
      : undefined;
    return { plan: parsed.data, warnings: [], usage };
  }
}

export class HybridQuestionQueryPlanProvider implements QuestionQueryPlanProvider {
  readonly providerType = 'llm' as const;
  constructor(
    private readonly deterministic: QuestionQueryPlanProvider,
    private readonly llm: QuestionQueryPlanProvider,
  ) {}
  async create(question: string, domain?: DomainSkillName): Promise<QueryPlanResult> {
    const [deterministic, llm] = await Promise.allSettled([
      this.deterministic.create(question, domain),
      this.llm.create(question, domain),
    ]);
    if (deterministic.status === 'rejected') throw deterministic.reason;
    if (llm.status === 'rejected') {
      return {
        plan: deterministic.value.plan,
        warnings: [
          `Question query-plan LLM unavailable: ${llm.reason instanceof Error ? llm.reason.message : String(llm.reason)}`,
        ],
      };
    }
    const fallback = deterministic.value.plan;
    const model = llm.value.plan;
    const attributeMatches =
      !fallback.attribute || model.attribute?.toLowerCase() === fallback.attribute.toLowerCase();
    const entityMatches =
      !fallback.entity || model.entity?.toLowerCase() === fallback.entity.toLowerCase();
    if (!attributeMatches || !entityMatches) {
      return {
        plan: fallback,
        warnings: ['Question query-plan LLM output did not match deterministic entity/attribute'],
      };
    }
    return { plan: model, warnings: llm.value.warnings, usage: llm.value.usage };
  }
}

export function createQuestionQueryPlanProvider(
  env: NodeJS.ProcessEnv = process.env,
): QuestionQueryPlanProvider {
  const url = env.FACTSTORE_LLM_URL;
  const model = env.FACTSTORE_LLM_MODEL;
  if (!url || !model) return new DeterministicQuestionQueryPlanProvider();
  const timeout = Number(env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000);
  if (!Number.isFinite(timeout) || timeout < 1000)
    throw new Error('FACTSTORE_LLM_TIMEOUT_MS must be at least 1000');
  return new HybridQuestionQueryPlanProvider(
    new DeterministicQuestionQueryPlanProvider(),
    new OpenAiCompatibleQuestionQueryPlanProvider({
      url,
      model,
      apiKey: env.FACTSTORE_LLM_API_KEY,
      timeoutMs: timeout,
    }),
  );
}
