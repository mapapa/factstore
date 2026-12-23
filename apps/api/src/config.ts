import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import * as z from 'zod';
import type { ConflictRule } from './types.js';

export interface ArcadeConfig {
  url: string;
  database: string;
  username: string;
  password: string;
}

export interface RuntimeConfig {
  arcade: ArcadeConfig;
  langGraphPostgresUrl: string;
  apiUrl: string;
  demo: boolean;
  processing: {
    mode: 'demo' | 'full';
    demoMaxWindows: 12 | 36;
  };
  llm?: {
    url: string;
    model: string;
    apiKey?: string;
    timeoutMs: number;
  };
  entityResolution?: {
    embeddingModel: string;
    threshold: number;
  };
  conflictRules: ConflictRule[];
}

const read = (env: NodeJS.ProcessEnv, name: string, legacy: string) => env[name] ?? env[legacy];

const yamlSchema = z.object({
  api: z
    .object({
      url: z.string().min(1).optional(),
      demo: z.union([z.boolean(), z.enum(['yes', 'no'])]).optional(),
    })
    .optional(),
  processing: z
    .object({
      mode: z.enum(['demo', 'full']).optional(),
      demoMaxWindows: z.union([z.literal(12), z.literal(36)]).optional(),
    })
    .optional(),
  arcade: z
    .object({
      url: z.string().min(1).optional(),
      database: z.string().min(1).optional(),
      username: z.string().min(1).optional(),
      password: z.string().min(1).optional(),
    })
    .optional(),
  postgres: z
    .object({
      langGraphUrl: z.string().min(1).optional(),
    })
    .optional(),
  llm: z
    .object({
      url: z.string().min(1).optional(),
      model: z.string().min(1).optional(),
      apiKey: z.string().optional(),
      timeoutMs: z.number().int().min(1000).optional(),
    })
    .optional(),
  entityResolution: z
    .object({
      embeddingModel: z.string().min(1).optional(),
      threshold: z.number().min(0).max(1).optional(),
    })
    .optional(),
  conflictRules: z
    .array(
      z.object({
        id: z.string().min(1),
        priority: z.number().int().min(1),
        kind: z.enum([
          'CONTRADICTION',
          'UNCERTAIN',
          'COMPLIANCE_GAP',
          'APPARENT_DIFFERENCE',
          'LEGITIMATE_UPDATE',
          'NONE',
        ]),
        condition: z.enum([
          'same_document',
          'same_value',
          'different_effective_date',
          'unknown_modality',
          'same_modality',
          'different_modality',
          'different_scope',
        ]),
      }),
    )
    .optional(),
});

type YamlConfig = z.infer<typeof yamlSchema>;

export function resolveConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.FACTSTORE_CONFIG_PATH) return resolve(env.FACTSTORE_CONFIG_PATH);
  const candidates = [
    resolve(process.cwd(), 'factstore.config.yaml'),
    resolve(process.cwd(), '../../factstore.config.yaml'),
    fileURLToPath(new URL('../../../factstore.config.yaml', import.meta.url)),
  ];
  for (const candidate of candidates) {
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return candidates[0];
}

export function loadYamlConfig(configPath?: string): YamlConfig {
  const path = configPath || resolveConfigPath();
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  const parsed = yamlSchema.safeParse(parse(text));
  if (!parsed.success) throw new Error(`Invalid FactStore config YAML: ${parsed.error.message}`);
  return parsed.data;
}

export function readArcadeConfig(
  env: NodeJS.ProcessEnv = process.env,
  configPath?: string,
): ArcadeConfig {
  const yaml = loadYamlConfig(configPath);
  const config = {
    url: read(env, 'FACTSTORE_ARCADE_URL', 'ARCADE_URL') || yaml.arcade?.url,
    database: read(env, 'FACTSTORE_ARCADE_DATABASE', 'ARCADE_DATABASE') || yaml.arcade?.database,
    username: read(env, 'FACTSTORE_ARCADE_USERNAME', 'ARCADE_USERNAME') || yaml.arcade?.username,
    password: read(env, 'FACTSTORE_ARCADE_PASSWORD', 'ARCADE_PASSWORD') || yaml.arcade?.password,
  };
  const missing = Object.entries(config)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length) {
    throw new Error(`Missing ArcadeDB configuration: ${missing.join(', ')}`);
  }
  return {
    url: config.url!,
    database: config.database!,
    username: config.username!,
    password: config.password!,
  };
}

export function readRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
  configPath?: string,
): RuntimeConfig {
  const yaml = loadYamlConfig(configPath);
  const arcade = readArcadeConfig(env, configPath);
  const langGraphPostgresUrl =
    read(env, 'FACTSTORE_LANGGRAPH_POSTGRES_URL', 'LANGGRAPH_POSTGRES_URL') ||
    yaml.postgres?.langGraphUrl;
  if (!langGraphPostgresUrl) {
    throw new Error('Missing LangGraph PostgreSQL configuration: FACTSTORE_LANGGRAPH_POSTGRES_URL');
  }
  const llmUrl = read(env, 'FACTSTORE_LLM_URL', 'LLM_URL') || yaml.llm?.url;
  const llmModel = read(env, 'FACTSTORE_LLM_MODEL', 'LLM_MODEL') || yaml.llm?.model;
  const llmApiKey = read(env, 'FACTSTORE_LLM_API_KEY', 'LLM_API_KEY') || yaml.llm?.apiKey;
  const llmTimeout = Number(
    read(env, 'FACTSTORE_LLM_TIMEOUT_MS', 'LLM_TIMEOUT_MS') || yaml.llm?.timeoutMs || 30000,
  );
  const llm =
    llmUrl && llmModel
      ? { url: llmUrl, model: llmModel, apiKey: llmApiKey, timeoutMs: llmTimeout }
      : undefined;
  const embeddingModel =
    read(env, 'FACTSTORE_ENTITY_EMBEDDING_MODEL', 'ENTITY_EMBEDDING_MODEL') ||
    yaml.entityResolution?.embeddingModel;
  const embeddingThreshold = Number(
    read(env, 'FACTSTORE_ENTITY_EMBEDDING_THRESHOLD', 'ENTITY_EMBEDDING_THRESHOLD') ||
      yaml.entityResolution?.threshold ||
      0.82,
  );
  const entityResolution = embeddingModel
    ? { embeddingModel, threshold: embeddingThreshold }
    : undefined;
  const demoValue = read(env, 'FACTSTORE_DEMO', 'HARROWGATE_DEMO') || yaml.api?.demo || 'no';
  const demo = demoValue === true || demoValue === 'yes';
  const processingMode = z
    .enum(['demo', 'full'])
    .parse(
      read(env, 'FACTSTORE_PROCESSING_MODE', 'PROCESSING_MODE') ||
        yaml.processing?.mode ||
        (demo ? 'demo' : 'full'),
    );
  const demoMaxWindows = z
    .union([z.literal(12), z.literal(36)])
    .parse(Number(env.FACTSTORE_DEMO_MAX_WINDOWS ?? yaml.processing?.demoMaxWindows ?? 12));
  const conflictRules: ConflictRule[] =
    yaml.conflictRules?.map((rule) => ({
      ...rule,
      kind: rule.kind === 'NONE' ? null : rule.kind,
    })) || [];
  return {
    arcade,
    langGraphPostgresUrl,
    apiUrl: read(env, 'FACTSTORE_API_URL', 'API_URL') || yaml.api?.url || 'http://127.0.0.1:8000',
    demo,
    processing: { mode: processingMode, demoMaxWindows },
    llm,
    entityResolution,
    conflictRules,
  };
}

export function applyRuntimeConfigToEnv(
  config: RuntimeConfig,
  env: NodeJS.ProcessEnv = process.env,
) {
  env.FACTSTORE_ARCADE_URL = config.arcade.url;
  env.FACTSTORE_ARCADE_DATABASE = config.arcade.database;
  env.FACTSTORE_ARCADE_USERNAME = config.arcade.username;
  env.FACTSTORE_ARCADE_PASSWORD = config.arcade.password;
  env.FACTSTORE_LANGGRAPH_POSTGRES_URL = config.langGraphPostgresUrl;
  env.FACTSTORE_API_URL = config.apiUrl;
  env.FACTSTORE_DEMO = config.demo ? 'yes' : 'no';
  env.FACTSTORE_PROCESSING_MODE = config.processing.mode;
  env.FACTSTORE_DEMO_MAX_WINDOWS = String(config.processing.demoMaxWindows);
  if (config.llm) {
    env.FACTSTORE_LLM_URL = config.llm.url;
    env.FACTSTORE_LLM_MODEL = config.llm.model;
    env.FACTSTORE_LLM_TIMEOUT_MS = String(config.llm.timeoutMs);
    if (config.llm.apiKey) env.FACTSTORE_LLM_API_KEY = config.llm.apiKey;
  }
  if (config.entityResolution) {
    env.FACTSTORE_ENTITY_EMBEDDING_MODEL = config.entityResolution.embeddingModel;
    env.FACTSTORE_ENTITY_EMBEDDING_THRESHOLD = String(config.entityResolution.threshold);
  }
  if (config.conflictRules.length) {
    env.FACTSTORE_CONFLICT_RULES = JSON.stringify(config.conflictRules);
  }
}
