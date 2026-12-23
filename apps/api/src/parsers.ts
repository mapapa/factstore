import type { DomainSkillName, ParsedSection } from './types.js';
export async function parse(name: string, data: Buffer): Promise<ParsedSection[]> {
  const format = name.split('.').at(-1)?.toLowerCase();
  if (format === 'docx') {
    const mammoth = await import('mammoth');
    const parsed = await mammoth.extractRawText({ buffer: data });
    return parsed.value
      .split(/\n\s*\n/)
      .map((text, i) => ({ location: `paragraph:${i + 1}`, text: text.trim() }))
      .filter((r) => r.text);
  }
  if (format === 'xlsx') {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(data as any);
    const result: ParsedSection[] = [];
    workbook.eachSheet((sheet) =>
      sheet.eachRow((row, i) => {
        if (i > 15000) return;
        const text = (row.values as unknown[])
          .map((v) => (typeof v === 'object' && v ? JSON.stringify(v) : String(v ?? '')))
          .join(' | ')
          .slice(0, 10000)
          .trim();
        if (text) result.push({ location: `sheet:${sheet.name}:row:${i}`, text });
      }),
    );
    return result;
  }
  if (format === 'pdf') {
    const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdf.getDocument({
      data: new Uint8Array(data),
      disableFontFace: true,
      useSystemFonts: true,
    });
    const doc = await task.promise;
    const result: ParsedSection[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 500); i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((t) => ('str' in t ? String(t.str) : ''))
        .join(' ')
        .trim()
        .slice(0, 50000);
      if (text) result.push({ location: `page:${i}`, text });
    }
    await doc.destroy();
    return result;
  }
  throw new Error('Unsupported source format');
}
export function route(name: string): DomainSkillName {
  const text = name.toLowerCase().replace(/[-_]/g, ' ');
  for (const [domain, signals] of Object.entries({
    security: ['security', 'infosec', 'recovery'],
    legal: ['contract', 'agreement', 'legal'],
    governance: ['board minutes'],
    finance: ['finance', 'budget', 'account', 'annual report', 'investor briefing'],
    hr: ['staff', 'employee', 'hr'],
    operations: ['operations', 'production', 'logistics'],
  }))
    if (signals.some((s) => text.includes(s))) return domain as DomainSkillName;
  return 'general' as const;
}
export type ExtractedClaim = {
  entity: string;
  attribute: string;
  value: string;
  modality: string;
  evidence: string;
  effectiveDate: null | string;
  unit?: string;
  jurisdiction?: string;
  scope?: string;
  version?: string;
  extractionMethod?: 'deterministic' | 'llm' | 'hybrid';
  confidence?: number;
};
export function extractClaims(text: string): ExtractedClaim[] {
  const patterns = [
    /\b(?:RTO|RPO|recovery time objective|recovery point objective|password length|minimum password length)\s*[:=]\s*\d+(?:\.\d+)?\s*(?:hours?|days?|minutes?|characters?)?/gi,
    /\b(?:insurance coverage|required insurance|revenue|budget|headcount)\s*[:=]\s*[£$€]?\s*[\d,.]+\s*(?:m|million|days?)?/gi,
  ];
  const emitted = new Set<string>();
  const result: ExtractedClaim[] = [];
  for (const pattern of patterns)
    for (const found of text.matchAll(pattern)) {
      const evidence = found[0],
        sep = evidence.search(/[:=]/);
      if (sep < 0 || emitted.has(evidence.toLowerCase())) continue;
      emitted.add(evidence.toLowerCase());
      const attribute = evidence
        .slice(0, sep)
        .toLowerCase()
        .trim()
        .replace('recovery time objective', 'rto')
        .replace('recovery point objective', 'rpo')
        .replace(/\s+/g, '_');
      result.push({
        entity: 'organisation',
        attribute,
        value: evidence
          .slice(sep + 1)
          .trim()
          .toLowerCase(),
        modality: /required|minimum/.test(attribute) ? 'requirement' : 'unknown',
        evidence,
        effectiveDate: null,
        unit: evidence.match(/\b(hours?|days?|minutes?|characters?)\b/i)?.[1]?.toLowerCase(),
        extractionMethod: 'deterministic',
        confidence: 1,
      });
    }
  return result;
}
