import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyRuntimeConfigToEnv, readRuntimeConfig } from '../src/config.js';

test('FactStore environment names take precedence over legacy aliases', () => {
  const config = readRuntimeConfig({
    FACTSTORE_ARCADE_URL: 'http://127.0.0.1:2480',
    FACTSTORE_ARCADE_DATABASE: 'harrowgate',
    FACTSTORE_ARCADE_USERNAME: 'root',
    FACTSTORE_ARCADE_PASSWORD: 'playwithdata',
    FACTSTORE_LANGGRAPH_POSTGRES_URL: 'postgresql://postgres:postgres123@127.0.0.1:5432/mydb',
    ARCADE_PASSWORD: 'legacy',
  });
  assert.equal(config.arcade.password, 'playwithdata');
  assert.equal(
    config.langGraphPostgresUrl,
    'postgresql://postgres:postgres123@127.0.0.1:5432/mydb',
  );
});

test('demo window limit defaults to 12, accepts 36 and rejects invalid values', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'factstore-config-'));
  const path = join(directory, 'factstore.config.yaml');
  const env = {
    FACTSTORE_ARCADE_URL: 'http://127.0.0.1:2480',
    FACTSTORE_ARCADE_DATABASE: 'test',
    FACTSTORE_ARCADE_USERNAME: 'test',
    FACTSTORE_ARCADE_PASSWORD: 'test',
    FACTSTORE_LANGGRAPH_POSTGRES_URL: 'postgresql://localhost/test',
  };
  try {
    await writeFile(path, 'processing:\n  mode: demo\n');
    assert.equal(readRuntimeConfig(env, path).processing.demoMaxWindows, 12);
    await writeFile(path, 'processing:\n  mode: demo\n  demoMaxWindows: 36\n');
    const config = readRuntimeConfig(env, path);
    assert.equal(config.processing.demoMaxWindows, 36);
    assert.equal(
      readRuntimeConfig({ ...env, FACTSTORE_DEMO_MAX_WINDOWS: '12' }, path).processing
        .demoMaxWindows,
      12,
    );
    const applied: NodeJS.ProcessEnv = {};
    applyRuntimeConfigToEnv(config, applied);
    assert.equal(applied.FACTSTORE_DEMO_MAX_WINDOWS, '36');
    assert.throws(() => readRuntimeConfig({ ...env, FACTSTORE_DEMO_MAX_WINDOWS: '24' }, path));
    await writeFile(path, 'processing:\n  demoMaxWindows: 24\n');
    assert.throws(() => readRuntimeConfig(env, path), /Invalid FactStore config YAML/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('legacy environment aliases remain supported', () => {
  const config = readRuntimeConfig({
    ARCADE_URL: 'http://127.0.0.1:2480',
    ARCADE_DATABASE: 'harrowgate',
    ARCADE_USERNAME: 'root',
    ARCADE_PASSWORD: 'playwithdata',
    LANGGRAPH_POSTGRES_URL: 'postgresql://postgres:postgres123@127.0.0.1:5432/mydb',
  });

  test('YAML configuration supplies required runtime values', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'factstore-config-'));
    const path = join(directory, 'factstore.config.yaml');
    await writeFile(
      path,
      `
  api:
    url: http://127.0.0.1:8100
    demo: yes
  processing:
    mode: demo
  arcade:
    url: http://127.0.0.1:2480
    database: yaml_database
    username: yaml_user
    password: yaml_password
  postgres:
    langGraphUrl: postgresql://postgres:postgres123@127.0.0.1:5432/yaml_database
  llm:
    url: http://127.0.0.1:11434/v1
    model: llama3.2:3b
    timeoutMs: 120000
  entityResolution:
    embeddingModel: onnx-community/all-MiniLM-L6-v2-ONNX
    threshold: 0.82
  conflictRules:
    - id: same-document
      priority: 10
      kind: NONE
      condition: same_document
  `,
    );
    try {
      const config = readRuntimeConfig({}, path);
      assert.equal(config.arcade.database, 'yaml_database');
      assert.equal(config.apiUrl, 'http://127.0.0.1:8100');
      assert.equal(config.demo, true);
      assert.equal(config.processing.mode, 'demo');
      assert.equal(config.llm?.model, 'llama3.2:3b');
      assert.equal(config.entityResolution?.embeddingModel, 'onnx-community/all-MiniLM-L6-v2-ONNX');
      const env: NodeJS.ProcessEnv = {};
      applyRuntimeConfigToEnv(config, env);
      assert.equal(env.FACTSTORE_ARCADE_DATABASE, 'yaml_database');
      assert.equal(env.FACTSTORE_DEMO, 'yes');
      assert.equal(env.FACTSTORE_PROCESSING_MODE, 'demo');
      assert.equal(env.FACTSTORE_ENTITY_EMBEDDING_MODEL, 'onnx-community/all-MiniLM-L6-v2-ONNX');
      assert.equal(config.conflictRules[0].kind, null);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  assert.equal(config.arcade.url, 'http://127.0.0.1:2480');
  assert.equal(
    config.langGraphPostgresUrl,
    'postgresql://postgres:postgres123@127.0.0.1:5432/mydb',
  );
});
