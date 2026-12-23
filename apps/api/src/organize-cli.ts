import { organizeDirectory, writeOrganizationReport } from './organize.js';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const sourceIndex = args.indexOf('--source');
const targetIndex = args.indexOf('--target');
const source = sourceIndex >= 0 ? args[sourceIndex + 1] : undefined;
const target = targetIndex >= 0 ? args[targetIndex + 1] : undefined;
const apply = args.includes('--apply');
if (!source || !target) {
  console.error('Usage: npm run organize -- --source <folder> --target <folder> [--apply]');
  process.exit(2);
}
const cwd = process.env.INIT_CWD || process.cwd();
const report = await organizeDirectory({
  source: resolve(cwd, source),
  target: resolve(cwd, target),
  apply,
});
await writeOrganizationReport(report, resolve(cwd, 'document-organizer-report'));
console.log(
  JSON.stringify(
    {
      source: report.source,
      target: report.target,
      apply,
      files: report.items.length,
      copied: report.items.filter((item) => item.status === 'copied').length,
      dryRun: report.items.filter((item) => item.status === 'dry-run').length,
      failed: report.items.filter((item) => item.status === 'failed').length,
    },
    null,
    2,
  ),
);
if (report.items.some((item) => item.status === 'failed')) process.exitCode = 1;
