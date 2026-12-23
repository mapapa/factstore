import {
  Accordion,
  Alert,
  Badge,
  Box,
  Code,
  Group,
  List,
  Paper,
  Stack,
  Text,
  Timeline,
  Title,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconBook,
  IconDatabase,
  IconGitBranch,
  IconShield,
  IconSparkles,
} from '@tabler/icons-react';
import DemoWorkflowCanvas from './DemoWorkflowCanvas';

export default function Documentation() {
  return (
    <Stack>
      <Paper withBorder p="xl">
        <Group>
          <IconBook size={28} />
          <Title order={2}>FactStore system guide</Title>
        </Group>
        <Text c="dimmed" mt="sm">
          A detailed operational and architectural guide for the document intelligence platform
          built in this repository.
        </Text>
      </Paper>
      <Alert color="orange" icon={<IconAlertTriangle />}>
        Demo mode combines deterministic extraction with bounded Ollama fact extraction and
        PageIndex summaries when configured. Entity resolution remains deterministic. Full mode
        removes the demo sampling limit and supports optional embedding-based entity resolution.
      </Alert>
      <Paper withBorder p="xl">
        <Title order={3}>First-time guide: how facts are extracted</Title>
        <Text c="dimmed" mt="sm">
          Follow the paths below from a source file to candidate facts and human decisions. The
          branches for rules and the language model can both contribute; a candidate is not
          automatically a verified fact. Use the diagram controls to zoom and pan.
        </Text>
        <DemoWorkflowCanvas kind="extraction-detail" />
        <Stack gap="md" mt="lg">
          <Box>
            <Title order={4}>1. Start with a new document</Title>
            <Text size="sm" mt="xs">
              In <b>Documents</b>, choose the department and classification, then select{' '}
              <b>Upload document</b>. Authorized administrators can alternatively use{' '}
              <b>Initialize FactStore</b> for multiple files. Leave its reset option unchecked to
              preserve existing data: reset deletes business data and workflow checkpoints. Uploads
              accept PDF, DOCX and XLSX up to 15 MB.
            </Text>
            <Text size="sm" mt="xs">
              Processing stores the document metadata and parsed section text, not the original
              uploaded file bytes. Keep your original file separately.
            </Text>
          </Box>
          <Box>
            <Title order={4}>2. Turn the file into source-located sections</Title>
            <List spacing="xs" size="sm" mt="xs">
              <List.Item>
                <b>PDF:</b> text is extracted page by page, for example <Code>page:3</Code>. The
                first 500 pages and up to 50,000 characters per page are read. Scanned or image-only
                pages need OCR, which is not currently implemented.
              </List.Item>
              <List.Item>
                <b>DOCX:</b> extracted raw text is split into paragraph-like sections, for example{' '}
                <Code>paragraph:17</Code>. Layout and relationships between separate paragraphs are
                not automatically preserved.
              </List.Item>
              <List.Item>
                <b>XLSX:</b> each nonempty sheet row becomes text with a location such as{' '}
                <Code>sheet:Budget:row:4</Code>. Cells are joined as text; row numbers above 15,000
                and characters beyond 10,000 per row are ignored. A header in another row is not
                automatically part of the row&apos;s evidence.
              </List.Item>
            </List>
            <Text size="sm" mt="xs">
              The filename selects the domain skill using fixed keywords, not a content classifier:
              for example, board minutes select governance, annual reports and investor briefings
              select finance, and &quot;contract&quot; selects legal; an unrecognized name uses
              general. The selected skill appears in Documents; existing document domains are not
              automatically changed.
            </Text>
          </Box>
          <Box>
            <Title order={4}>3. Look for candidate facts</Title>
            <Text size="sm" mt="xs">
              In demo mode, deterministic rules check every parsed section for a limited set of
              patterns, such as <Code>RTO: 4 hours</Code> or <Code>revenue: £4.2 million</Code>.
              They do not understand every sentence, table, or domain concept. A statement that does
              not match a rule can still be found by the configured model.
            </Text>
            <Text size="sm" mt="xs">
              When Ollama is configured, demo mode additionally samples up to 12 evenly distributed
              text windows by default, or up to 36 if the server administrator opts in. Each window
              is at most 2,800 characters, including section labels, and requests up to 10 facts. A
              window may contain parts of multiple sections. Unsampled sections still get rule
              checks, but sampling cannot guarantee all facts are found. In full mode the configured
              hybrid extractor works section by section rather than using the demo sampling limit;
              it can take longer and may also use optional embedding-based entity resolution.
            </Text>
            <Text size="sm" mt="xs">
              If the model fails, demo processing retains the rule-based results and reports
              warnings; after two consecutive model failures it stops making further demo extraction
              calls. When no model is configured, only the rules run.
            </Text>
          </Box>
          <Box>
            <Title order={4}>4. Check the evidence and connect the results</Title>
            <Text size="sm" mt="xs">
              Model responses are checked against a structured schema. In demo mode, an LLM
              candidate must identify its labeled fragment and include a contiguous quote that
              occurs exactly and unambiguously in one source section; the quote must contain the
              entity and value. Warnings categorize rejected candidates without displaying source
              text. Unsupported or ambiguous candidates are rejected. Matching evidence is a
              guardrail, not proof that the interpretation is correct or complete. Review dates,
              scope and modality against the source as well.
            </Text>
            <Text size="sm" mt="xs">
              Consider a fictional DOCX paragraph:{' '}
              <Code>Northstar Limited reported annual revenue of £4.2 million in 2025.</Code> If the
              model returns and passes validation for this statement, a candidate could have entity{' '}
              <b>Northstar Limited</b>, attribute <b>revenue</b>, value <b>£4.2 million</b>, and
              that original sentence as evidence, linked to the document and paragraph. This is an
              illustration, not a claim that the system has extracted or saved this fact.
            </Text>
            <Text size="sm" mt="xs">
              FactStore links extracted facts to source sections and resolved entities in ArcadeDB.
              Modality and date may be unknown or empty; unit, scope, jurisdiction, confidence and
              version may be absent. Facts with matching entities and attributes can be compared,
              subject to department and classification boundaries; different values do not always
              mean a contradiction.
            </Text>
          </Box>
          <Box>
            <Title order={4}>5. Understand the document map and human review</Title>
            <Text size="sm" mt="xs">
              PageIndex is a separate map of section titles, summaries and keywords, not the fact
              extractor. In demo mode, when the LLM is available, up to the first 50 sections with
              at least 80 characters may receive LLM summaries; other sections normally use
              deterministic metadata. PageIndex failures can leave entries missing. A document
              count, a summary or token usage does not prove that any facts were extracted.
            </Text>
            <Text size="sm" mt="xs">
              Candidate comparison is followed by a reviewer recommendation and a separate decision
              by an independent approver, even when no finding is raised. Unresolved findings block
              acceptance. Review and approval do not run fact extraction again.
            </Text>
          </Box>
          <Box>
            <Title order={4}>6. Check what actually happened</Title>
            <List type="ordered" spacing="xs" size="sm" mt="xs">
              <List.Item>
                In <b>Documents</b>, select <b>Inspect</b> for a document. The panel lists saved
                fact attributes, values and evidence, or shows an empty message. An empty panel
                means there are no saved facts visible for that document, not that it has no text.
              </List.Item>
              <List.Item>
                Open <b>Document activity</b> from Documents, initialization or the navigation menu.
                It shows recorded stage timings and attempts, provider-reported extraction, indexing
                and entity-resolution token usage when available, extraction guidance, LLM request
                coverage, source-linked claims, accessible comparisons and human decisions. Coverage
                means text sent in successful requests, not proof of understanding or completeness.
                Token figures can be incomplete; comparison counts are not accuracy or recall
                metrics. Reviewers can propose fully labelled sections and claim pairs in the UI or
                import JSON; a different approver confirms or rejects the labels. Evaluation scores
                reflect the snapshot at proposal and do not change business claims. Use Print / save
                report as PDF to export the scoped story. Comparisons show their current state, not
                their past state at each event, and require access to both documents. Existing
                claims may be reused and extracted claims still need evidence review. Select{' '}
                <b>Replay story</b>, then <b>Play Slideshow</b>, to step through a snapshot of
                events; replay uses a fixed pace, not the original processing speed. Reset to
                include newer events. Older histories may be incomplete.
              </List.Item>
              <List.Item>
                Open <b>Review and approval</b>, select the document by name, and use the human
                review node or the details button to inspect source sections, facts, related
                findings and recorded warnings. Open a finding from that panel to resolve it, then
                return to the document review. The <b>Document map</b> also browses indexed
                sections.
              </List.Item>
              <List.Item>
                During initialization, check the per-document progress and extraction or PageIndex
                warnings. Extraction coverage warnings distinguish fully, partially and uncovered
                sections; warnings are also logged by the API. A completed processing step or a
                workflow awaiting review does not guarantee complete extraction.
              </List.Item>
            </List>
            <Alert color="blue" mt="sm">
              The improved extractor applies to future processing. Existing documents are not
              automatically reprocessed after an update, and reviewing their workflows will not
              create missing facts. Do not reset the databases to check extraction.
            </Alert>
            <Text size="sm" mt="sm">
              A reviewer recommends acceptance or rejection. The independent approver sees that
              recommendation and its rationale. Approving a rejection rejects the document;
              rejecting a recommendation also rejects it rather than returning it for review.
              Unresolved findings block acceptance, not rejection. Warning history for older
              processing may be incomplete.
            </Text>
          </Box>
        </Stack>
      </Paper>
      <Paper withBorder p="xl">
        <Title order={3}>The 30-second demo story</Title>
        <Text c="dimmed" mt="sm">
          FactStore does not ask users to search a database. Users ask in natural language, while
          FactStore converts the request into a typed query plan, retrieves source-grounded facts,
          and shows the evidence behind every answer.
        </Text>
        <List type="ordered" spacing="sm" mt="md">
          <List.Item>Upload documents and preserve their source locations.</List.Item>
          <List.Item>
            Extract structured claims with entity, attribute, value and available context such as
            modality, effective date and scope.
          </List.Item>
          <List.Item>
            Resolve entities and connect claims to documents, sections, concepts and evidence.
          </List.Item>
          <List.Item>
            Compare claims without assuming every difference is a contradiction.
          </List.Item>
          <List.Item>
            Require reviewer recommendation and independent approver decision before finalization.
          </List.Item>
        </List>
        <DemoWorkflowCanvas kind="pipeline" />
      </Paper>
      <Paper withBorder p="xl">
        <Title order={3}>An illustrative story: did revenue miss the plan?</Title>
        <Text c="dimmed" mt="sm">
          Imagine a portfolio leader asking: “Did FY2026 revenue meet the plan?” FactStore starts
          with the evidence, not a guessed answer.
        </Text>
        <Text size="sm" mt="sm">
          The Annual Report says actual FY2026 revenue reached £61.4 million on page 3. The
          July-November 2025 Board Minutes say the FY2026 budget assumes revenue of £63.0 million in
          paragraph 17. These source excerpts illustrate what could happen if both statements are
          extracted; the diagram is not a report of saved facts or completed processing.
        </Text>
        <Text size="sm" mt="sm">
          If both statements are extracted and resolved to the same entity, the actual-versus-budget
          distinction can lead to an apparent-difference finding rather than a contradiction. A
          reviewer and an independent approver would then consider the evidence and rationale.
        </Text>
        <DemoWorkflowCanvas kind="example" />
      </Paper>
      <Paper withBorder p="xl">
        <Title order={3}>An illustrative journey: upload to audited decision</Title>
        <Text c="dimmed" mt="sm">
          Follow one document through the full FactStore journey. This story connects ingestion,
          source preservation, PageIndex, claim extraction, validation, entity resolution, conflict
          comparison, human review, independent approval and audit.
        </Text>
        <Text size="sm" mt="sm">
          Imagine the fictional Northstar statement above is uploaded and extracted successfully.
          The diagram shows a possible path through validation, entity resolution and comparison
          with another claim. A finding is not guaranteed; the document still proceeds to separate
          review and approval when none is found.
        </Text>
        <DemoWorkflowCanvas kind="complete-story" />
      </Paper>
      <Accordion variant="separated" defaultValue="architecture">
        <Accordion.Item value="architecture">
          <Accordion.Control>1. Architecture and ownership</Accordion.Control>
          <Accordion.Panel>
            <Timeline active={5} bulletSize={24}>
              <Timeline.Item bullet={<IconSparkles />} title="React + Mantine frontend">
                <Text size="sm">
                  The UI communicates exclusively through Fastify APIs. It never writes directly to
                  ArcadeDB or PostgreSQL.
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconShield />} title="Fastify application boundary">
                <Text size="sm">
                  Routes validate input, enforce CSRF/session authorization, and translate domain
                  errors into HTTP responses.
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconDatabase />} title="ArcadeDB knowledge authority">
                <Text size="sm">
                  Documents, sections, assertions, entities, relationships, findings, decisions and
                  audit events are authoritative in ArcadeDB.
                </Text>
              </Timeline.Item>
              <Timeline.Item bullet={<IconGitBranch />} title="PostgreSQL checkpoint authority">
                <Text size="sm">
                  PostgreSQL stores LangGraph checkpoints and pending writes only. It does not
                  independently own business facts.
                </Text>
              </Timeline.Item>
            </Timeline>
            <DemoWorkflowCanvas kind="architecture" />
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="pipeline">
          <Accordion.Control>2. Document intelligence pipeline</Accordion.Control>
          <Accordion.Panel>
            <List type="ordered" spacing="sm">
              <List.Item>Upload PDF, DOCX or XLSX through the authorized multipart API.</List.Item>
              <List.Item>Parse into section-level text and source locations.</List.Item>
              <List.Item>
                Run deterministic extraction and, when configured, LLM extraction. Demo mode samples
                up to 12 text windows for Ollama by default (or 36 when configured); full mode
                processes sections without that demo limit.
              </List.Item>
              <List.Item>
                Build a source PageIndex over document locations and extracted facts.
              </List.Item>
              <List.Item>Resolve entities and create native ArcadeDB vertices and edges.</List.Item>
              <List.Item>Retrieve candidate facts and verify possible contradictions.</List.Item>
              <List.Item>
                Interrupt for reviewer recommendation, then independent approver decision.
              </List.Item>
              <List.Item>Finalize the document and retain audit/decision provenance.</List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="rules">
          <Accordion.Control>3. Processing rules and precedence</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              FactStore applies a deterministic rule sequence. Rules are code-defined today, not
              user-configurable.
            </Text>
            <List type="ordered" spacing="sm" mt="sm">
              <List.Item>
                <b>Input eligibility:</b> PDF, DOCX or XLSX; 15 MB maximum; at least one extractable
                section.
              </List.Item>
              <List.Item>
                <b>Source preservation:</b> retain document ID, section/location, original evidence,
                filename and SHA-256.
              </List.Item>
              <List.Item>
                <b>Domain routing:</b> filename signals select legal, finance, HR, security,
                operations, governance or general. Unknown files use general.
              </List.Item>
              <List.Item>
                <b>Extraction:</b> demo mode checks all sections with deterministic rules and
                samples up to 12 windows with Ollama by default (or 36 when configured). LLM facts
                require exact single-section evidence containing the entity and value. Warnings
                identify incomplete LLM coverage and failures. Full mode runs configured hybrid
                extraction per section.
              </List.Item>
              <List.Item>
                <b>Entity resolution:</b> exact normalized alias, then optional Hugging Face
                embedding similarity, then optional LLM adjudication; deterministic fallback
                remains.
              </List.Item>
              <List.Item>
                <b>Candidate retrieval:</b> compare facts only for the same entity and attribute,
                within authorized department/classification scope, and exclude rejected prior
                documents.
              </List.Item>
              <List.Item>
                <b>Conflict precedence:</b> same document or same value means no finding; differing
                effective dates mean legitimate update; unknown modality means uncertain; matching
                modality means contradiction; differing modality means apparent difference.
              </List.Item>
              <List.Item>
                <b>Human control:</b> reviewer recommendation and independent approver decision are
                separate. Unresolved findings block acceptance.
              </List.Item>
              <List.Item>
                <b>Audit:</b> upload, extraction warnings, workflow transitions, findings, decisions
                and bootstrap events retain actor, timestamp and details.
              </List.Item>
            </List>
            <Alert color="teal" mt="md">
              FactRecord now persists unit, jurisdiction, scope and version. Scope/jurisdiction
              differences are classified before same-modality contradictions. Conflict precedence is
              configurable in factstore.config.yaml.
            </Alert>
            <DemoWorkflowCanvas kind="rules" />
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="facts">
          <Accordion.Control>4. What FactStore extracts</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              A claim is a source-grounded statement. A fact is a normalized claim retained for
              retrieval and graph construction. Facts preserve source and evidence along with
              available structured fields:
            </Text>
            <List spacing="xs" mt="sm">
              <List.Item>Source document ID and source section/location</List.Item>
              <List.Item>Original evidence text</List.Item>
              <List.Item>Entity, attribute, value and modality</List.Item>
              <List.Item>Effective date when available</List.Item>
              <List.Item>
                Unit, jurisdiction, scope, extraction method, confidence and version when available
              </List.Item>
            </List>
            <Text size="sm" mt="sm">
              Domain skills provide model vocabulary and schemas; they do not guarantee extraction.
              Security targets RTO, RPO, MFA, data location, retention and incident facts. Finance
              extracts revenue, EBITDA, budget, actual and reporting-period facts. Legal extracts
              terms, payment, liability, governing law and authority. HR extracts leave, role,
              headcount and reporting-line facts. Operations extracts suppliers, capacity, lead
              time, sourcing and warranty facts.
            </Text>
            <DemoWorkflowCanvas kind="facts" />
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="resolution">
          <Accordion.Control>5. How claim conflicts are resolved</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              FactStore compares claims only when entity and attribute align. It does not treat
              every value difference as a contradiction.
            </Text>
            <List spacing="sm" mt="sm">
              <List.Item>
                <b>Genuine contradiction:</b> incompatible values for the same entity, attribute,
                modality and scope.
              </List.Item>
              <List.Item>
                <b>Legitimate update:</b> different effective dates or a later authoritative
                version.
              </List.Item>
              <List.Item>
                <b>Scope difference:</b> separate site, department, jurisdiction or reporting
                period.
              </List.Item>
              <List.Item>
                <b>Modality difference:</b> budget versus actual, requirement versus observed value.
              </List.Item>
              <List.Item>
                <b>Uncertain finding:</b> context is insufficient; the finding remains unresolved.
              </List.Item>
            </List>
            <Text size="sm" mt="sm">
              A finding stores the two claims, classification rationale, original evidence and
              resolution state. Reviewer recommendation and independent approval are separate
              responsibilities. Choose whether to accept or decline the incoming claim and give a
              rationale of at least five characters before proposing. A different approver confirms
              the recommendation or sends it back. A confirmed declined claim is excluded from
              normal fact search, graphs and future comparisons, but the original source remains
              available and searchable in the Document map. A later approved decision on another
              finding can change the same claim&apos;s status.
            </Text>
            <Text size="sm" mt="sm">
              Open <b>Declined claims</b> to see retained evidence, the original discrepancy and
              reconsideration history. A reviewer can request restoration with a rationale; a
              different approver confirms it or keeps the claim declined. Both documents must be
              accessible to the people reviewing the request. Approved restoration returns the claim
              to normal search and graphs without erasing the earlier decision. It does not
              automatically check for differences with newer claims. Demo personas are not real
              authentication.
            </Text>
            <DemoWorkflowCanvas kind="resolution" />
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="guardrails">
          <Accordion.Control>6. Policies and guardrails</Accordion.Control>
          <Accordion.Panel>
            <List spacing="sm">
              <List.Item>
                Evidence grounding: demo LLM candidates require exact, unambiguous single-section
                evidence containing the entity and value. Full mode also checks evidence against the
                section, case-insensitively.
              </List.Item>
              <List.Item>
                Structured output: Zod validates fact, PageIndex, entity and query-plan schemas.
              </List.Item>
              <List.Item>
                No unrestricted SQL: the LLM emits a typed query plan, and the repository builds
                parameterized read-only queries.
              </List.Item>
              <List.Item>
                Authorization: role and department scope are enforced by Fastify and repository
                access paths.
              </List.Item>
              <List.Item>
                Two-person control: reviewer recommendation and independent approver decision.
              </List.Item>
              <List.Item>
                No automatic acceptance: unresolved findings block document acceptance.
              </List.Item>
              <List.Item>
                Deterministic fallback: model failure preserves baseline extraction or resolution.
              </List.Item>
              <List.Item>
                Auditability: actors, timestamps, rationale, source evidence and versions are
                retained.
              </List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="evaluation-story">
          <Accordion.Control>7. Evaluation approach</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              FactStore evaluates behavior with a deterministic golden-case framework and Promptfoo
              model/prompt tests. Metrics include extraction precision, recall, F1, evidence-match
              rate, PageIndex relevance/hierarchy/keywords, retrieval Recall@K/MRR, graph traversal,
              contradiction true/false-positive rates, workflow resume/durability, latency, tokens,
              cost and failure rate.
            </Text>
            <Text size="sm" mt="sm">
              Semantic accuracy requires reviewed gold labels. The corpus generator creates a review
              queue, but generated labels are not treated as ground truth without human
              verification.
            </Text>
            <DemoWorkflowCanvas kind="evaluation" />
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="graph">
          <Accordion.Control>8. Knowledge connections and document maps</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              The graph contains Document, Section, Assertion and Entity vertices. Relationships are
              CONTAINS, ASSERTS, ABOUT and CONTRADICTS. The knowledge graph page uses xyFlow for
              pan, zoom, node selection and depth-controlled multi-hop traversal.
            </Text>
            <Text size="sm" mt="sm">
              On the Knowledge graph page, selecting a document asks the configured local Ollama
              model to suggest business topics from extracted facts. Select one to focus its fact
              and adjust the hop depth to explore connections. These are graph searches, not
              questions about the document; use the document map to search source text.
            </Text>
            <Text size="sm" mt="sm">
              Document map suggestions use facts and indexed terms from the selected document, but
              the search covers all documents available to your role. Source-section suggestions
              filter text in the document under review. Knowledge summary suggests business topics
              from the selected document&apos;s extracted facts, with entity context when available.
              Selecting one focuses its fact in the graph, including facts beyond the initial
              display limit. These are not verified conclusions or investment advice; if there are
              no informative facts, no topics are suggested. Explore all connections uses the
              current graph filters. Evidence search suggests questions based on accessible
              extracted facts; selecting one opens its matching source-linked fact. Typed questions
              use the query planner, which may include pending or rejected documents and rejects
              unfocused plans.
            </Text>
            <Text size="sm" mt="sm">
              The document map indexes section text and source locations. It supports
              document-scoped browsing and authorized cross-document search, while preserving the
              original evidence text and fact references.
            </Text>
            <Text size="sm" mt="sm">
              The Knowledge summary page adds a domain-first bird's-eye view. It connects domains to
              documents, concepts, source claims and normalized facts, while the detailed Knowledge
              graph page remains source-scoped and depth-controlled.
            </Text>
            <Text size="sm" mt="sm">
              The Explore all connections page uses AntV G6 for large graphs. It uses server-bounded
              data, domain/entity-type filters, depth and node limits. xyFlow remains the renderer
              for workflows and claim-resolution diagrams.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="llm">
          <Accordion.Control>9. Demo/full processing and evidence grounding</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              `processing.mode: demo` runs deterministic extraction on every section and, when
              configured, Ollama extraction on up to 12 sampled windows by default, or up to 36 when
              configured, of 2,800 characters each, requesting up to 10 facts per window. Set
              <Code>processing.demoMaxWindows: 36</Code> in the server YAML or
              <Code>FACTSTORE_DEMO_MAX_WINDOWS=36</Code> before starting the server or bootstrap CLI
              to opt in. Higher coverage uses more time and tokens and may still leave text
              unsampled. Coverage and failures are reported as warnings; neither sampling nor the
              model guarantees all facts are found. Entity resolution is deterministic. Ollama also
              generates PageIndex metadata for the first 50 meaningful sections; remaining sections
              use deterministic metadata. Full mode runs configured extraction per section and
              enables optional embedding-based entity resolution. Existing documents and workflows
              are not automatically reprocessed. Fully covered means text was sent in a successful
              model call, not that all facts were found. Structured output is Zod-validated.
            </Text>
            <Code
              block
              mt="sm"
            >{`FACTSTORE_LLM_URL=https://supported-endpoint.example/v1\nFACTSTORE_LLM_MODEL=model-name\nFACTSTORE_LLM_API_KEY=token\nFACTSTORE_LLM_TIMEOUT_MS=30000`}</Code>
            <Text size="sm" mt="sm">
              Model failures fall back to deterministic PageIndex or extraction output and produce
              warnings. The source section remains the evidence authority.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="skills">
          <Accordion.Control>10. Domain skills and entity resolution</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              The domain registry selects legal, finance, HR, security, operations, governance or
              general extraction prompts, entity types and attribute vocabularies. The generic skill
              remains the fallback.
            </Text>
            <Text size="sm" mt="sm">
              Entity resolution combines exact normalized alias matching, optional Hugging Face
              embeddings, optional LLM adjudication and deterministic fallback. Canonical name,
              entity type, aliases, confidence, resolution method, model and prompt version are
              persisted.
            </Text>
            <Text size="sm" mt="sm">
              Hugging Face ONNX embeddings can add semantic alias matching before optional Ollama/
              LLM adjudication. Exact normalized matching remains the fastest and highest-confidence
              path.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="registry">
          <Accordion.Control>11. Registry and feedback</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              The registry exposes versioned skills, prompts and agents. User feedback can be
              recorded against facts, entities, PageIndex entries, findings or workflows.
            </Text>
            <Text size="sm" mt="sm">
              Feedback stores actor, target, rating, accepted/rejected status, comment, skill,
              prompt version and model. Metrics support prompt/model comparison; automatic promotion
              remains disabled until reviewed thresholds are met.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="evaluation">
          <Accordion.Control>12. Evaluation framework</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              Promptfoo evaluates model/prompt behavior. The TypeScript evaluator measures
              extraction quality, evidence grounding, PageIndex relevance, retrieval Recall@K/MRR,
              graph traversal, contradiction classification, latency, tokens, cost and failures.
            </Text>
            <Text size="sm" mt="sm">
              Workflow evaluation verifies Postgres checkpoint resume, durability, self-approval
              rejection and independent approval completion.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="human">
          <Accordion.Control>13. Human review and approval</Accordion.Control>
          <Accordion.Panel>
            <List spacing="sm">
              <List.Item>
                Review and approval are separate LangGraph interrupt responsibilities.
              </List.Item>
              <List.Item>A reviewer recommends acceptance or rejection with rationale.</List.Item>
              <List.Item>The approver must use a different actor identity.</List.Item>
              <List.Item>Acceptance is blocked by unresolved discrepancy findings.</List.Item>
              <List.Item>
                Review and approval decisions are retained with actor, rationale and timestamp.
              </List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="security">
          <Accordion.Control>14. Security and authorization</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              Fastify checks authenticated sessions and CSRF tokens for mutations. Access is scoped
              by role and department. The demo personas are loopback-only and are not production
              authentication.
            </Text>
            <Text size="sm" mt="sm">
              The frontend does not bypass authorization. Graph and PageIndex endpoints are filtered
              against the visible document set for the current principal.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="operations">
          <Accordion.Control>15. Operations and recovery</Accordion.Control>
          <Accordion.Panel>
            <List spacing="sm">
              <List.Item>
                ArcadeDB and PostgreSQL transactions cannot be committed atomically.
              </List.Item>
              <List.Item>
                Workflow stage, checkpoint state and domain side effects require reconciliation
                after crashes.
              </List.Item>
              <List.Item>
                Existing `HG*` graph types, tenant identifiers and LangGraph thread prefixes are
                compatibility identifiers.
              </List.Item>
              <List.Item>
                Run build, tests and the local validation kit before database ingestion.
              </List.Item>
            </List>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="bootstrap">
          <Accordion.Control>16. Initialize FactStore</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              Administrators can reset the configured FactStore databases and ingest a directory or
              explicit file list. Reset deletes ArcadeDB business data and LangGraph checkpoint
              tables, but preserves database schemas and names.
            </Text>
            <Text size="sm" mt="sm">
              The UI requires the exact confirmation phrase. The CLI requires `--reset --confirm`.
              Use this workflow only against disposable local databases.
            </Text>
            <Text size="sm" mt="sm">
              The browser directory picker uploads selected files through the API. It does not
              expose an absolute filesystem path to the frontend.
            </Text>
            <Text size="sm" mt="sm">
              Initialization creates a persistent run and per-file event audit. The UI receives live
              Server-Sent Events for reset, discovery, parsing, ingestion and completion.
            </Text>
            <Text size="sm" mt="sm">
              The upload API returns a run ID immediately. The UI subscribes to live events and
              displays a final summary with document, entity, fact, claim, conflict, pending, token
              and estimated-cost counts.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="organizer">
          <Accordion.Control>17. Organize a raw document directory</Accordion.Control>
          <Accordion.Panel>
            <Text size="sm">
              The local document organizer classifies a raw folder and copies supported files into
              department, classification and domain folders. It never moves or deletes source files.
            </Text>
            <Text size="sm" mt="sm">
              The organizer uses deterministic filename/content signals and optional LLM
              classification. It requires exact source evidence for model-generated classification,
              rejects destination collisions and writes JSON/CSV audit reports.
            </Text>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
      <Paper withBorder p="xl">
        <Title order={4}>Configuration summary</Title>
        <Box mt="sm">
          <Badge>FACTSTORE_ARCADE_URL</Badge>
          <Badge ml="xs">FACTSTORE_ARCADE_DATABASE</Badge>
          <Badge ml="xs">FACTSTORE_LANGGRAPH_POSTGRES_URL</Badge>
          <Badge ml="xs">FACTSTORE_DEMO</Badge>
        </Box>
        <Text size="sm" c="dimmed" mt="sm">
          `factstore.config.yaml` is shared by the API and Vite proxy. Database credentials remain
          server-only; the browser receives only the public API URL.
        </Text>
      </Paper>
    </Stack>
  );
}
