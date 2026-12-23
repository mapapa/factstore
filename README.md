# FactStore

FactStore transforms unstructured documents into traceable, verifiable knowledge. It uses Fastify + TypeScript for application APIs, ArcadeDB for authoritative knowledge, PostgreSQL for LangGraph checkpoints, and React + Mantine + xyFlow for the workbench.

## Architecture

- `apps/api`: Fastify HTTP API, domain repository, parsers, LangGraph workflow.
- `apps/web`: React/Mantine UI and read-only xyFlow workflow visualization.
- ArcadeDB: documents, sections, assertions, entities, findings, decisions, audit events.
- PostgreSQL: LangGraph checkpoint and pending-write persistence only.
- `factstore-validation-kit`: local corpus inventory, parser, and ingestion validation.

See [Architecture](docs/ARCHITECTURE.md) for ownership and transaction boundaries.

## Development

Requires Node.js 24+, npm, and Docker Compose.

```powershell
npm install
docker compose up -d
npm run build
npm test
```

The same local values can be provided by the Docker Desktop commands:

```powershell
docker run -d --name arcadedb -p 2480:2480 -e 'ARCADEDB_SETTINGS=-Darcadedb.server.rootPassword=playwithdata' arcadedata/arcadedb:latest
docker run -d --name postgres -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres123 -e POSTGRES_DB=mydb -p 127.0.0.1:5432:5432 -v postgres_data:/var/lib/postgresql postgres:18
```

Create the ArcadeDB database once:

```powershell
$pair = 'root:playwithdata'
$auth = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($pair))
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:2480/api/v1/server' -Headers @{Authorization="Basic $auth"} -ContentType 'application/json' -Body '{"command":"create database harrowgate"}'
```

The database identifier `harrowgate` is intentionally retained for compatibility with existing installations. New deployments should choose an explicit database name and migrate data deliberately.

## Configuration

FactStore uses a shared `factstore.config.yaml` file for API and UI configuration. Database credentials remain server-only and are never sent to the browser.

Copy the example and edit local values:

```powershell
Copy-Item factstore.config.example.yaml factstore.config.yaml
```

The YAML file contains:

```yaml
api:
  url: http://127.0.0.1:8000
  demo: yes

processing:
  mode: demo

arcade:
  url: http://127.0.0.1:2480
  database: harrowgate
  username: root
  password: playwithdata

postgres:
  langGraphUrl: postgresql://postgres:postgres123@127.0.0.1:5432/mydb

llm:
  url: http://127.0.0.1:11434/v1
  model: llama3.2:3b
  timeoutMs: 120000
```

The API reads database and PostgreSQL settings from this file. Vite reads only `api.url` to configure the `/api` proxy. Environment variables take precedence over YAML values.

PowerShell environment overrides remain supported:

```powershell
$env:FACTSTORE_ARCADE_URL = 'http://127.0.0.1:2480'
$env:FACTSTORE_ARCADE_DATABASE = 'harrowgate'
$env:FACTSTORE_ARCADE_USERNAME = 'root'
$env:FACTSTORE_ARCADE_PASSWORD = 'playwithdata'
$env:FACTSTORE_LANGGRAPH_POSTGRES_URL = 'postgresql://postgres:postgres123@127.0.0.1:5432/mydb'
$env:FACTSTORE_DEMO = 'yes'
```

`FACTSTORE_AUTOSTART=no` disables API autostart for tests. Legacy `HARROWGATE_DEMO`, `HARROWGATE_AUTOSTART`, `ARCADE_*`, and `LANGGRAPH_POSTGRES_URL` values remain recognized as temporary aliases.

If the UI displays `Failed to execute 'json' on 'Response': Unexpected end of JSON input`, verify:

1. The API is running on `http://127.0.0.1:8000`.
2. `factstore.config.yaml` contains `api.demo: yes`.
3. The Vite proxy is running with `npm run dev:web`.

The UI now reports invalid/empty JSON responses with the request path and HTTP status instead of exposing the browser parser error.

### Optional LLM extraction

FactStore runs deterministic extraction by default. To enable the hybrid deterministic + LLM extraction layer, configure a supported OpenAI-compatible chat-completions endpoint:

```powershell
$env:FACTSTORE_LLM_URL = 'https://your-supported-model-endpoint.example/v1'
$env:FACTSTORE_LLM_MODEL = 'your-model-name'
$env:FACTSTORE_LLM_API_KEY = 'your-supported-token'
$env:FACTSTORE_LLM_TIMEOUT_MS = '30000'
```

For an OpenAI account, use:

```powershell
$env:FACTSTORE_LLM_URL = 'https://api.openai.com/v1'
$env:FACTSTORE_LLM_MODEL = 'gpt-4o-mini'
$env:FACTSTORE_LLM_API_KEY = '<newly-issued-openai-api-key>'
```

Set the key in the local shell or secret manager only. Never commit API keys. The key posted in chat has been exposed and should be revoked immediately; issue a new key before using it.

The current GitHub Copilot subscription does not expose a backend model endpoint or API key to this application by itself. If your organization provides a supported Copilot model endpoint and token, the same configuration can use it. Otherwise, leave `FACTSTORE_LLM_URL` unset and continue using deterministic extraction.

LLM output is Zod-validated. A generated fact is persisted only when its `evidence` is an exact substring of the source text. If the LLM call fails or returns invalid output, deterministic extraction remains available and the failure is reported as an extraction warning.

### Domain-specific extraction skills

FactStore selects a domain skill from the document classification:

- `legal`: contract parties, term, payment terms, liability cap, governing law, notice, warranty and signing authority.
- `finance`: revenue, EBITDA, operating profit, budget, actual, forecast, currency and reporting period.
- `hr`: leave entitlement, role, headcount, reporting line, allowance and effective date.
- `security`: RTO, RPO, password policy, MFA, data location, retention, incident and control facts.
- `operations`: site, supplier, production, capacity, lead time, sourcing and warranty.
- `governance`: board decisions, proposals, actions, risks, financial results and operational matters.
- `general`: generic evidence-grounded facts.

The selected skill supplies a domain-specific prompt, entity types, attribute vocabulary and Zod output schema. The generic provider remains the fallback. Filename routing currently selects the initial domain: board minutes use governance, annual reports and investor briefings use finance, and employee handbooks use HR. The document domain is stored on the document and passed to extraction; existing stored domains are not changed automatically.

Domain skill output must remain evidence-grounded. A skill can add domain structure, but it cannot invent facts or replace the source-text evidence check.

### Model-backed entity resolution

FactStore resolves extracted entity mentions with a deterministic normalizer plus an optional OpenAI-compatible model:

- Existing entity IDs and aliases are reused.
- New entities receive a canonical name and normalized ID.
- Entity type, aliases, confidence, resolution method, model and prompt version are persisted on `HGEntity`.
- Facts retain `entityId`, `entityType`, `entityResolutionMethod` and `entityConfidence`.
- If the model call fails, deterministic resolution remains available.

The same `FACTSTORE_LLM_URL`, `FACTSTORE_LLM_MODEL`, `FACTSTORE_LLM_API_KEY` and timeout settings configure entity resolution. Ollama works through `http://127.0.0.1:11434/v1`.

### Hugging Face embedding entity resolution

FactStore can optionally use a local Hugging Face ONNX embedding model for semantic entity matching:

```yaml
entityResolution:
  embeddingModel: onnx-community/all-MiniLM-L6-v2-ONNX
  threshold: 0.82
```

The model is downloaded lazily on first use and cached by Transformers.js. The resolver performs:

1. Exact normalized alias matching.
2. Hugging Face embedding similarity.
3. Optional Ollama/LLM adjudication.
4. Deterministic fallback.

Set `FACTSTORE_ENTITY_EMBEDDING_MODEL` and `FACTSTORE_ENTITY_EMBEDDING_THRESHOLD` to override YAML values. Remove `entityResolution` or leave `embeddingModel` unset to disable embeddings.

### Skills, prompts, agents and feedback registry

FactStore exposes a versioned registry through `GET /api/registry`:

- Domain skills and entity types
- Prompt versions
- Agent definitions
- Feedback count, average rating and acceptance metrics

Authenticated users can submit feedback through `POST /api/feedback`. Auditors can retrieve feedback rows through `GET /api/feedback`.

Feedback records contain target type/id, rating, accepted/rejected status, comment, skill, prompt version and model. This allows prompt/model/skill performance to be compared before promoting a new version.

The registry is currently a versioned configuration snapshot. Feedback is persisted in ArcadeDB. Automated promotion or A/B rollout is intentionally not enabled until sufficient reviewed feedback exists.

### Run with local Ollama

FactStore can use a local Ollama model through Ollama's OpenAI-compatible chat-completions endpoint. Ollama does not require an API key.

1. Install Ollama from the official Ollama installer for Windows.
2. Pull a model:

```powershell
ollama pull llama3.2:3b
```

3. Start Ollama:

```powershell
ollama serve
```

If `ollama serve` returns a port-bind error, Ollama is already running. Do not start a second server:

```powershell
Get-NetTCPConnection -LocalPort 11434 -State Listen
Invoke-RestMethod -Method Get -Uri 'http://127.0.0.1:11434/api/tags'
```

The second command should return the installed models. If Ollama is already running, continue with the FactStore environment configuration below.

Ollama normally listens at `http://127.0.0.1:11434`. Configure FactStore:

```powershell
$env:FACTSTORE_LLM_URL = 'http://127.0.0.1:11434/v1'
$env:FACTSTORE_LLM_MODEL = 'llama3.2:3b'
$env:FACTSTORE_LLM_TIMEOUT_MS = '120000'
Remove-Item Env:FACTSTORE_LLM_API_KEY -ErrorAction SilentlyContinue
```

Then start the API and UI:

```powershell
npm run dev:api
npm run dev:web
```

FactStore calls `http://127.0.0.1:11434/v1/chat/completions`. It uses the same hybrid flow as other OpenAI-compatible endpoints:

- Deterministic extraction remains the baseline.
- Ollama adds LLM fact extraction and PageIndex summaries.
- Zod validates structured output.
- Generated facts require exact evidence substrings from the source text.
- Ollama failures fall back to deterministic extraction and produce warnings.

To evaluate the Ollama provider:

```powershell
$env:FACTSTORE_LLM_URL = 'http://127.0.0.1:11434/v1'
$env:FACTSTORE_LLM_MODEL = 'llama3.2:3b'
$env:FACTSTORE_LLM_TIMEOUT_MS = '120000'
npm run evaluate:promptfoo
```

`npm run generate:evaluation` does not call Ollama. It parses the local corpus and creates deterministic datasets. Ollama is used only when `FACTSTORE_LLM_URL` is set and you run `npm run evaluate:promptfoo` or the FactStore API with hybrid extraction enabled.

If FactStore runs inside a Docker container and Ollama runs on the Windows host, use:

```powershell
$env:FACTSTORE_LLM_URL = 'http://host.docker.internal:11434/v1'
```

If Ollama runs in another Docker container on the same Compose network, use that container's service hostname instead, for example `http://ollama:11434/v1`.

Run the API and UI:

```powershell
npm run dev:api
npm run dev:web
```

Run the API and UI in two terminals:

```powershell
npm run dev:api
npm run dev:web
```

Or start both in one terminal:

```powershell
npm run dev:all
```

Open `http://127.0.0.1:5173`. The demo personas are loopback-only and are not production authentication.

## APIs

- `GET /api/health`
- `GET /api/me`
- `POST /api/demo/login`
- `POST /api/logout`
- `GET /api/overview`
- `GET /api/documents`
- `POST /api/documents`
- `GET /api/documents/:id`
- `GET /api/page-index`
- `GET /api/page-index/:id`
- `POST /api/page-index/search`
- `POST /api/page-index/:id/reindex`
- `POST /api/query`
- `POST /api/query-plan`
- `GET /api/findings`
- `GET /api/findings/:id/resolution`
- `POST /api/findings/:id/propose`
- `POST /api/findings/:id/decide`
- `GET /api/workflows`
- `GET /api/workflows/:id`
- `GET /api/workflows/:id/review-context`
- `POST /api/workflows/:id/recommend`
- `POST /api/workflows/:id/approve`
- `GET /api/graph`
- `GET /api/graph?query=&start=&depth=`
- `POST /api/graph/:id/suggestions`
- `POST /api/search-suggestions`
- `GET /api/knowledge-overview?query=&start=&depth=`
- `GET /api/registry`
- `POST /api/feedback`
- `GET /api/feedback`
- `POST /api/bootstrap`
- `GET /api/documents/:id/activity`
- `GET /api/audit`

Mutation requests require the session CSRF token. Authorization is enforced in Fastify and repository access paths, not by the frontend diagram.
Demo sessions are held in API memory, expire after one hour, and are lost on API restart. When a request reports an expired session, the UI prompts the user to sign in again.

`GET /api/workflows/:id/review-context` returns the authorized document, parsed sections, source-linked facts, visible related findings and their resolution details, recorded processing warnings, and an `acceptanceBlocked` flag. Findings are visible only when both documents are accessible; the blocker flag also accounts for findings the caller cannot inspect. Warning history can be incomplete for older processing. Warnings emitted during new workflow extraction are retained in the audit history, and available initialization warnings are included.

`GET /api/documents/:id/activity` returns document-scoped processing events, extraction guidance, coverage, non-declined source-linked claims, review and approval rationales, and current related findings with both source excerpts. A finding is returned only when both documents are accessible. It omits prompts, model responses, rejected-candidate details, raw errors and counts of inaccessible comparisons.

New extraction attempts record separate claim extraction, indexing, entity resolution and persistence timings, provider details where known, and per-section LLM request coverage. The extraction guidance registry ID identifies the domain guidance, not an immutable version of the entire assembled prompt. Coverage means text was sent in successful requests, not that the model understood it or found every claim; rule-based processing is identified separately. Coverage reflects the latest recorded coverage, which may belong to an attempt whose later steps failed; existing claims can instead be reused. Index method and fallback counts describe generated results, which might not yet be persisted. Attempts have identifiers, but repeated events alone do not prove an automatic retry or recovery. Older histories may lack these details; no historical coverage or timestamps are inferred.

The document activity statistics summarize accessible current findings and the latest recorded duration for each step. Durations overlap and must not be added. For newly ingested documents, the workflow lifecycle runs from recorded parsing start to recorded approval; older histories fall back to extraction start. File transfer is excluded. Human review and approval waits use submission events recorded by new workflows; earlier histories may not provide these boundaries. Provider-reported tokens from claim extraction, section indexing and entity resolution are recorded per attempt, including failures when available, and summed without double-counting nested bootstrap usage scopes. Missing or partial provider usage is unavailable, not zero; totals can be incomplete and are not billing figures.

Reviewers can propose document evaluation labels in the activity page or import JSON; a different approver must approve or reject them. Labels do not change business claims or findings. Each proposal stores an immutable snapshot of the active claims and recorded comparison outcomes when submitted; scores from pending or rejected labels are not approved ground truth. Selected sections must be fully labelled, including expected claims the extractor missed. Claim matching is case-insensitive exact matching of entity, attribute, value, modality and evidence. Comparison scoring evaluates labelled claim pairs against recorded findings; `NONE` means no finding is recorded, not proof that no discrepancy exists. Conflicting recorded classifications are excluded as ambiguous. Empty precision or recall denominators are shown as undefined. Both documents of each labelled pair must be accessible to propose, inspect or approve its evaluation.

Imported JSON uses `{"sections":[{"sectionId":"section-id","expected":[{"entity":"Acme","attribute":"revenue","value":"10","modality":"actual","evidence":"Acme revenue is 10."}]}],"comparisons":[{"sourceFactId":"source-fact-id","peerDocumentId":"peer-document-id","peerFactId":"peer-fact-id","expected":"CONTRADICTION"}]}`. IDs can be obtained from the scoped document API. Sections or comparisons may be empty, but not both; expected evidence must occur exactly in its source section. The maximum request size is 64 KB.

The printable activity report uses the same scoped data as the page, including source evidence, recorded decisions, reconsiderations, evaluation labels and snapshots. Use **Print / save report as PDF** in the document activity page and choose a printer or PDF destination. It excludes inaccessible comparisons, prompts, model responses and rejected extraction candidates; treat the resulting file as sensitive document data.

The Document activity page can replay a snapshot of its recorded events at a fixed pace. Replay is a read-only presentation, not a workflow rerun or a reconstruction of actual processing speed; reset the replay to include newly recorded events.

Document approval requires an independent approver and a recorded reviewer recommendation and rationale. If unresolved findings block an acceptance recommendation, `POST /api/workflows/:id/approve` returns HTTP 409 before resuming the checkpoint; the finalization check still applies. Approving a recommendation to reject rejects the document, and rejecting a recommendation also rejects it rather than returning it for review.

`POST /api/bootstrap` is administrator-only. It accepts `directory` or `files`, optional `department` and `classification`, and a `reset` boolean. Reset requests require `confirm: "DELETE ALL FACTSTORE DATA"`.

`POST /api/query-plan` accepts a natural-language `prompt` and optional domain. It returns a Zod-validated typed query plan, source-grounded fact hits and warnings. The LLM never generates SQL.

The question query-plan agent uses the selected domain skill's prompt, entity types and attribute vocabulary. The repository executes the plan with parameterized, read-only ArcadeDB access. The current deterministic fallback recognizes common entity/attribute/date patterns.

The graph endpoint supports authorized node search and 0-4 hop traversal. `query` searches node IDs, types and labels; `start` anchors traversal at a node ID; `depth` controls expansion.

The knowledge graph automatically requests search suggestions for a selected document. With `purpose=business`, `POST /api/graph/:id/suggestions` uses the configured local Ollama endpoint to rank up to five extracted-fact topics and returns their graph-node anchors. Existing clients without that option still receive graph-label suggestions. The endpoint requires query permission and document access. It does not send labels to non-local model endpoints, and reports model or configuration errors instead of fabricating suggestions.

`POST /api/search-suggestions` supports `page-index`, `overview`, `evidence`, and `source-sections` kinds. The UI asks local Ollama to rank document-grounded business topics, not generic locations. Document map suggestions use facts and indexed terms from the selected document, although the search spans all authorized documents. Source-section suggestions match actual text in the document under review. Graph suggestions focus matching fact nodes and respect the current filters. Evidence suggestions are questions based on accessible extracted facts; selecting one uses `POST /api/query-plan/suggestion` to retrieve that exact source-linked fact without relying on model-generated query plans. Typed evidence questions still use the query planner and may include pending or rejected documents; an unfocused plan is rejected rather than returning unrelated facts. Suggestions do not imply that a fact is approved.

Knowledge summary and Explore all connections request `overview` suggestions with `purpose: "business"`. Ollama ranks informative extracted facts for a portfolio manager, and the response includes graph-node choices with their associated entity where available. Selecting a choice focuses the corresponding fact, including facts beyond the initial graph display limit. Suggestions are not investment advice or verified conclusions; no informative extracted facts means no suggestions. Clients without that option retain the existing label-suggestion behavior.

The knowledge overview endpoint returns a domain-first graph containing Domain, Document, Section, Claim, Fact and Concept nodes. It is authorization-filtered by the current principal.

The **Dense graph** page uses AntV G6 for high-volume graph exploration. It sends domain, entity-type, depth and node-limit filters to the authorization-filtered backend endpoint. xyFlow remains the renderer for workflow and claim-resolution diagrams.

The discrepancies page compares the source claims and lets a reviewer recommend accepting or declining the incoming claim with a rationale. An independent approver confirms that recommendation or sends it back for revision. Confirmation records the claim decision and resolves the finding; declining the recommendation leaves the finding open and does not change the claim. A confirmed declined claim is excluded from normal fact retrieval, graph projections and future conflict comparisons, but remains available in the review context and original source text. Graphs also omit map entries for sections containing declined claims; the Document map itself searches source text and can still show those passages. A later independently approved decision on another finding can change the same claim's status. Older resolution proposals without a claim recommendation remain valid and do not change a claim's status.

The **Declined claims** page lists currently declined and previously declined claims within the user's document scope, with evidence, the original discrepancy and reconsideration history. A reviewer can request restoration with a reason; a different approver or administrator can approve it or keep the claim declined. An approved restoration makes the claim available to normal search and graphs again, but does not automatically check for differences with newer claims. The original decision and all reconsideration records remain intact. Access to the original discrepancy and reconsideration requires access to both documents; pending requests block other decisions that would change the claim. As elsewhere in the demo, personas are not real authentication.

The xyFlow resolution graph is read-only. Canvas interactions never mutate findings; mutations remain authorized Fastify API operations. `POST /api/findings/:id/propose` accepts an optional `claimRecommendation` of `accept` or `decline` alongside the existing `note`; `POST /api/findings/:id/decide` confirms or sends back that recommendation. Existing note-only clients remain supported. `GET /api/declined-claims` lists scoped claims and history, `POST /api/claims/:id/reconsider` requests restoration with `findingId` and `reason`, and `POST /api/claim-reconsiderations/:id/decide` decides it with `approve` and `reason`.

PageIndex entries are persisted in ArcadeDB as `HGPageIndex` vertices linked to documents and source sections. When configured, the LLM creates structured title, summary, keywords and hierarchy metadata. The original section text remains stored for evidence navigation.

## Validation

Inventory and parser checks do not mutate databases:

```powershell
node --import tsx .\factstore-validation-kit\validate-corpus.mjs 'C:\Users\ma_pa\dev\Harrowgate_Document_Set' --parse --expected 25
```

Ingestion is explicitly opt-in and requires a disposable local API/database:

```powershell
node --import tsx .\factstore-validation-kit\validate-corpus.mjs 'C:\Users\ma_pa\dev\Harrowgate_Document_Set' --ingest --expected 25
```

The runner writes `factstore-validation-report.json` and `.csv`. It distinguishes technical parsing success from semantic extraction accuracy and never modifies source documents.

### Generate evaluation datasets from the local corpus

The provided 25-document corpus can be parsed without database writes and converted into machine-readable evaluation datasets:

```powershell
npm run generate:evaluation
```

This command reads `data/` and writes:

- `apps/api/evaluation/corpus/corpus-inventory.json` and `.csv`
- `apps/api/evaluation/corpus/corpus-evaluation-cases.json`
- `apps/api/evaluation/corpus/corpus-evaluation-cases-sample.json`
- `apps/api/evaluation/corpus/contradiction-golden-cases.json` and `.csv`
- `apps/api/evaluation/corpus/contradiction-review-queue.json` and `.csv`
- `apps/api/evaluation/corpus/dataset-manifest.json`

The full evaluation file contains 13,731 source-section cases. The sample contains one representative case per numbered document. The contradiction dataset contains 33 genuine contradictions, 4 legitimate updates and 9 non-conflict traps from the interviewer answer key.

The generated extraction facts and PageIndex metadata are deterministic baselines, not semantic ground truth. Human review is required before they are used as gold labels. The contradiction labels also require source-evidence review.

The review queue links each answer-key label to ranked source-section candidates. It contains 46 cases and preserves `pending` review status, empty expected-fact fields and nullable expected classification/resolution fields. Reviewers should verify evidence and fill those fields before generating semantic gold labels.

Run the representative corpus evaluation:

```powershell
npm run evaluate -- evaluation/corpus/corpus-evaluation-cases-sample.json
```

Run the full parsed corpus evaluation:

```powershell
npm run evaluate -- evaluation/corpus/corpus-evaluation-cases.json
```

## Agent evaluation

FactStore uses Promptfoo for model/prompt evaluation and a TypeScript framework for system metrics.

Run deterministic system evaluation:

```powershell
npm run evaluate -- apps/api/evaluation/golden-cases.json
```

Run Promptfoo extraction and PageIndex evaluations:

```powershell
$env:FACTSTORE_LLM_URL = 'https://api.openai.com/v1'
$env:FACTSTORE_LLM_MODEL = 'gpt-4o-mini'
$env:FACTSTORE_LLM_API_KEY = '<new-openai-api-key>'
npm run evaluate:promptfoo
```

The system evaluator emits `factstore-evaluation-report.json` and `.csv`, and exits nonzero when configured thresholds fail. Promptfoo emits JSON reports under `apps/api/evaluation/`.

Evaluation covers:

- Extraction precision, recall, F1 and evidence-match rate.
- PageIndex summary relevance, hierarchy correctness and keyword recall.
- Contradiction true-positive and false-positive rates.
- Retrieval Recall@K, MRR and evidence relevance.
- Graph traversal.
- LLM latency, token usage, cost and failure rate.

A real model evaluation requires a new active API key; never use an exposed key.

Run workflow checkpoint evaluation against PostgreSQL:

```powershell
$env:FACTSTORE_LANGGRAPH_POSTGRES_URL = 'postgresql://postgres:postgres123@127.0.0.1:5432/mydb'
npm run evaluate:workflow
```

This verifies review-interrupt resume, checkpoint durability across service recreation, self-approval rejection and independent approval completion.

Set `FACTSTORE_EVAL_INPUT_COST_PER_1K` and `FACTSTORE_EVAL_OUTPUT_COST_PER_1K` to calculate LLM cost from provider-reported token usage.

## Document processing rules

FactStore applies a deterministic rule sequence:

1. Accept only PDF, DOCX and XLSX files up to 15 MB with extractable text.
2. Preserve document ID, section/location, original evidence, filename and SHA-256.
3. Select a domain skill by filename; unknown domains use general.
4. Run deterministic extraction, then optional LLM extraction. Zod validates output and evidence must occur exactly in source text.
5. Resolve entities by exact normalized alias, optional Hugging Face embeddings, optional LLM adjudication and deterministic fallback.
6. Compare facts only for the same entity and attribute, within authorized department/classification scope.
7. Apply conflict precedence:
   - Same document or same value: no finding.
   - Different effective dates: legitimate update.
   - Unknown modality: uncertain.
   - Same modality: contradiction.
   - Different modality: apparent difference.
8. Require reviewer recommendation and independent approver decision. Unresolved findings block acceptance.
9. Retain actor, timestamp, rationale, source evidence and audit events.

FactRecord persists unit, jurisdiction, scope and version. The conflict classifier distinguishes scope/jurisdiction differences. Conflict precedence is configurable through `factstore.config.yaml`:

```yaml
conflictRules:
  - id: same-document
    priority: 10
    kind: NONE
    condition: same_document
  - id: same-value
    priority: 20
    kind: NONE
    condition: same_value
  - id: different-scope
    priority: 30
    kind: APPARENT_DIFFERENCE
    condition: different_scope
  - id: different-effective-date
    priority: 40
    kind: LEGITIMATE_UPDATE
    condition: different_effective_date
  - id: unknown-modality
    priority: 50
    kind: UNCERTAIN
    condition: unknown_modality
  - id: same-modality
    priority: 60
    kind: CONTRADICTION
    condition: same_modality
  - id: different-modality
    priority: 70
    kind: APPARENT_DIFFERENCE
    condition: different_modality
```

## Reset and bootstrap

FactStore can reset the configured ArcadeDB and PostgreSQL databases and ingest a directory or explicit file list.

The reset is irreversible and only available to an administrator through the UI. The CLI requires explicit confirmation.

CLI:

```powershell
npm run bootstrap -- --directory 'C:\Users\ma_pa\dev\factstore\data'
npm run bootstrap -- --files 'C:\path\policy.docx,C:\path\accounts.xlsx'
npm run bootstrap -- --directory 'C:\path\documents' --reset --confirm
```

The `--reset --confirm` form:

- Deletes FactStore business vertices/documents from ArcadeDB.
- Deletes LangGraph checkpoint and pending-write rows from PostgreSQL.
- Keeps database schemas and database names.
- Ingests the requested PDF/DOCX/XLSX files afterward.

Use only against disposable local databases. The CLI reads `FACTSTORE_ARCADE_*` and `FACTSTORE_LANGGRAPH_POSTGRES_URL`; legacy `ARCADE_*` and `LANGGRAPH_POSTGRES_URL` aliases remain supported.

The UI provides the same workflow on the **Initialize FactStore** page. Use the browser directory picker to select documents. The reset requires the exact confirmation phrase `DELETE ALL FACTSTORE DATA`.

For local demos, `processing.mode: demo` applies deterministic fact extraction to every section and, when configured, uses Ollama on up to 12 evenly sampled text windows of at most 2,800 characters each, requesting at most 10 facts per window. To increase coverage for future processing, set `processing.demoMaxWindows: 36` in the server configuration or set `FACTSTORE_DEMO_MAX_WINDOWS=36` before starting the API or bootstrap CLI. The environment variable takes precedence; only 12 and 36 are supported. Higher coverage requires more model calls, time and tokens, and still may not cover an entire document.

Demo LLM inputs label source fragments. A candidate must identify its fragment and provide exact evidence occurring unambiguously in one source section and containing the entity and value; labels themselves are not evidence. An ISO-style effective date is removed with a warning if its year does not appear in the source fragment. Warnings report invalid fields, evidence and label rejection categories without including source text, plus sections fully, partially or not covered by the LLM and model failures. Dates, scope, modality and the interpretation of a quote still require human review. "Fully covered" means the section text was sent to a successful model call, not that every fact was extracted. Rule checks, sampling and the per-window fact limit do not guarantee completeness. Entity resolution remains deterministic. Ollama also generates PageIndex summaries for the first 50 meaningful sections; remaining sections use deterministic PageIndex metadata. Full mode uses the configured extraction and optional embedding providers without the demo sampling limit. Configuration and routing changes apply to new processing only; they do not automatically reprocess existing documents or workflows.

Document processing uses a bounded worker pool. The UI's **Parallel documents** setting accepts 1 (sequential), 2, 4 (default), or 8 workers. Per-file failures are isolated, and the final result preserves the original selected-file order.

## Organize a raw document directory

For a local demo, FactStore can classify a raw document dump and copy it into a structured document store:

```powershell
npm run organize -- --source 'C:\Users\ma_pa\dev\factstore\data' --target 'C:\Users\ma_pa\dev\factstore\organized'
```

The default is a dry run. Add `--apply` to copy files:

```powershell
npm run organize -- --source 'C:\Users\ma_pa\dev\factstore\data' --target 'C:\Users\ma_pa\dev\factstore\organized' --apply
```

The organizer creates:

```text
target/<department>/<classification>/<domain>/<filename>
```

It uses deterministic filename/content signals and optional LLM classification, preserves source files, rejects collisions, and writes `document-organizer-report.json` and `.csv` in the repository root.

## Organize a raw document directory

FactStore can classify a raw document dump and copy it into a structured local store:

```powershell
npm run organize -- --source 'C:\Users\ma_pa\dev\factstore\data' --target 'C:\Users\ma_pa\dev\factstore\organized'
```

The default is a dry run. Add `--apply` to copy files:

```powershell
npm run organize -- --source 'C:\Users\ma_pa\dev\factstore\data' --target 'C:\Users\ma_pa\dev\factstore\organized' --apply
```

Files are copied into:

```text
target/<department>/<classification>/<domain>/<filename>
```

The organizer uses deterministic filename/content signals and optional LLM classification. It preserves source files, rejects collisions, and writes `document-organizer-report.json` and `.csv`.

Each initialization creates a persistent run and event audit:

- `GET /api/bootstrap/:id` returns run status and events.
- `GET /api/bootstrap/:id/events` streams live SSE progress.
- Reset preserves bootstrap run/event records so initialization history survives database reset.
- Events include queued, resetting, discovering, parsing, ingesting, completed and failed transitions.
- File events include filename, document ID and failure details.
- The upload API responds immediately with a run ID and processes in the background.
- The UI receives live SSE phase transitions and per-file events.
- The final completion event includes documents, entities, facts, claims, conflicts, pending conflicts, tokens and estimated cost.

The UI's **Browse document directory** button opens the browser directory picker. Selected files are uploaded to the API; no absolute server path is required.

## Compatibility

Existing data identifiers are intentionally retained:

- ArcadeDB vertex/edge type names (`HGDocument`, `HGSection`, `HGFact`, and related types).
- The persisted tenant identifier `harrowgate`.
- Existing LangGraph thread IDs using `harrowgate-document-<document-id>`.
- Existing database/user names in the local Compose configuration.

These identifiers are migration compatibility values, not current product branding.
