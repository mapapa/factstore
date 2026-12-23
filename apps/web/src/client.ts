let csrf = '';
let authGeneration = 0;
const authenticationRequiredListeners = new Set<() => void>();
export function onAuthenticationRequired(listener: () => void): () => void {
  authenticationRequiredListeners.add(listener);
  return () => {
    authenticationRequiredListeners.delete(listener);
  };
}
export type Session = {
  user: { id: string; role: string; department: string };
  permissions: string[];
  csrf: string;
};
export type Doc = {
  id: string;
  name: string;
  domain: string;
  department: string;
  classification: string;
  status: string;
  uploader: string;
  sha256?: string;
};
export type Fact = {
  id: string;
  attribute: string;
  value: string;
  evidence: string;
  sectionId: string;
  reviewStatus?: 'accepted' | 'declined';
};
export type Finding = {
  id: string;
  documentA: string;
  documentB: string;
  factA: string;
  factB: string;
  nameA: string;
  nameB: string;
  kind: string;
  status: string;
  notes: string;
  rationale: string;
  proposedBy: string | null;
};
export type Workflow = {
  documentId: string;
  stage: string;
  reviewer: string | null;
  approver: string | null;
  graphNext?: string[];
  values?: {
    facts?: number;
    findings?: number;
    recommendation?: 'accept' | 'reject';
    reviewReason?: string;
    allowed?: boolean;
    approvalReason?: string;
  };
};
export type ReviewClaim = {
  documentName: string;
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
};
export type ClaimReconsideration = {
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
};
export type DeclinedClaim = ReviewClaim & {
  id: string;
  documentId: string;
  sectionId: string;
  decline: { findingId: string; actor: string; reason: string; created: string } | null;
  reconsiderations: ClaimReconsideration[];
  reconsiderationPending: boolean;
};
export type FindingResolution = {
  id: string;
  kind: string;
  status: 'open' | 'proposed' | 'resolved';
  rationale: string;
  claimA: ReviewClaim & { documentId: string; sectionId: string };
  claimB: ReviewClaim & { documentId: string; sectionId: string };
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
};
export type ReviewContext = {
  document: Doc & { created?: string };
  sections: Array<{ id: string; location: string; text: string }>;
  facts: Array<
    Fact & {
      entity: string;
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
      sectionLocation: string | null;
      sectionText: string | null;
    }
  >;
  findings: Array<{
    id: string;
    kind: string;
    status: string;
    rationale: string;
    resolution: {
      claimA: ReviewClaim;
      claimB: ReviewClaim;
      review: { actor: string | null; note: string; status: string };
      approval: { actor: string | null; reason: string; status: string };
    } | null;
  }>;
  acceptanceBlocked: boolean;
  warnings: Array<{
    kind: 'extraction' | 'page_index';
    sectionId?: string;
    warnings: string[];
  }>;
};
export async function api<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const requestGeneration = authGeneration;
  const headers = new Headers(options.headers);
  if (options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf);
  if (options.body && !(options.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch('/api' + path, { ...options, headers, credentials: 'same-origin' });
  } catch {
    throw Error(
      'Cannot reach the FactStore API. Start it with npm run dev:api or npm run dev:all.',
    );
  }
  if (
    response.status === 401 &&
    !path.startsWith('/demo/login') &&
    requestGeneration === authGeneration
  ) {
    resetAuth();
    for (const listener of authenticationRequiredListeners) listener();
  }
  const text = await response.text();
  let result: any;
  try {
    result = text ? JSON.parse(text) : {};
  } catch {
    throw Error(
      `Invalid JSON response from ${path} (${response.status} ${response.statusText || 'error'})`,
    );
  }
  if (!response.ok) throw Error(result.error || 'Request failed');
  if (result.csrf) {
    if (csrf !== result.csrf) authGeneration++;
    csrf = result.csrf;
  }
  return result;
}
export function resetAuth() {
  csrf = '';
  authGeneration++;
}
