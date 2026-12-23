export type Classification = 'internal' | 'restricted';
export const DOMAIN_SKILLS = [
  'legal',
  'finance',
  'hr',
  'security',
  'operations',
  'governance',
  'general',
] as const;
export type DomainSkillName = (typeof DOMAIN_SKILLS)[number];
export type Role = 'reader' | 'contributor' | 'reviewer' | 'approver' | 'auditor' | 'admin';
export type Status = 'pending' | 'accepted' | 'rejected';
export interface Principal {
  id: string;
  role: Role;
  department: string;
}
export interface DocumentRecord {
  id: string;
  name: string;
  sha256: string;
  domain: DomainSkillName;
  department: string;
  classification: Classification;
  tenant: string;
  status: Status;
  uploader: string;
  created: string;
}
export interface SectionRecord {
  id: string;
  documentId: string;
  location: string;
  text: string;
}
export interface FactRecord {
  id: string;
  documentId: string;
  sectionId: string;
  entity: string;
  attribute: string;
  value: string;
  modality: string;
  evidence: string;
  effectiveDate?: string | null;
  unit?: string;
  jurisdiction?: string;
  scope?: string;
  version?: string;
  extractionMethod?: 'deterministic' | 'llm' | 'hybrid';
  confidence?: number;
  entityId?: string;
  entityType?: string;
  entityResolutionMethod?: 'deterministic' | 'embedding' | 'llm' | 'hybrid';
  entityConfidence?: number;
  reviewStatus?: 'accepted' | 'declined';
  pendingReconsiderationId?: string | null;
}
export interface ClaimReconsideration {
  id: string;
  claimId: string;
  findingId: string;
  requestedBy: string;
  requestReason: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy?: string;
  decisionReason?: string;
  decidedAt?: string;
}
export interface ClaimDecisionRecord {
  findingId: string;
  actor: string;
  approved: boolean;
  reason: string;
  claimId?: string | null;
  claimDecision?: 'accepted' | 'declined' | null;
  created: string;
}
export interface ConflictRule {
  id: string;
  priority: number;
  kind: FindingKind | null;
  condition:
    | 'same_document'
    | 'same_value'
    | 'different_effective_date'
    | 'unknown_modality'
    | 'same_modality'
    | 'different_modality'
    | 'different_scope';
}
export interface EntityRecord {
  id: string;
  name: string;
  canonicalName?: string;
  entityType?: string;
  aliases?: string[] | string;
  confidence?: number;
  resolutionMethod?: 'deterministic' | 'embedding' | 'llm' | 'hybrid';
  model?: string;
  promptVersion?: string;
  createdAt?: string;
  updatedAt?: string;
}
export interface FeedbackRecord {
  id: string;
  actor: string;
  targetType: 'fact' | 'entity' | 'page_index' | 'finding' | 'workflow';
  targetId: string;
  rating: number;
  accepted: boolean;
  comment: string;
  skill?: DomainSkillName;
  promptVersion?: string;
  model?: string;
  createdAt: string;
}
export type BootstrapPhase =
  | 'queued'
  | 'resetting'
  | 'discovering'
  | 'parsing'
  | 'ingesting'
  | 'extracting'
  | 'completed'
  | 'failed';
export interface BootstrapRunRecord {
  id: string;
  actor: string;
  mode: 'directory' | 'files' | 'upload';
  reset: boolean;
  phase: BootstrapPhase;
  requested: number;
  supported: number;
  ingested: number;
  failed: number;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  error?: string;
  documents?: number;
  entities?: number;
  facts?: number;
  claims?: number;
  conflicts?: number;
  pendingConflicts?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  costUsd?: number;
}
export interface BootstrapEventRecord {
  id: string;
  runId: string;
  actor: string;
  phase: BootstrapPhase;
  file?: string;
  documentId?: string;
  status: 'started' | 'completed' | 'failed';
  message: string;
  details?: object;
  createdAt: string;
}
export type FindingKind =
  'CONTRADICTION' | 'UNCERTAIN' | 'COMPLIANCE_GAP' | 'APPARENT_DIFFERENCE' | 'LEGITIMATE_UPDATE';
export interface FindingRecord {
  id: string;
  documentA: string;
  documentB: string;
  factA: string;
  factB: string;
  kind: FindingKind;
  rationale: string;
  status: 'open' | 'proposed' | 'resolved';
  proposedBy: string | null;
  decidedBy: string | null;
  notes: string;
  claimRecommendation?: 'accept' | 'decline' | null;
}
export interface FindingClaim {
  documentId: string;
  documentName: string;
  sectionId: string;
  sectionLocation: string;
  sectionText?: string;
  entity: string;
  attribute: string;
  value: string;
  evidence: string;
  modality: string;
  effectiveDate?: string | null;
  unit?: string;
  jurisdiction?: string;
  scope?: string;
  extractionMethod?: string;
  confidence?: number;
  version?: string;
  entityType?: string;
  entityResolutionMethod?: string;
  entityConfidence?: number;
  reviewStatus?: 'accepted' | 'declined';
}
export interface FindingResolution {
  id: string;
  kind: FindingKind;
  status: 'open' | 'proposed' | 'resolved';
  rationale: string;
  claimA: FindingClaim;
  claimB: FindingClaim;
  review: {
    actor: string | null;
    note: string;
    status: 'pending' | 'proposed';
    recommendation: 'accept' | 'decline' | null;
  };
  approval: {
    actor: string | null;
    approved: boolean | null;
    reason: string;
    status: 'pending' | 'approved' | 'rejected';
    claimDecision: 'accepted' | 'declined' | null;
  };
}
export interface WorkflowRecord {
  documentId: string;
  threadId: string;
  stage: string;
  reviewer: string | null;
  approver: string | null;
  updatedAt: string;
}
export interface EvidenceHit {
  documentId: string;
  filename: string;
  location: string;
  snippet: string;
  score: number;
  source: 'section' | 'fact';
}
export interface ParsedSection {
  location: string;
  text: string;
}
export interface PageIndexEntry {
  id: string;
  documentId: string;
  sectionId: string;
  location: string;
  title: string;
  summary: string;
  keywords: string[];
  hierarchy: string[];
  text: string;
  textPreview: string;
  factIds: string[];
  factCount: number;
  extractionMethod: 'deterministic' | 'llm' | 'hybrid';
  confidence: number;
  model?: string;
  promptVersion?: string;
  createdAt: string;
}
export interface PageIndexHit extends PageIndexEntry {
  score: number;
  filename: string;
}
export interface GraphNode {
  id: string;
  type:
    | 'Domain'
    | 'Concept'
    | 'Claim'
    | 'Fact'
    | 'Document'
    | 'Section'
    | 'Assertion'
    | 'Entity'
    | 'PageIndex';
  label?: string;
  entityType?: string;
}
export interface GraphEdge {
  fromId: string;
  toId: string;
  type:
    | 'DOMAIN_OF'
    | 'HAS_CONCEPT'
    | 'HAS_CLAIM'
    | 'NORMALIZES'
    | 'CONTAINS'
    | 'ASSERTS'
    | 'ABOUT'
    | 'CONTRADICTS'
    | 'INDEXES'
    | 'SUMMARIZES';
}
export interface GraphProjection {
  nodes: GraphNode[];
  edges: GraphEdge[];
}
