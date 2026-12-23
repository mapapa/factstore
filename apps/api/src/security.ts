import type { Principal, DocumentRecord } from './types.js';
export const LEGACY_TENANT_ID = 'harrowgate';
const roles: Record<string, string[]> = {
  reader: ['read', 'query'],
  contributor: ['read', 'query', 'upload'],
  reviewer: ['read', 'query', 'upload', 'propose'],
  approver: ['read', 'query', 'approve'],
  auditor: ['read', 'query', 'audit'],
  admin: ['read', 'query', 'upload', 'propose', 'approve', 'audit'],
};
export function can(p: Principal, action: string, doc?: DocumentRecord): boolean {
  if (!roles[p.role]?.includes(action)) return false;
  if (!doc) return true;
  if (doc.tenant !== LEGACY_TENANT_ID) return false;
  if (p.role === 'admin') return true;
  return doc.classification !== 'restricted' || doc.department === p.department;
}
export const demoUsers: Record<string, Principal> = {
  reader: { id: 'alex', role: 'reader', department: 'operations' },
  contributor: { id: 'blake', role: 'contributor', department: 'operations' },
  reviewer: { id: 'casey', role: 'reviewer', department: 'operations' },
  approver: { id: 'drew', role: 'approver', department: 'operations' },
  auditor: { id: 'erin', role: 'auditor', department: 'operations' },
  admin: { id: 'frank', role: 'admin', department: 'operations' },
  finance: { id: 'fran', role: 'reviewer', department: 'finance' },
};
export const permissions = (p: Principal) => roles[p.role] || [];
