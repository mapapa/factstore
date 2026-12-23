import { domainSkills, type DomainSkillName } from './domain-skills.js';
import type { FeedbackRecord } from './types.js';

export interface PromptRegistryEntry {
  id: string;
  kind:
    | 'extraction'
    | 'entity_resolution'
    | 'page_index'
    | 'question_query_plan'
    | 'document_organization';
  domain: DomainSkillName;
  version: string;
  active: boolean;
  prompt: string;
}
export interface AgentRegistryEntry {
  id: string;
  name: string;
  skill: DomainSkillName;
  promptVersion: string;
  model: string;
  enabled: boolean;
}

export const promptRegistry: PromptRegistryEntry[] = [
  ...Object.values(domainSkills).map((skill) => ({
    id: `extraction-${skill.name}-v1`,
    kind: 'extraction' as const,
    domain: skill.name,
    version: 'v1',
    active: true,
    prompt: skill.prompt,
  })),
  {
    id: 'document-organizer-v1',
    kind: 'document_organization',
    domain: 'general',
    version: 'v1',
    active: true,
    prompt:
      'Classify a source document into department, classification and domain using exact source evidence.',
  },
  {
    id: 'question-query-plan-v1',
    kind: 'question_query_plan',
    domain: 'general',
    version: 'v1',
    active: true,
    prompt: 'Convert natural-language questions into a typed query plan. Never generate SQL.',
  },
  {
    id: 'entity-resolution-v1',
    kind: 'entity_resolution',
    domain: 'general',
    version: 'v1',
    active: true,
    prompt:
      'Resolve entity mentions to canonical entities using existing entities and domain-appropriate entity types.',
  },
  {
    id: 'page-index-v1',
    kind: 'page_index',
    domain: 'general',
    version: 'v1',
    active: true,
    prompt:
      'Create a TOC-like PageIndex entry from source text without inventing document structure.',
  },
];

export const agentRegistry: AgentRegistryEntry[] = [
  {
    id: 'document-organizer',
    name: 'Document organizer',
    skill: 'general',
    promptVersion: 'document-organizer-v1',
    model: process.env.FACTSTORE_LLM_MODEL || 'deterministic',
    enabled: true,
  },
  {
    id: 'question-query-plan',
    name: 'Question query plan',
    skill: 'general',
    promptVersion: 'question-query-plan-v1',
    model: process.env.FACTSTORE_LLM_MODEL || 'deterministic',
    enabled: true,
  },
  {
    id: 'fact-extraction',
    name: 'Fact extraction',
    skill: 'general',
    promptVersion: 'extraction-general-v1',
    model: process.env.FACTSTORE_LLM_MODEL || 'deterministic',
    enabled: true,
  },
  {
    id: 'entity-resolution',
    name: 'Entity resolution',
    skill: 'general',
    promptVersion: 'entity-resolution-v1',
    model: process.env.FACTSTORE_LLM_MODEL || 'deterministic',
    enabled: true,
  },
  {
    id: 'page-index',
    name: 'PageIndex',
    skill: 'general',
    promptVersion: 'page-index-v1',
    model: process.env.FACTSTORE_LLM_MODEL || 'deterministic',
    enabled: true,
  },
  {
    id: 'contradiction-verification',
    name: 'Contradiction verification',
    skill: 'general',
    promptVersion: 'contradiction-v1',
    model: 'deterministic',
    enabled: true,
  },
  {
    id: 'workflow-orchestration',
    name: 'Workflow orchestration',
    skill: 'general',
    promptVersion: 'workflow-v1',
    model: 'langgraph',
    enabled: true,
  },
];

export function registrySnapshot() {
  return {
    skills: Object.values(domainSkills).map((skill) => ({
      name: skill.name,
      aliases: skill.aliases,
      entityTypes: skill.entityTypes,
      attributeVocabulary: skill.attributeVocabulary,
      promptVersion: `extraction-${skill.name}-v1`,
    })),
    prompts: promptRegistry,
    agents: agentRegistry,
  };
}

export function feedbackSummary(records: FeedbackRecord[]) {
  const averageRating =
    records.length === 0
      ? null
      : records.reduce((sum, record) => sum + record.rating, 0) / records.length;
  const accepted =
    records.length === 0
      ? null
      : records.filter((record) => record.accepted).length / records.length;
  const bySkill = Object.fromEntries(
    [...new Set(records.map((record) => record.skill).filter(Boolean))].map((skill) => {
      const rows = records.filter((record) => record.skill === skill);
      return [
        skill,
        {
          count: rows.length,
          averageRating: rows.reduce((sum, record) => sum + record.rating, 0) / rows.length,
          accepted: rows.filter((record) => record.accepted).length / rows.length,
        },
      ];
    }),
  );
  const byPrompt = Object.fromEntries(
    [...new Set(records.map((record) => record.promptVersion).filter(Boolean))].map(
      (promptVersion) => {
        const rows = records.filter((record) => record.promptVersion === promptVersion);
        return [
          promptVersion,
          {
            count: rows.length,
            averageRating: rows.reduce((sum, record) => sum + record.rating, 0) / rows.length,
            accepted: rows.filter((record) => record.accepted).length / rows.length,
          },
        ];
      },
    ),
  );
  return { count: records.length, averageRating, accepted, bySkill, byPrompt };
}
