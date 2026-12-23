import { applyRuntimeConfigToEnv, readRuntimeConfig } from './config.js';
import { KnowledgeRepository } from './knowledge.js';
import { bootstrapDocuments } from './bootstrap.js';
import { resetDatabases } from './reset.js';

const args = process.argv.slice(2);
const reset = args.includes('--reset');
const confirm = args.includes('--confirm');
const directoryIndex = args.indexOf('--directory');
const fileIndex = args.indexOf('--files');
const directory =
  directoryIndex >= 0 && !args[directoryIndex + 1]?.startsWith('--')
    ? args[directoryIndex + 1]
    : undefined;
const files =
  fileIndex >= 0
    ? args
        .slice(fileIndex + 1)
        .filter((arg) => !arg.startsWith('--'))
        .flatMap((value) => value.split(','))
        .filter(Boolean)
    : undefined;

if (!directory && !files?.length) {
  console.error('Usage: npm run bootstrap -- --directory <folder> [--reset --confirm]');
  console.error('       npm run bootstrap -- --files <file1,file2> [--reset --confirm]');
  process.exit(2);
}
if (reset && !confirm) {
  console.error('Reset requires --confirm');
  process.exit(2);
}
const config = readRuntimeConfig();
applyRuntimeConfigToEnv(config);
if (reset) {
  await resetDatabases({
    arcade: config.arcade,
    postgresUrl: config.langGraphPostgresUrl,
    confirm: 'DELETE ALL FACTSTORE DATA',
  });
}
const repo = new KnowledgeRepository(
  config.arcade,
  undefined,
  undefined,
  undefined,
  config.conflictRules.length ? config.conflictRules : undefined,
  config.processing.mode,
  config.processing.demoMaxWindows,
);
await repo.initialize();
const result = await bootstrapDocuments(repo, { directory, files, uploader: 'bootstrap-cli' });
console.log(JSON.stringify(result, null, 2));
if (result.failed) process.exitCode = 1;
