import { createClient, basicAuth } from '@arcadedb/driver';
import { Client } from 'pg';
import type { ArcadeConfig } from './config.js';

export interface ResetOptions {
  arcade: ArcadeConfig;
  postgresUrl: string;
  confirm: string;
}

export async function resetDatabases(options: ResetOptions): Promise<{
  arcade: 'reset';
  postgres: 'reset';
}> {
  if (options.confirm !== 'DELETE ALL FACTSTORE DATA')
    throw new Error('Explicit confirmation phrase required');
  const client = createClient({
    baseUrl: options.arcade.url,
    auth: basicAuth(options.arcade.username, options.arcade.password),
  });
  const db = client.db(options.arcade.database);
  const arcadeStatements = [
    'DELETE VERTEX FROM HGDocument',
    'DELETE VERTEX FROM HGSection',
    'DELETE VERTEX FROM HGFact',
    'DELETE VERTEX FROM HGEntity',
    'DELETE VERTEX FROM HGPageIndex',
    'DELETE VERTEX FROM HGFinding',
    'DELETE FROM HGDecision',
    'DELETE FROM HGClaimReconsideration',
    'DELETE FROM HGDocumentEvaluation',
    'DELETE FROM HGAudit',
    'DELETE FROM HGWorkflow',
    'DELETE FROM HGFeedback',
  ];
  for (const command of arcadeStatements) await db.command({ language: 'sql', command });

  const pg = new Client({ connectionString: options.postgresUrl });
  await pg.connect();
  try {
    await pg.query(`
      DO $$
      BEGIN
        IF to_regclass('public.checkpoints') IS NOT NULL THEN
          EXECUTE 'TRUNCATE TABLE checkpoints';
        END IF;
        IF to_regclass('public.checkpoint_writes') IS NOT NULL THEN
          EXECUTE 'TRUNCATE TABLE checkpoint_writes';
        END IF;
      END $$;
    `);
  } finally {
    await pg.end();
  }
  return { arcade: 'reset', postgres: 'reset' };
}
