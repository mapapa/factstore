import { useMemo } from 'react';
import { ReactFlow, Background, Controls, MarkerType, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Badge, Box, Paper, Stack, Text, Title } from '@mantine/core';

type DiagramKind =
  | 'pipeline'
  | 'architecture'
  | 'facts'
  | 'resolution'
  | 'rules'
  | 'evaluation'
  | 'extraction-detail'
  | 'example'
  | 'complete-story';

const extractionStages = [
  { id: 'upload', label: '1. Upload a document', detail: 'PDF, DOCX or XLSX', x: 330, y: 0 },
  { id: 'pdf', label: 'PDF', detail: 'Extract text per page', x: 0, y: 125 },
  { id: 'docx', label: 'DOCX', detail: 'Extract text per paragraph', x: 330, y: 125 },
  { id: 'xlsx', label: 'XLSX', detail: 'Extract text per sheet row', x: 660, y: 125 },
  {
    id: 'route',
    label: '2. Save and route',
    detail: 'Source locations + filename-based skill',
    x: 330,
    y: 250,
  },
  {
    id: 'rules',
    label: '3a. Check every section',
    detail: 'Deterministic patterns',
    x: 100,
    y: 375,
  },
  {
    id: 'llm',
    label: '3b. Ask the configured LLM',
    detail: 'Demo: sampled windows · Full: per section',
    x: 560,
    y: 375,
  },
  {
    id: 'validate',
    label: '4. Validate LLM output',
    detail: 'Schema + source evidence checks',
    x: 560,
    y: 500,
  },
  {
    id: 'persist',
    label: '5. Connect evidence',
    detail: 'Resolve entities · index · store facts',
    x: 330,
    y: 625,
  },
  {
    id: 'compare',
    label: '6. Compare related facts',
    detail: 'Classify potential differences',
    x: 330,
    y: 750,
  },
  {
    id: 'review',
    label: '7. Human decisions',
    detail: 'Review, then independent approval',
    x: 330,
    y: 875,
  },
] as const;

const pipelineStages = [
  { id: 'source', label: 'Source document', detail: 'PDF, DOCX or XLSX', x: 0, y: 80 },
  { id: 'parse', label: 'Parse and preserve', detail: 'Sections + source location', x: 260, y: 80 },
  { id: 'extract', label: 'Extract claims', detail: 'Domain skill + evidence', x: 520, y: 80 },
  { id: 'resolve', label: 'Resolve entities', detail: 'Canonical entity + type', x: 780, y: 80 },
  { id: 'graph', label: 'Build knowledge', detail: 'Facts, links, provenance', x: 1040, y: 80 },
  { id: 'review', label: 'Human decision', detail: 'Reviewer then approver', x: 1300, y: 80 },
] as const;

const resolutionStages = [
  { id: 'claims', label: 'Compare claims', detail: 'Same entity + attribute', x: 0, y: 90 },
  {
    id: 'no-finding',
    label: 'No finding',
    detail: 'Same document or value',
    x: 290,
    y: 0,
  },
  {
    id: 'classify',
    label: 'Classify difference',
    detail: 'Date, scope, modality, context',
    x: 290,
    y: 180,
  },
  {
    id: 'update',
    label: 'Legitimate update',
    detail: 'Different effective date',
    x: 580,
    y: 0,
  },
  {
    id: 'scope',
    label: 'Scope difference',
    detail: 'Site, period or jurisdiction',
    x: 580,
    y: 90,
  },
  {
    id: 'modality',
    label: 'Modality difference',
    detail: 'Budget, actual or requirement',
    x: 580,
    y: 180,
  },
  {
    id: 'uncertain',
    label: 'Keep uncertain',
    detail: 'Context is insufficient',
    x: 580,
    y: 270,
  },
  {
    id: 'contradiction',
    label: 'Genuine contradiction',
    detail: 'Incompatible values',
    x: 580,
    y: 360,
  },
  {
    id: 'review',
    label: 'Reviewer recommendation',
    detail: 'Evidence + rationale',
    x: 870,
    y: 180,
  },
  {
    id: 'approve',
    label: 'Independent approval',
    detail: 'Different actor',
    x: 1160,
    y: 180,
  },
  {
    id: 'finalize',
    label: 'Finalize',
    detail: 'Decision + audit trail',
    x: 1450,
    y: 180,
  },
] as const;

const ruleStages = [
  {
    id: 'input',
    label: 'Input eligibility',
    detail: 'Format, size, extractable text',
    x: 0,
    y: 90,
  },
  {
    id: 'preserve',
    label: 'Preserve source',
    detail: 'Document, section, evidence',
    x: 290,
    y: 90,
  },
  {
    id: 'extract',
    label: 'Extract claims',
    detail: 'Skill, schema, evidence check',
    x: 580,
    y: 90,
  },
  { id: 'resolve', label: 'Resolve entities', detail: 'Exact, embedding, LLM', x: 870, y: 90 },
  { id: 'compare', label: 'Compare candidates', detail: 'Entity + attribute', x: 1160, y: 90 },
  { id: 'decide', label: 'Classify + control', detail: 'Rule, review, approval', x: 1450, y: 90 },
] as const;

const architectureStages = [
  { id: 'ui', label: 'React + Mantine', detail: 'Authorized API calls only', x: 0, y: 90 },
  { id: 'api', label: 'Fastify boundary', detail: 'Auth, CSRF, validation', x: 290, y: 90 },
  {
    id: 'knowledge',
    label: 'ArcadeDB authority',
    detail: 'Documents, facts, graph, audit',
    x: 580,
    y: 90,
  },
  {
    id: 'checkpoints',
    label: 'PostgreSQL checkpoints',
    detail: 'LangGraph resume state',
    x: 870,
    y: 90,
  },
] as const;

const factsStages = [
  { id: 'source', label: 'Source section', detail: 'Original evidence + location', x: 0, y: 90 },
  { id: 'claim', label: 'Extract claim', detail: 'Entity, attribute, value', x: 290, y: 90 },
  {
    id: 'normalize',
    label: 'Normalize fact',
    detail: 'Unit, modality, date, scope',
    x: 580,
    y: 90,
  },
  { id: 'entity', label: 'Resolve entity', detail: 'Canonical name + type', x: 870, y: 90 },
  {
    id: 'evidence',
    label: 'Link evidence',
    detail: 'Document, section, provenance',
    x: 1160,
    y: 90,
  },
] as const;

const evaluationStages = [
  {
    id: 'cases',
    label: 'Golden cases',
    detail: 'Reviewed source-grounded examples',
    x: 0,
    y: 90,
  },
  { id: 'promptfoo', label: 'Promptfoo', detail: 'Model + prompt behavior', x: 290, y: 90 },
  {
    id: 'system',
    label: 'System evaluator',
    detail: 'Extraction, retrieval, graph',
    x: 580,
    y: 90,
  },
  {
    id: 'metrics',
    label: 'Measure quality',
    detail: 'Precision, recall, evidence, cost',
    x: 870,
    y: 90,
  },
  {
    id: 'review',
    label: 'Human review',
    detail: 'Approve thresholds + prompts',
    x: 1160,
    y: 90,
  },
] as const;

const exampleStages = [
  {
    id: 'annual-report',
    label: 'The question begins',
    detail: 'Did FY2026 revenue meet the plan?',
    x: 0,
    y: 90,
  },
  {
    id: 'source-evidence',
    label: 'The annual report answers',
    detail: '“Revenue reached £61.4 million” · page 3',
    x: 290,
    y: 90,
  },
  {
    id: 'page-index',
    label: 'FactStore preserves the source',
    detail: 'PageIndex links the claim to page 3',
    x: 580,
    y: 90,
  },
  {
    id: 'claim',
    label: 'The actual becomes a claim',
    detail: 'Harrowgate · revenue · actual · £61.4m',
    x: 870,
    y: 90,
  },
  {
    id: 'entity',
    label: 'The company is resolved',
    detail: 'Harrowgate Fluid Systems Ltd',
    x: 1160,
    y: 90,
  },
  {
    id: 'candidate',
    label: 'The minutes add the plan',
    detail: '03_Board_Minutes... · paragraph 17',
    x: 1450,
    y: 90,
  },
  {
    id: 'budget',
    label: 'The budget says',
    detail: '“FY2026 budget assumes revenue of £63.0 million”',
    x: 1740,
    y: 90,
  },
  {
    id: 'classify',
    label: 'FactStore explains the difference',
    detail: 'Actual vs budget · different modalities',
    x: 2030,
    y: 90,
  },
  {
    id: 'finding',
    label: 'It is an apparent difference',
    detail: 'Meaningful, but not a contradiction',
    x: 2320,
    y: 90,
  },
  {
    id: 'review',
    label: 'A reviewer sees the story',
    detail: 'Both passages + rationale',
    x: 2610,
    y: 90,
  },
  {
    id: 'approve',
    label: 'An independent approver decides',
    detail: 'A different actor',
    x: 2900,
    y: 90,
  },
  {
    id: 'finalize',
    label: 'The decision is auditable',
    detail: 'Decision, evidence and provenance',
    x: 3190,
    y: 90,
  },
] as const;

const completeStoryStages = [
  {
    id: 'upload',
    label: 'An example document arrives',
    detail: 'Fictional Northstar revenue statement',
    x: 0,
    y: 90,
  },
  {
    id: 'parse',
    label: 'FactStore reads it',
    detail: 'PDF/DOCX text + source locations',
    x: 290,
    y: 90,
  },
  {
    id: 'extract',
    label: 'A claim might be extracted',
    detail: 'Northstar Limited · revenue · £4.2 million',
    x: 580,
    y: 90,
  },
  {
    id: 'validate',
    label: 'The claim is validated',
    detail: 'Schema, exact evidence, confidence',
    x: 870,
    y: 90,
  },
  {
    id: 'page-index',
    label: 'The document is mapped',
    detail: 'PageIndex summaries + evidence links',
    x: 1160,
    y: 90,
  },
  {
    id: 'resolve',
    label: 'The entity is resolved',
    detail: 'Northstar Limited · organisation',
    x: 1450,
    y: 90,
  },
  {
    id: 'candidate',
    label: 'A candidate may be found',
    detail: 'Another source with a revenue value',
    x: 1740,
    y: 90,
  },
  {
    id: 'compare',
    label: 'The claims are compared',
    detail: 'Same entity + attribute',
    x: 2030,
    y: 90,
  },
  {
    id: 'classify',
    label: 'The difference is explained',
    detail: 'Update, scope, modality or contradiction',
    x: 2320,
    y: 90,
  },
  {
    id: 'review',
    label: 'A reviewer recommends',
    detail: 'Evidence + rationale',
    x: 2610,
    y: 90,
  },
  {
    id: 'approve',
    label: 'An independent approver decides',
    detail: 'Different actor',
    x: 2900,
    y: 90,
  },
  {
    id: 'audit',
    label: 'The complete story is retained',
    detail: 'Document, claims, finding, decision, audit',
    x: 3190,
    y: 90,
  },
] as const;

const nodeStyle = (color: string) => ({
  border: `2px solid ${color}`,
  borderRadius: 12,
  padding: 12,
  width: 220,
  background: '#ffffff',
  boxShadow: '0 3px 14px #28365b10',
});

export default function DemoWorkflowCanvas({ kind }: { kind: DiagramKind }) {
  const stages =
    kind === 'pipeline'
      ? pipelineStages
      : kind === 'architecture'
        ? architectureStages
        : kind === 'facts'
          ? factsStages
          : kind === 'resolution'
            ? resolutionStages
            : kind === 'evaluation'
              ? evaluationStages
              : kind === 'example'
                ? exampleStages
                : kind === 'complete-story'
                  ? completeStoryStages
                  : kind === 'extraction-detail'
                    ? extractionStages
                    : ruleStages;
  const { nodes, edges } = useMemo(() => {
    const nodes: Node[] = stages.map((stage, index) => ({
      id: stage.id,
      position: { x: stage.x, y: stage.y },
      data: {
        label: (
          <Stack gap={4}>
            <Badge
              size="xs"
              color={
                kind === 'pipeline'
                  ? 'indigo'
                  : kind === 'resolution'
                    ? 'orange'
                    : kind === 'architecture'
                      ? 'blue'
                      : kind === 'facts'
                        ? 'violet'
                        : kind === 'evaluation'
                          ? 'cyan'
                          : kind === 'example'
                            ? 'grape'
                            : kind === 'complete-story'
                              ? 'pink'
                              : 'teal'
              }
            >
              {kind === 'pipeline'
                ? `STEP ${index + 1}`
                : kind === 'resolution'
                  ? `GATE ${index + 1}`
                  : kind === 'architecture'
                    ? `LAYER ${index + 1}`
                    : kind === 'facts'
                      ? `FACT ${index + 1}`
                      : kind === 'evaluation'
                        ? `CHECK ${index + 1}`
                        : kind === 'example'
                          ? `EXAMPLE ${index + 1}`
                          : kind === 'complete-story'
                            ? `STORY ${index + 1}`
                            : kind === 'extraction-detail'
                              ? 'EXTRACTION'
                              : `RULE ${index + 1}`}
            </Badge>
            <Text size="sm" fw={750}>
              {stage.label}
            </Text>
            <Text size="xs" c="dimmed">
              {stage.detail}
            </Text>
          </Stack>
        ),
      },
      style: nodeStyle(
        kind === 'pipeline'
          ? '#6366d1'
          : kind === 'resolution'
            ? '#d68a32'
            : kind === 'architecture'
              ? '#3b82f6'
              : kind === 'facts'
                ? '#8b5cf6'
                : kind === 'evaluation'
                  ? '#0891b2'
                  : kind === 'example'
                    ? '#be4bdb'
                    : kind === 'complete-story'
                      ? '#d946ef'
                      : '#2f9c73',
      ),
      draggable: false,
      selectable: false,
    }));
    const edges: Edge[] =
      kind === 'extraction-detail'
        ? [
            ['upload', 'pdf', ''],
            ['upload', 'docx', ''],
            ['upload', 'xlsx', ''],
            ['pdf', 'route', ''],
            ['docx', 'route', ''],
            ['xlsx', 'route', ''],
            ['route', 'rules', 'always'],
            ['route', 'llm', 'if configured'],
            ['llm', 'validate', 'candidate facts'],
            ['rules', 'persist', 'matched facts'],
            ['validate', 'persist', 'accepted candidates'],
            ['persist', 'compare', ''],
            ['compare', 'review', 'with or without findings'],
          ].map(([source, target, label]) => ({
            id: `${source}-${target}`,
            source,
            target,
            label,
            type: 'smoothstep',
            markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
            style: { stroke: '#8492c9', strokeWidth: 2 },
          }))
        : kind === 'resolution'
          ? [
              {
                id: 'claims-no-finding',
                source: 'claims',
                target: 'no-finding',
                label: 'same doc/value',
                type: 'smoothstep',
                markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
                style: { stroke: '#8492c9', strokeWidth: 2 },
              },
              {
                id: 'claims-classify',
                source: 'claims',
                target: 'classify',
                label: 'different',
                type: 'smoothstep',
                markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
                style: { stroke: '#8492c9', strokeWidth: 2 },
              },
              ...[
                ['classify', 'update', 'effective date'],
                ['classify', 'scope', 'scope'],
                ['classify', 'modality', 'modality'],
                ['classify', 'uncertain', 'insufficient context'],
                ['classify', 'contradiction', 'incompatible values'],
              ].map(([source, target, label]) => ({
                id: `${source}-${target}`,
                source,
                target,
                label,
                type: 'smoothstep',
                markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
                style: { stroke: '#8492c9', strokeWidth: 2 },
              })),
              ...[
                ['update', 'review'],
                ['scope', 'review'],
                ['modality', 'review'],
                ['uncertain', 'review'],
                ['contradiction', 'review'],
              ].map(([source, target]) => ({
                id: `${source}-${target}`,
                source,
                target,
                label: 'open finding',
                type: 'smoothstep',
                markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
                style: { stroke: '#8492c9', strokeWidth: 2 },
              })),
              {
                id: 'no-finding-review',
                source: 'no-finding',
                target: 'review',
                label: 'no finding',
                type: 'smoothstep',
                markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
                style: { stroke: '#8492c9', strokeWidth: 2 },
              },
              {
                id: 'review-approve',
                source: 'review',
                target: 'approve',
                label: 'recommendation',
                type: 'smoothstep',
                markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
                style: { stroke: '#8492c9', strokeWidth: 2 },
              },
              {
                id: 'approve-finalize',
                source: 'approve',
                target: 'finalize',
                label: 'decision',
                type: 'smoothstep',
                markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
                style: { stroke: '#8492c9', strokeWidth: 2 },
              },
            ]
          : stages.slice(0, -1).map((stage, index) => ({
              id: `${stage.id}-${stages[index + 1].id}`,
              source: stage.id,
              target: stages[index + 1].id,
              type: 'smoothstep',
              markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
              style: { stroke: '#8492c9', strokeWidth: 2 },
            }));
    return { nodes, edges };
  }, [kind, stages]);

  return (
    <Paper withBorder p="lg" mt="md">
      <Box mb="sm">
        <Title order={4}>
          {kind === 'pipeline'
            ? 'Document-to-evidence workflow'
            : kind === 'architecture'
              ? 'Architecture and data ownership'
              : kind === 'facts'
                ? 'Claim-to-fact evidence flow'
                : kind === 'resolution'
                  ? 'Claim resolution workflow'
                  : kind === 'evaluation'
                    ? 'Evaluation and review loop'
                    : kind === 'example'
                      ? 'The story: did FY2026 revenue meet the plan?'
                      : kind === 'complete-story'
                        ? 'An illustrative story: document to audited decision'
                        : kind === 'extraction-detail'
                          ? 'How a document becomes candidate facts'
                          : 'Processing rule precedence'}
        </Title>
        <Text size="xs" c="dimmed">
          Read-only xyFlow diagram · backend authorization and review controls remain authoritative
        </Text>
      </Box>
      <div
        style={{
          height: kind === 'extraction-detail' ? 780 : 330,
          width: '100%',
          overflow: 'hidden',
          border: '1px solid #e5e9f4',
          borderRadius: 12,
        }}
        role="region"
        aria-label={
          kind === 'extraction-detail' ? 'Fact extraction flowchart' : 'Read-only flowchart'
        }
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          defaultEdgeOptions={{ type: 'smoothstep' }}
        >
          <Background gap={18} color="#e7ecf4" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </Paper>
  );
}
