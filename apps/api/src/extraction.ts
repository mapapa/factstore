import * as z from 'zod';
import { extractClaims as extractDeterministicClaims } from './parsers.js';
import type { ExtractedClaim } from './parsers.js';
import { selectDomainSkill, validateDomainClaims, type DomainSkillName } from './domain-skills.js';
import type { SectionRecord } from './types.js';
import { tokenUsage } from './usage.js';

export type ExtractionMethod = 'deterministic' | 'llm' | 'hybrid';
export interface ExtractionResult {
  claims: ExtractedClaim[];
  warnings: string[];
  sourceCandidates?: Array<{ claim: ExtractedClaim; sectionLabel?: string }>;
  llmStatus?: 'succeeded' | 'failed';
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}
export interface ExtractionProvider {
  providerType?: 'deterministic' | 'llm' | 'hybrid';
  extract(
    text: string,
    domain?: DomainSkillName,
    context?: { sectionLabels: string[] },
  ): Promise<ExtractionResult>;
}

export interface PageIndexSummary {
  title: string;
  summary: string;
  keywords: string[];
  hierarchy: string[];
  confidence: number;
}
export interface PageIndexResult {
  summary: PageIndexSummary;
  warnings: string[];
  method: 'deterministic' | 'llm';
  fallback?: 'llm_unavailable';
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}
export interface PageIndexProvider {
  providerType?: 'deterministic' | 'llm' | 'hybrid';
  summarize(text: string, location: string): Promise<PageIndexResult>;
}

const llmConfidence = z.preprocess((value) => {
  if (typeof value !== 'string' || value.trim().length === 0) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : value;
}, z.number().min(0).max(1));

const llmModality = z.preprocess(
  (value) =>
    value === null || (typeof value === 'string' && value.trim().length === 0) ? 'unknown' : value,
  z.string().trim().min(1).max(100),
);

const llmClaim = z.object({
  sectionId: z.string().trim().min(1).max(40).optional(),
  entity: z.string().trim().min(1).max(200),
  attribute: z.string().trim().min(1).max(200),
  value: z.string().trim().min(1).max(500),
  modality: llmModality,
  evidence: z.string().trim().min(1).max(5000),
  effectiveDate: z.string().trim().min(1).max(100).nullable().optional(),
  unit: z.string().trim().min(1).max(100).optional(),
  jurisdiction: z.string().trim().min(1).max(200).optional(),
  scope: z.string().trim().min(1).max(200).optional(),
  version: z.string().trim().min(1).max(100).optional(),
  confidence: llmConfidence
    .nullable()
    .optional()
    .transform((value) => value ?? 0),
});
const llmFacts = z.preprocess(
  (value) => (Array.isArray(value) ? value.slice(0, 100) : value),
  z.array(z.unknown()).max(100),
);
const llmResponse = z.object({ facts: llmFacts });

const boundedString = (maximum: number) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.length > maximum
        ? value.slice(0, maximum).trimEnd()
        : value,
    z.string().trim().min(1).max(maximum),
  );

const pageIndexKeywords = z.preprocess(
  (value) =>
    Array.isArray(value)
      ? value
          .slice(0, 20)
          .map((keyword) =>
            typeof keyword === 'string' && keyword.length > 100
              ? keyword.slice(0, 100).trimEnd()
              : keyword,
          )
      : value,
  z.array(z.string().trim().min(1).max(100)).max(20),
);
const pageIndexHierarchy = z.preprocess(
  (value) =>
    Array.isArray(value)
      ? value
          .slice(0, 10)
          .map((label) =>
            typeof label !== 'string'
              ? label
              : label.trim().length === 0
                ? 'Document section'
                : label.length > 200
                  ? `${label.slice(0, 197).trimEnd()}...`
                  : label,
          )
      : value,
  z.array(z.string().trim().min(1).max(200)).max(10),
);
const pageIndexResponse = z.object({
  title: boundedString(200),
  summary: boundedString(2000),
  keywords: pageIndexKeywords,
  hierarchy: pageIndexHierarchy,
  confidence: llmConfidence,
});

const deriveKeywords = (text: string) =>
  [...new Set(text.toLowerCase().match(/[a-z0-9]{2,}/g) || [])].slice(0, 10);

export class DeterministicExtractionProvider implements ExtractionProvider {
  readonly providerType = 'deterministic' as const;
  async extract(text: string, _domain?: DomainSkillName): Promise<ExtractionResult> {
    return { claims: extractDeterministicClaims(text), warnings: [] };
  }
}

type ExtractionSection = Pick<SectionRecord, 'id' | 'text'>;
type ExtractionWindow = {
  fragments: Array<{ sectionId: string; label: string; text: string }>;
  size: number;
};
export interface ExtractionCoverage {
  sections: Array<{
    sectionId: string;
    totalCharacters: number;
    coveredCharacters: number;
    status: 'full' | 'partial' | 'none' | 'unknown';
  }>;
  totalWindows: number | null;
  attemptedWindows: number | null;
  successfulWindows: number | null;
  ruleBased: boolean | null;
}

function sectionClaimKey(sectionId: string, claim: ExtractedClaim): string {
  return JSON.stringify([
    sectionId,
    claim.entity.toLowerCase(),
    claim.attribute.toLowerCase(),
    claim.value.toLowerCase(),
    claim.modality.toLowerCase(),
    claim.evidence,
    claim.effectiveDate,
    claim.unit,
    claim.jurisdiction,
    claim.scope,
    claim.version,
  ]);
}

export async function extractDemoSections(
  sections: ExtractionSection[],
  provider: ExtractionProvider,
  domain: DomainSkillName,
  options?: { maxWindows?: 12 | 36 },
): Promise<{
  claims: Array<{ sectionId: string; claim: ExtractedClaim }>;
  warnings: Array<{ sectionId?: string; warnings: string[] }>;
  coverage: ExtractionCoverage;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}> {
  const claims: Array<{ sectionId: string; claim: ExtractedClaim }> = [];
  const warnings: Array<{ sectionId?: string; warnings: string[] }> = [];
  for (const section of sections) {
    for (const claim of extractDeterministicClaims(section.text)) {
      claims.push({ sectionId: section.id, claim });
    }
  }
  if (provider.providerType === 'deterministic') {
    warnings.push({
      warnings: ['Demo fact extraction used deterministic rules only; no LLM provider is active.'],
    });
    return {
      claims,
      warnings,
      coverage: {
        sections: sections
          .filter((section) => section.text.trim())
          .map((section) => ({
            sectionId: section.id,
            totalCharacters: section.text.length,
            coveredCharacters: 0,
            status: 'none',
          })),
        totalWindows: null,
        attemptedWindows: 0,
        successfulWindows: 0,
        ruleBased: true,
      },
    };
  }

  const maxWindowSize = 2800;
  const maxWindows = options?.maxWindows ?? 12;
  if (maxWindows !== 12 && maxWindows !== 36) throw new Error('maxWindows must be 12 or 36');
  const windows: ExtractionWindow[] = [];
  let window: ExtractionWindow = { fragments: [], size: 0 };
  for (const section of sections) {
    let offset = 0;
    while (offset < section.text.length) {
      let label = `S${window.fragments.length + 1}`;
      let header = `[SECTION ${label}]\n`;
      let text = section.text.slice(offset, offset + maxWindowSize - header.length);
      if (
        window.size + (window.fragments.length ? 2 : 0) + header.length + text.length >
        maxWindowSize
      ) {
        windows.push(window);
        window = { fragments: [], size: 0 };
        label = 'S1';
        header = `[SECTION ${label}]\n`;
        text = section.text.slice(offset, offset + maxWindowSize - header.length);
      }
      offset += text.length;
      if (!text.trim()) continue;
      window.size += (window.fragments.length ? 2 : 0) + header.length + text.length;
      window.fragments.push({ sectionId: section.id, label, text });
    }
  }
  if (window.fragments.length) windows.push(window);
  const selected =
    windows.length <= maxWindows
      ? windows
      : Array.from(
          { length: maxWindows },
          (_, index) => windows[Math.round((index * (windows.length - 1)) / (maxWindows - 1))],
        );
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let hasUsage = false;
  let successfulWindows = 0;
  let attemptedWindows = 0;
  let consecutiveFailures = 0;
  const coveredCharacters = new Map<string, number>();
  const seen = new Set(claims.map(({ sectionId, claim }) => sectionClaimKey(sectionId, claim)));
  for (const [batchIndex, batch] of selected.entries()) {
    attemptedWindows++;
    let result: ExtractionResult;
    try {
      result = await provider.extract(
        batch.fragments
          .map((fragment) => `[SECTION ${fragment.label}]\n${fragment.text}`)
          .join('\n\n'),
        domain,
        { sectionLabels: batch.fragments.map((fragment) => fragment.label) },
      );
    } catch (error) {
      result = {
        claims: [],
        warnings: [
          `LLM extraction unavailable: ${error instanceof Error ? error.message : String(error)}`,
        ],
        llmStatus: 'failed',
      };
    }
    if (result.usage) {
      hasUsage = true;
      usage.promptTokens += result.usage.promptTokens;
      usage.completionTokens += result.usage.completionTokens;
      usage.totalTokens += result.usage.totalTokens;
    }
    if (result.llmStatus !== 'failed') {
      successfulWindows++;
      for (const fragment of batch.fragments)
        coveredCharacters.set(
          fragment.sectionId,
          (coveredCharacters.get(fragment.sectionId) ?? 0) + fragment.text.length,
        );
    }
    if (result.warnings.length) warnings.push({ warnings: result.warnings });
    if (result.llmStatus === 'failed') {
      consecutiveFailures++;
      if (consecutiveFailures >= 2 && batchIndex < selected.length - 1) {
        warnings.push({
          warnings: ['Stopped demo LLM extraction after two consecutive failures.'],
        });
        break;
      }
      continue;
    }
    consecutiveFailures = 0;
    const rejections = new Map<string, number>();
    const reject = (reason: string) => rejections.set(reason, (rejections.get(reason) ?? 0) + 1);
    let unsupportedDateYears = 0;
    const candidates =
      result.sourceCandidates ?? result.claims.map((claim) => ({ claim, sectionLabel: undefined }));
    for (const { claim, sectionLabel } of candidates) {
      if (claim.extractionMethod === 'deterministic') continue;
      const labelledFragment = batch.fragments.find((fragment) => fragment.label === sectionLabel);
      if (result.sourceCandidates && !labelledFragment) {
        reject('missing or invalid section label');
        continue;
      }
      const matchingSections = new Set(
        batch.fragments
          .filter((fragment) => fragment.text.includes(claim.evidence))
          .map((fragment) => fragment.sectionId),
      );
      const evidence = claim.evidence.toLowerCase();
      if (!claim.evidence.trim() || matchingSections.size === 0)
        reject('nonmatching exact evidence');
      else if (matchingSections.size > 1) reject('ambiguous source');
      else if (labelledFragment && !labelledFragment.text.includes(claim.evidence))
        reject('section label does not match evidence');
      else if (!claim.entity.trim() || !evidence.includes(claim.entity.toLowerCase()))
        reject('entity absent from evidence');
      else if (!claim.value.trim() || !evidence.includes(claim.value.toLowerCase()))
        reject('value absent from evidence');
      else {
        const sectionId = [...matchingSections][0];
        const year = claim.effectiveDate?.match(/^\d{4}(?=-|\/|$)/)?.[0];
        const source =
          labelledFragment ??
          batch.fragments.find(
            (fragment) =>
              fragment.sectionId === sectionId && fragment.text.includes(claim.evidence),
          );
        const unsupportedYear = year && source && !source.text.includes(year);
        const groundedClaim = unsupportedYear ? { ...claim, effectiveDate: null } : claim;
        if (unsupportedYear) unsupportedDateYears++;
        const key = sectionClaimKey(sectionId, groundedClaim);
        if (!seen.has(key)) {
          seen.add(key);
          claims.push({ sectionId, claim: groundedClaim });
        }
      }
    }
    if (rejections.size) {
      warnings.push({
        warnings: [
          `Rejected ${[...rejections.values()].reduce((sum, count) => sum + count, 0)} LLM fact(s): ${[...rejections].map(([reason, count]) => `${reason}: ${count}`).join('; ')}.`,
        ],
      });
    }
    if (unsupportedDateYears) {
      warnings.push({
        warnings: [
          `Removed ${unsupportedDateYears} LLM effective date(s) whose year was absent from the source fragment.`,
        ],
      });
    }
  }
  const meaningfulSections = sections.filter((section) => section.text.trim());
  const fullyCovered = meaningfulSections.filter(
    (section) => (coveredCharacters.get(section.id) ?? 0) === section.text.length,
  ).length;
  const partiallyCovered = meaningfulSections.filter((section) => {
    const covered = coveredCharacters.get(section.id) ?? 0;
    return covered > 0 && covered < section.text.length;
  }).length;
  const uncovered = meaningfulSections.length - fullyCovered - partiallyCovered;
  if (partiallyCovered || uncovered) {
    warnings.unshift({
      warnings: [
        `Demo fact extraction: LLM analyzed ${successfulWindows} of ${windows.length} text windows; ${fullyCovered} sections fully covered, ${partiallyCovered} partially covered, ${uncovered} not covered by the LLM. All sections received rule-based extraction.`,
      ],
    });
  }
  return {
    claims,
    warnings,
    usage: hasUsage ? usage : undefined,
    coverage: {
      sections: meaningfulSections.map((section) => {
        const covered = coveredCharacters.get(section.id) ?? 0;
        return {
          sectionId: section.id,
          totalCharacters: section.text.length,
          coveredCharacters: covered,
          status: covered === section.text.length ? 'full' : covered > 0 ? 'partial' : 'none',
        };
      }),
      totalWindows: windows.length,
      attemptedWindows,
      successfulWindows,
      ruleBased: true,
    },
  };
}

export interface LlmProviderConfig {
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  maxFacts?: number;
}

export class OpenAiCompatibleLlmProvider implements ExtractionProvider {
  readonly providerType = 'llm' as const;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly config: LlmProviderConfig) {
    this.fetchImpl = config.fetch ?? fetch;
  }
  async extract(
    text: string,
    domain?: DomainSkillName,
    context?: { sectionLabels: string[] },
  ): Promise<ExtractionResult> {
    const skill = selectDomainSkill(domain);
    const timeoutMs = this.config.timeoutMs ?? 30000;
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
            content: context
              ? `${skill.prompt} Copy facts from the numbered sections. For each fact return sectionId, entity, attribute, value, modality, evidence, effectiveDate, confidence. Entity, value, and evidence must be copied exactly from the same section, with the entity and value both inside the evidence. Evidence is a sentence without the section heading. Do not use the words organisation, person or system unless they appear in the evidence. Modality must describe actual, requirement, target, forecast, proposed or unknown. effectiveDate is a string or null; confidence is a number from 0 to 1. Return JSON with a facts array containing at most ${this.config.maxFacts ?? 100} facts.`
              : `${skill.prompt} Return JSON with a facts array containing at most ${this.config.maxFacts ?? 100} facts. Every fact must contain entity, attribute, value, modality, evidence, effectiveDate, and confidence. The entity must be the actual named subject copied from the source, not a category such as "organisation" or "system". Omit facts without an explicit named subject. value and evidence must be strings; never return null. modality must be a non-empty string describing actual, requirement, target, or unknown; use "unknown" when unclear. confidence must be a JSON number from 0 to 1, not a string. evidence must be an exact contiguous quote from one source section and must include both the entity and value. Do not combine text from separate paragraphs. Entity categories include: ${skill.entityTypes.join(', ')}. Preferred attributes: ${skill.attributeVocabulary.join(', ')}.`,
          },
          { role: 'user', content: `SOURCE TEXT:\n${text}\n\nReturn only valid JSON.` },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`LLM extraction returned HTTP ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('LLM extraction returned no JSON content');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(content);
    } catch {
      throw new Error('LLM extraction returned malformed JSON');
    }
    const parsed = llmResponse.safeParse(parsedJson);
    if (!parsed.success)
      throw new Error(`LLM extraction returned invalid facts: ${parsed.error.message}`);
    const source = text.toLowerCase();
    const validFacts = [];
    let invalidFactCount = 0;
    const invalidFields = new Map<string, number>();
    const labels: Array<string | undefined> = [];
    for (const fact of parsed.data.facts) {
      const parsedFact = llmClaim.safeParse(fact);
      if (parsedFact.success) {
        const { sectionId, ...claim } = parsedFact.data;
        validFacts.push(claim);
        labels.push(sectionId);
      } else {
        invalidFactCount++;
        for (const field of new Set(
          parsedFact.error.issues.map((issue) => String(issue.path[0] ?? 'fact')),
        ))
          invalidFields.set(field, (invalidFields.get(field) ?? 0) + 1);
      }
    }
    const validated = validateDomainClaims(skill.name, validFacts);
    const claims: ExtractedClaim[] = [];
    const candidates: Array<{ claim: ExtractedClaim; sectionLabel?: string }> = [];
    let nonmatchingEvidence = 0;
    let missingValue = 0;
    for (const [index, fact] of validated.entries()) {
      const evidence = fact.evidence.toLowerCase();
      const value = fact.value.toLowerCase();
      if (!source.includes(evidence)) {
        nonmatchingEvidence++;
        continue;
      }
      if (!evidence.includes(value)) {
        missingValue++;
        continue;
      }
      const claim: ExtractedClaim = {
        entity: fact.entity,
        attribute: fact.attribute,
        value: fact.value,
        modality: fact.modality,
        evidence: fact.evidence,
        effectiveDate: fact.effectiveDate ?? null,
        unit: fact.unit,
        jurisdiction: fact.jurisdiction,
        scope: fact.scope,
        version: fact.version,
        extractionMethod: 'llm',
        confidence: fact.confidence ?? 0,
      };
      claims.push(claim);
      if (context) candidates.push({ claim, sectionLabel: labels[index] });
    }
    const warnings = [
      ...(invalidFactCount
        ? [
            `Rejected ${invalidFactCount} LLM fact(s) with invalid structure (fields: ${[...invalidFields].map(([field, count]) => `${field}: ${count}`).join('; ')}).`,
          ]
        : []),
      ...(nonmatchingEvidence
        ? [`Rejected ${nonmatchingEvidence} LLM fact(s) with nonmatching source evidence.`]
        : []),
      ...(missingValue
        ? [`Rejected ${missingValue} LLM fact(s) with value absent from evidence.`]
        : []),
    ];
    const usage = tokenUsage(payload.usage);
    return { claims, warnings, usage, ...(context ? { sourceCandidates: candidates } : {}) };
  }
}

export class DeterministicPageIndexProvider implements PageIndexProvider {
  readonly providerType = 'deterministic' as const;
  async summarize(text: string, location: string): Promise<PageIndexResult> {
    const title = location
      .replace(/^page:/i, 'Page ')
      .replace(/^sheet:/i, 'Sheet ')
      .replace(/^paragraph:/i, 'Paragraph ');
    const words = [...new Set(text.toLowerCase().match(/[a-z0-9]{2,}/g) || [])].slice(0, 10);
    return {
      summary: {
        title,
        summary: text.slice(0, 500),
        keywords: words,
        hierarchy: [title],
        confidence: 1,
      },
      warnings: [],
      method: 'deterministic',
    };
  }
}

export class OpenAiCompatiblePageIndexProvider implements PageIndexProvider {
  readonly providerType = 'llm' as const;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly config: LlmProviderConfig) {
    this.fetchImpl = config.fetch ?? fetch;
  }
  async summarize(text: string, location: string): Promise<PageIndexResult> {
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
              'Create a TOC-like PageIndex entry from the source text. Return JSON with title, summary, keywords, hierarchy, and confidence. title must be <=200 characters, summary <=2000 characters, keywords <=20 source terms with each <=100 characters, hierarchy <=10 levels with each <=200 characters, and confidence a JSON number from 0 to 1. The title and summary must describe only this source text. Never invent document structure.',
          },
          {
            role: 'user',
            content: `LOCATION:\n${location}\n\nSOURCE TEXT:\n${text}\n\nReturn only valid JSON.`,
          },
        ],
      }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 30000),
    });
    if (!response.ok) throw new Error(`PageIndex LLM returned HTTP ${response.status}`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('PageIndex LLM returned no JSON content');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(content);
    } catch {
      throw new Error('PageIndex LLM returned malformed JSON');
    }
    const parsed = pageIndexResponse.safeParse(parsedJson);
    if (!parsed.success)
      throw new Error(`PageIndex LLM returned invalid metadata: ${parsed.error.message}`);
    const keywords = parsed.data.keywords.length ? parsed.data.keywords : deriveKeywords(text);
    if (!keywords.length) throw new Error('PageIndex LLM returned no source keywords');
    const usage = tokenUsage(payload.usage);
    return {
      summary: {
        ...parsed.data,
        keywords,
        hierarchy: parsed.data.hierarchy,
      },
      warnings: [],
      method: 'llm',
      usage,
    };
  }
}

export class HybridPageIndexProvider implements PageIndexProvider {
  readonly providerType = 'hybrid' as const;
  constructor(
    private readonly deterministic: PageIndexProvider,
    private readonly llm: PageIndexProvider,
  ) {}
  async summarize(text: string, location: string): Promise<PageIndexResult> {
    const [deterministic, llm] = await Promise.allSettled([
      this.deterministic.summarize(text, location),
      this.llm.summarize(text, location),
    ]);
    if (deterministic.status === 'rejected') throw deterministic.reason;
    if (llm.status === 'rejected') {
      return {
        summary: {
          ...deterministic.value.summary,
          title: deterministic.value.summary.title,
          confidence: deterministic.value.summary.confidence,
        },
        warnings: [
          `PageIndex LLM unavailable: ${llm.reason instanceof Error ? llm.reason.message : String(llm.reason)}`,
        ],
        method: 'deterministic',
        fallback: 'llm_unavailable',
      };
    }
    return {
      summary: llm.value.summary,
      warnings: [...deterministic.value.warnings, ...llm.value.warnings],
      method: 'llm',
      usage: llm.value.usage,
    };
  }
}
const claimKey = (claim: ExtractedClaim) =>
  [
    claim.entity.toLowerCase().replace(/[^a-z0-9]/g, '_'),
    claim.attribute.toLowerCase(),
    claim.value.toLowerCase(),
    claim.modality.toLowerCase(),
    claim.effectiveDate ?? '',
  ].join('|');

export class HybridExtractionProvider implements ExtractionProvider {
  readonly providerType = 'hybrid' as const;
  constructor(
    private readonly deterministic: ExtractionProvider,
    private readonly llm: ExtractionProvider,
  ) {}
  async extract(text: string, domain?: DomainSkillName): Promise<ExtractionResult> {
    const [deterministic, llm] = await Promise.allSettled([
      this.deterministic.extract(text, domain),
      this.llm.extract(text, domain),
    ]);
    if (deterministic.status === 'rejected') throw deterministic.reason;
    const claims = [...deterministic.value.claims];
    const warnings = [...deterministic.value.warnings];
    if (llm.status === 'rejected') {
      warnings.push(
        `LLM extraction unavailable: ${llm.reason instanceof Error ? llm.reason.message : String(llm.reason)}`,
      );
      return { claims, warnings, llmStatus: 'failed' };
    }
    warnings.push(...llm.value.warnings);
    const merged = new Map(claims.map((claim) => [claimKey(claim), claim]));
    for (const claim of llm.value.claims) {
      const key = claimKey(claim);
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...claim, extractionMethod: 'hybrid' });
      } else if ((claim.confidence ?? 0) > (existing.confidence ?? 0)) {
        merged.set(key, { ...claim, extractionMethod: 'hybrid' });
      }
    }
    const usage =
      deterministic.value.usage || llm.value.usage
        ? {
            promptTokens:
              (deterministic.value.usage?.promptTokens || 0) + (llm.value.usage?.promptTokens || 0),
            completionTokens:
              (deterministic.value.usage?.completionTokens || 0) +
              (llm.value.usage?.completionTokens || 0),
            totalTokens:
              (deterministic.value.usage?.totalTokens || 0) + (llm.value.usage?.totalTokens || 0),
          }
        : undefined;
    return { claims: [...merged.values()], warnings, usage, llmStatus: 'succeeded' };
  }
}

export function createExtractionProvider(
  env: NodeJS.ProcessEnv = process.env,
  options?: { maxFacts?: number; llmOnly?: boolean },
): ExtractionProvider {
  const deterministic = new DeterministicExtractionProvider();
  const url = env.FACTSTORE_LLM_URL;
  if (!url) return deterministic;
  const model = env.FACTSTORE_LLM_MODEL;
  if (!model) throw new Error('FACTSTORE_LLM_MODEL is required when FACTSTORE_LLM_URL is set');
  const timeout = Number(env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000);
  if (!Number.isFinite(timeout) || timeout < 1000)
    throw new Error('FACTSTORE_LLM_TIMEOUT_MS must be at least 1000');
  const llm = new OpenAiCompatibleLlmProvider({
    url,
    model,
    apiKey: env.FACTSTORE_LLM_API_KEY,
    timeoutMs: timeout,
    maxFacts: options?.maxFacts,
  });
  return options?.llmOnly ? llm : new HybridExtractionProvider(deterministic, llm);
}

export function createPageIndexProvider(env: NodeJS.ProcessEnv = process.env): PageIndexProvider {
  const deterministic = new DeterministicPageIndexProvider();
  const url = env.FACTSTORE_LLM_URL;
  if (!url) return deterministic;
  const model = env.FACTSTORE_LLM_MODEL;
  if (!model) throw new Error('FACTSTORE_LLM_MODEL is required when FACTSTORE_LLM_URL is set');
  const timeout = Number(env.FACTSTORE_LLM_TIMEOUT_MS ?? 30000);
  if (!Number.isFinite(timeout) || timeout < 1000)
    throw new Error('FACTSTORE_LLM_TIMEOUT_MS must be at least 1000');
  return new HybridPageIndexProvider(
    deterministic,
    new OpenAiCompatiblePageIndexProvider({
      url,
      model,
      apiKey: env.FACTSTORE_LLM_API_KEY,
      timeoutMs: timeout,
    }),
  );
}
