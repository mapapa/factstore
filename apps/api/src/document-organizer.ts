import * as z from 'zod';
import { DOMAIN_SKILLS, type DomainSkillName } from './types.js';

export type DocumentDepartment = 'finance' | 'hr' | 'legal' | 'security' | 'operations';
export type DocumentClassification = 'internal' | 'restricted';

export interface DocumentOrganization {
  department: DocumentDepartment;
  classification: DocumentClassification;
  domain: DomainSkillName;
  evidence: string;
  confidence: number;
  method: 'deterministic' | 'llm';
}
export interface DocumentOrganizerProvider {
  organize(name: string, text: string): Promise<DocumentOrganization>;
}

const organizationSchema = z.strictObject({
  department: z.enum(['finance', 'hr', 'legal', 'security', 'operations']),
  classification: z.enum(['internal', 'restricted']),
  domain: z.enum(DOMAIN_SKILLS),
  evidence: z.string().trim().min(1).max(5000),
  confidence: z.number().min(0).max(1),
});

const signals: Array<{
  department: DocumentDepartment;
  domain: DomainSkillName;
  terms: string[];
}> = [
  {
    department: 'security',
    domain: 'security',
    terms: ['security', 'infosec', 'rto', 'rpo', 'mfa', 'incident', 'data protection', 'recovery'],
  },
  {
    department: 'legal',
    domain: 'legal',
    terms: ['contract', 'agreement', 'legal', 'liability', 'governing law', 'payment terms'],
  },
  {
    department: 'finance',
    domain: 'finance',
    terms: ['finance', 'revenue', 'ebitda', 'budget', 'management accounts', 'profit'],
  },
  {
    department: 'hr',
    domain: 'hr',
    terms: ['employee', 'staff', 'leave', 'handbook', 'headcount', 'salary', 'hr'],
  },
  {
    department: 'operations',
    domain: 'operations',
    terms: ['operations', 'production', 'logistics', 'supplier', 'supply', 'capacity', 'warranty'],
  },
];

const evidenceFor = (text: string, terms: string[]) =>
  text
    .split(/\n+/)
    .find((line) => terms.some((term) => line.toLowerCase().includes(term)))
    ?.slice(0, 500) || '';

export class DeterministicDocumentOrganizerProvider implements DocumentOrganizerProvider {
  async organize(name: string, text: string): Promise<DocumentOrganization> {
    const haystack = `${name}\n${text}`.toLowerCase();
    let best:
      | { department: DocumentDepartment; domain: DomainSkillName; evidence: string; score: number }
      | undefined;
    for (const signal of signals) {
      const score = signal.terms.filter((term) => haystack.includes(term)).length;
      const evidence = evidenceFor(text, signal.terms);
      if (!best || score > best.score)
        best = { department: signal.department, domain: signal.domain, evidence, score };
    }
    const restrictedTerms = [
      'restricted',
      'confidential',
      'highly confidential',
      'personal data',
      'gdpr',
      'incident',
      'contract',
      'insurance',
      'payment terms',
    ];
    const classification: DocumentClassification = restrictedTerms.some((term) =>
      haystack.includes(term),
    )
      ? 'restricted'
      : 'internal';
    return {
      department: best?.department || 'operations',
      classification,
      domain: best?.domain || 'general',
      evidence: best?.evidence || text.slice(0, 500),
      confidence: best?.score ? Math.min(0.95, 0.5 + best.score * 0.1) : 0.4,
      method: 'deterministic',
    };
  }
}

export interface DocumentOrganizerConfig {
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class OpenAiCompatibleDocumentOrganizerProvider implements DocumentOrganizerProvider {
  constructor(private readonly config: DocumentOrganizerConfig) {}
  async organize(name: string, text: string): Promise<DocumentOrganization> {
    const fetchImpl = this.config.fetch ?? fetch;
    const endpoint = this.config.url.replace(/\/$/, '').endsWith('/chat/completions')
      ? this.config.url.replace(/\/$/, '')
      : `${this.config.url.replace(/\/$/, '')}/chat/completions`;
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (this.config.apiKey) headers.set('Authorization', `Bearer ${this.config.apiKey}`);
    const response = await fetchImpl(endpoint, {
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
              'Classify a source document into department, classification, and domain. Return JSON with department, classification, domain, evidence, and confidence. evidence must be an exact substring of the source text. Never infer a classification without source evidence.',
          },
          {
            role: 'user',
            content: `FILENAME:\n${name}\n\nSOURCE TEXT:\n${text.slice(0, 12000)}\n\nReturn only valid JSON.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 30000),
    });
    if (!response.ok) throw new Error(`Document organizer returned HTTP ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('Document organizer returned no JSON content');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(content);
    } catch {
      throw new Error('Document organizer returned malformed JSON');
    }

    const parsed = organizationSchema.safeParse(parsedJson);
    if (!parsed.success)
      throw new Error(`Document organizer returned invalid output: ${parsed.error.message}`);
    if (!text.toLowerCase().includes(parsed.data.evidence.toLowerCase()))
      throw new Error('Document organizer evidence was not found in source text');
    return { ...parsed.data, method: 'llm' };
  }
}

export class HybridDocumentOrganizerProvider implements DocumentOrganizerProvider {
  constructor(
    private readonly deterministic: DocumentOrganizerProvider,
    private readonly llm: DocumentOrganizerProvider,
  ) {}
  async organize(name: string, text: string): Promise<DocumentOrganization> {
    const [deterministic, llm] = await Promise.allSettled([
      this.deterministic.organize(name, text),
      this.llm.organize(name, text),
    ]);
    if (deterministic.status === 'rejected') throw deterministic.reason;
    if (llm.status === 'rejected') return deterministic.value;
    if (
      llm.value.department !== deterministic.value.department ||
      llm.value.classification !== deterministic.value.classification ||
      llm.value.domain !== deterministic.value.domain
    ) {
      return deterministic.value;
    }
    return llm.value;
  }
}

export function createDocumentOrganizerProvider(
  env: NodeJS.ProcessEnv = process.env,
): DocumentOrganizerProvider {
  const deterministic = new DeterministicDocumentOrganizerProvider();
  const url = env.FACTSTORE_LLM_URL;
  const model = env.FACTSTORE_LLM_MODEL;
  if (!url || !model) return deterministic;
  return new HybridDocumentOrganizerProvider(
    deterministic,
    new OpenAiCompatibleDocumentOrganizerProvider({
      url,
      model,
      apiKey: env.FACTSTORE_LLM_API_KEY,
      timeoutMs: Number(env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000),
    }),
  );
}
