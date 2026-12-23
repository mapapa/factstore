# FactStore 25-document local validation kit

This harness validates file inventory, parsing, extraction counts, and optional local ingestion. It does not assert semantic correctness.

## Run

From the FactStore project root:

```powershell
node --import tsx .\factstore-validation-kit\validate-corpus.mjs 'C:\Users\ma_pa\dev\Harrowgate_Document_Set'
```

The default expected count is 25. Use `--expected` to override only when the corpus definition intentionally changes.

## Validation levels

### Inventory

```powershell
node --import tsx .\factstore-validation-kit\validate-corpus.mjs 'C:\Users\ma_pa\dev\Harrowgate_Document_Set'
```

Checks file readability, supported extensions, non-empty buffers, 15 MB upload ceiling, duplicate SHA-256 hashes, and expected count.

### Parse

```powershell
node --import tsx .\factstore-validation-kit\validate-corpus.mjs 'C:\Users\ma_pa\dev\Harrowgate_Document_Set' --parse
```

Runs the exact API parser and deterministic extractor. Zero claims is a warning, not a parse failure.

### Ingestion

Only after inventory and parse pass, and only against disposable local databases:

```powershell
node --import tsx .\factstore-validation-kit\validate-corpus.mjs 'C:\Users\ma_pa\dev\Harrowgate_Document_Set' --ingest
```

Ingestion verifies API health, upload response, document retrieval, review checkpoint, persisted facts, graph edges, and finding counts. It modifies the configured local database.

Set `FACTSTORE_API_URL` to override the default `http://127.0.0.1:8000`. `HARROWGATE_API_URL` remains a temporary compatibility alias.

## Reports

The runner writes:

- `factstore-validation-report.json`
- `factstore-validation-report.csv`

Reports contain filenames and hashes, not extracted document text. Redact sensitive filenames before sharing.

The exit code is nonzero for wrong expected count, failed files, checkpoint failures, or graph mismatches.
