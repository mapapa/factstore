import * as z from 'zod';
import type { ExtractedClaim } from './parsers.js';
import type { DomainSkillName } from './types.js';

export type { DomainSkillName } from './types.js';

export interface DomainSkill {
  name: DomainSkillName;
  aliases: string[];
  prompt: string;
  schema: z.ZodType<ExtractedClaim[]>;
  entityTypes: string[];
  attributeVocabulary: string[];
}

const claim = z.strictObject({
  entity: z.string().trim().min(1).max(200),
  attribute: z.string().trim().min(1).max(200),
  value: z.string().trim().min(1).max(500),
  modality: z.string().trim().min(1).max(100),
  evidence: z.string().trim().min(1).max(5000),
  effectiveDate: z.string().trim().min(1).max(100).nullable().default(null),
  unit: z.string().trim().min(1).max(100).optional(),
  jurisdiction: z.string().trim().min(1).max(200).optional(),
  scope: z.string().trim().min(1).max(200).optional(),
  version: z.string().trim().min(1).max(100).optional(),
  extractionMethod: z.enum(['deterministic', 'llm', 'hybrid']).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

const claims = z.array(claim).max(100);

const skill = (
  name: DomainSkillName,
  aliases: string[],
  entityTypes: string[],
  attributeVocabulary: string[],
  prompt: string,
): DomainSkill => ({
  name,
  aliases,
  entityTypes,
  attributeVocabulary,
  prompt,
  schema: claims,
});

export const domainSkills: Record<DomainSkillName, DomainSkill> = {
  legal: skill(
    'legal',
    ['legal', 'contract', 'agreement'],
    ['organisation', 'person', 'supplier', 'customer', 'contract', 'jurisdiction'],
    [
      'contract_term',
      'payment_terms',
      'liability_cap',
      'governing_law',
      'notice_period',
      'warranty',
      'effective_date',
      'expiry_date',
      'authority',
    ],
    'Extract only legally relevant facts explicitly stated in the source. Focus on contract parties, term, payment terms, liability cap, governing law, notice, warranty, effective/expiry dates and signing authority. Do not infer missing legal terms.',
  ),
  finance: skill(
    'finance',
    ['finance', 'budget', 'account', 'management_accounts'],
    ['organisation', 'account', 'currency', 'reporting_period', 'site'],
    [
      'revenue',
      'ebitda',
      'operating_profit',
      'gross_margin',
      'budget',
      'actual',
      'cash',
      'debt',
      'currency',
      'reporting_period',
    ],
    'Extract only financial facts explicitly stated in the source. Preserve currency, units, reporting period, period-end or average status, and whether the figure is budget, actual or forecast. Do not calculate or infer totals.',
  ),
  hr: skill(
    'hr',
    ['hr', 'staff', 'employee', 'handbook', 'leave'],
    ['organisation', 'person', 'role', 'department', 'site', 'policy'],
    [
      'leave_entitlement',
      'salary',
      'headcount',
      'role',
      'reporting_line',
      'effective_date',
      'employment_status',
      'allowance',
    ],
    'Extract only HR facts explicitly stated in the source. Preserve person/role identity, department, site, effective date, entitlement, allowance and reporting line. Do not infer employee status or policy applicability. For a policy, copy the specific employee group or explicitly named policy as the entity, and copy its entitlement or deadline as the value. Never invent a date or year.',
  ),
  security: skill(
    'security',
    ['security', 'infosec', 'recovery', 'incident', 'data_protection'],
    ['organisation', 'system', 'site', 'person', 'policy', 'incident', 'control'],
    [
      'rto',
      'rpo',
      'password_length',
      'mfa',
      'data_location',
      'retention_period',
      'incident_date',
      'notification_date',
      'classification',
      'dpo',
      'reporting_line',
    ],
    'Extract only security, continuity and data-protection facts explicitly stated in the source. Preserve system, scope, jurisdiction, effective date, modality, unit and control status. Do not infer compliance or missing controls.',
  ),
  operations: skill(
    'operations',
    ['operations', 'production', 'logistics', 'supply', 'continuity'],
    ['organisation', 'site', 'system', 'supplier', 'product', 'process'],
    [
      'headcount',
      'capacity',
      'supplier',
      'sourcing',
      'lead_time',
      'production_target',
      'recovery',
      'location',
      'price',
      'warranty',
    ],
    'Extract only operational facts explicitly stated in the source. Preserve site, supplier, product, process, quantity, unit, period and scope. Do not infer sourcing or capacity.',
  ),
  governance: skill(
    'governance',
    ['governance', 'board_minutes', 'board minutes', 'board-minutes'],
    ['organisation', 'person', 'board', 'committee', 'site', 'project', 'policy'],
    [
      'decision',
      'approval',
      'proposal',
      'action',
      'risk',
      'revenue',
      'budget',
      'forecast',
      'cost',
      'headcount',
      'effective_date',
    ],
    'Extract explicitly stated board, management, financial and operational facts, including decisions, proposals, actions, risks and results. Preserve the named subject, status, date, scope, amount and whether a figure is actual, budget or forecast. Do not infer approval, ownership or missing context.',
  ),
  general: skill(
    'general',
    ['general'],
    ['organisation', 'person', 'site', 'system', 'document'],
    ['date', 'name', 'role', 'location', 'status', 'value'],
    'Extract only facts explicitly stated in the source. Preserve source evidence, entity, attribute, value, unit, modality and effective date. Do not infer missing facts.',
  ),
};

export function selectDomainSkill(domain?: string): DomainSkill {
  const normalized = domain?.toLowerCase().trim() || 'general';
  const direct = domainSkills[normalized as DomainSkillName];
  if (direct) return direct;
  return (
    Object.values(domainSkills).find((candidate) =>
      candidate.aliases.some((alias) => normalized.includes(alias)),
    ) || domainSkills.general
  );
}

export function validateDomainClaims(skillName: DomainSkillName, value: unknown): ExtractedClaim[] {
  const parsed = domainSkills[skillName].schema.safeParse(value);
  if (!parsed.success)
    throw new Error(`Invalid ${skillName} skill output: ${parsed.error.message}`);
  return parsed.data;
}
