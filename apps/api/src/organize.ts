import { readdir, readFile, mkdir, copyFile, writeFile, constants } from 'node:fs/promises';
import { resolve, extname, basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from './parsers.js';
import {
  createDocumentOrganizerProvider,
  type DocumentOrganization,
} from './document-organizer.js';

const supported = new Set(['.pdf', '.docx', '.xlsx']);

export interface OrganizationReportItem {
  source: string;
  destination?: string;
  department: DocumentOrganization['department'];
  classification: DocumentOrganization['classification'];
  domain: DocumentOrganization['domain'];
  evidence: string;
  confidence: number;
  method: DocumentOrganization['method'];
  sha256: string;
  status: 'copied' | 'dry-run' | 'failed';
  error?: string;
}

export async function organizeDirectory(options: {
  source: string;
  target: string;
  apply: boolean;
}) {
  const source = resolve(options.source);
  const target = resolve(options.target);
  const provider = createDocumentOrganizerProvider();
  const entries = await readdir(source, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && supported.has(extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  const report: OrganizationReportItem[] = [];
  for (const name of files) {
    const sourcePath = join(source, name);
    try {
      const bytes = await readFile(sourcePath);
      const sections = await parse(name, bytes);
      const text = sections.map((section) => section.text).join('\n');
      const organization = await provider.organize(name, text);
      const destination = join(
        target,
        organization.department,
        organization.classification,
        organization.domain,
        name,
      );
      const item: OrganizationReportItem = {
        source: sourcePath,
        destination,
        department: organization.department,
        classification: organization.classification,
        domain: organization.domain,
        evidence: organization.evidence,
        confidence: organization.confidence,
        method: organization.method,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        status: options.apply ? 'copied' : 'dry-run',
      };
      if (options.apply) {
        await mkdir(
          join(target, organization.department, organization.classification, organization.domain),
          {
            recursive: true,
          },
        );
        await copyFile(sourcePath, destination, constants.COPYFILE_EXCL);
      }
      report.push(item);
    } catch (error) {
      report.push({
        source: sourcePath,
        department: 'operations',
        classification: 'internal',
        domain: 'general',
        evidence: '',
        confidence: 0,
        method: 'deterministic',
        sha256: '',
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { source, target, apply: options.apply, items: report };
}

export async function writeOrganizationReport(
  report: Awaited<ReturnType<typeof organizeDirectory>>,
  output: string,
) {
  await writeFile(`${output}.json`, JSON.stringify(report, null, 2));
  const fields = [
    'source',
    'destination',
    'department',
    'classification',
    'domain',
    'evidence',
    'confidence',
    'method',
    'sha256',
    'status',
    'error',
  ];
  const quote = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const csv = [
    fields.join(','),
    ...report.items.map((item) =>
      fields.map((field) => quote(item[field as keyof OrganizationReportItem])).join(','),
    ),
  ].join('\r\n');
  await writeFile(`${output}.csv`, csv, 'utf8');
}
