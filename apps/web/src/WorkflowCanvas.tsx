/** Read-only XYFlow visualization: no dragging or edge editing changes the workflow. */
import { useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  type Node,
  type Edge,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Badge, Box, Button, Group, Paper, Stack, Text, Title } from '@mantine/core';

export type WorkflowView = {
  documentId: string;
  stage: string;
  graphNext?: string[];
  values?: Record<string, unknown>;
  interruptions?: Array<unknown>;
};

const STAGES = [
  {
    key: 'load',
    name: 'Load document',
    description: 'Validate source and metadata',
    col: 0,
    row: 0,
  },
  {
    key: 'extract',
    name: 'Extract facts',
    description: 'Domain skills and evidence',
    col: 1,
    row: 0,
  },
  {
    key: 'retrieveCandidates',
    name: 'Retrieve candidates',
    description: 'Typed assertion search',
    col: 2,
    row: 0,
  },
  {
    key: 'verify',
    name: 'Verify discrepancies',
    description: 'Structured comparisons',
    col: 3,
    row: 0,
  },
  { key: 'project', name: 'Knowledge graph', description: 'Provenance edges', col: 3, row: 1 },
  {
    key: 'humanReview',
    name: 'Human review',
    description: 'Interrupt: reviewer proposal',
    col: 2,
    row: 1,
  },
  {
    key: 'humanApproval',
    name: 'Approval gate',
    description: 'Interrupt: independent approver',
    col: 1,
    row: 1,
  },
  { key: 'finalize', name: 'Finalise', description: 'Audited document decision', col: 0, row: 1 },
] as const;
const FLOW = STAGES.map((stage) => stage.key);
const nodeStyle = (active: boolean, complete: boolean, human: boolean) => ({
  border: `2px solid ${active ? '#e79d39' : complete ? '#43ad8b' : human ? '#99a7ec' : '#d6dced'}`,
  background: active ? '#fffaed' : complete ? '#effbf6' : human ? '#f5f6ff' : '#ffffff',
  color: '#242944',
  padding: '12px 15px',
  borderRadius: '13px',
  width: 195,
  boxShadow: active ? '0 4px 18px #efd9a8' : '0 3px 14px #28365b10',
  fontSize: 13,
  fontWeight: 600,
});

export default function WorkflowCanvas({
  workflow,
  reviewSummary,
  onReviewSelect,
}: {
  workflow: WorkflowView | null;
  reviewSummary?: { facts: number; findings: number };
  onReviewSelect?: () => void;
}) {
  const activeKey = workflow?.stage.startsWith('review')
    ? 'humanReview'
    : workflow?.stage.startsWith('approval')
      ? 'humanApproval'
      : workflow?.stage === 'completed'
        ? 'finalize'
        : 'load';
  const activeIndex = workflow ? FLOW.indexOf(activeKey) : -1;
  const { nodes, edges } = useMemo(() => {
    const nodes: Node[] = STAGES.map((stage, index) => {
      const active =
        !!workflow &&
        workflow.stage !== 'completed' &&
        workflow.stage !== 'error' &&
        index === activeIndex;
      const complete =
        !!workflow &&
        workflow.stage !== 'error' &&
        (workflow.stage === 'completed' || index < activeIndex);
      const human = stage.key === 'humanReview' || stage.key === 'humanApproval';
      return {
        id: stage.key,
        position: { x: stage.col * 248, y: stage.row * 165 },
        data: {
          label: (
            <Stack gap={4}>
              <Text size="sm" fw={750}>
                {stage.name}
              </Text>
              <Text size="xs" c="dimmed">
                {stage.key === 'humanReview' && reviewSummary
                  ? `${reviewSummary.facts} facts · ${reviewSummary.findings} visible findings`
                  : stage.description}
              </Text>
              {active && (
                <Badge size="xs" color="orange">
                  Waiting
                </Badge>
              )}
              {complete && (
                <Badge size="xs" color="teal">
                  Complete
                </Badge>
              )}
            </Stack>
          ),
        },
        type: index === 0 ? 'input' : index === STAGES.length - 1 ? 'output' : 'default',
        style: nodeStyle(active, complete, human),
        draggable: false,
        selectable: true,
      };
    });
    const edges: Edge[] = FLOW.slice(0, -1).map((source, index) => ({
      id: `${source}-${FLOW[index + 1]}`,
      source,
      target: FLOW[index + 1],
      type: 'smoothstep',
      animated: !!workflow && index === activeIndex - 1,
      markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
      style: { stroke: '#8492c9', strokeWidth: 2 },
    }));
    return { nodes, edges };
  }, [workflow, activeIndex, reviewSummary]);
  return (
    <Paper withBorder p="lg" radius="lg">
      <Group justify="space-between" mb="md">
        <Box>
          <Title order={4}>Document processing workflow</Title>
          <Text size="xs" c="dimmed">
            LangGraph checkpoints · XYFlow visualization · read-only
          </Text>
        </Box>
        <Badge
          color={
            workflow?.stage === 'completed'
              ? 'teal'
              : workflow?.stage === 'error'
                ? 'red'
                : 'indigo'
          }
          variant="light"
        >
          {workflow?.stage?.replaceAll('_', ' ') || 'Select a document'}
        </Badge>
      </Group>
      <div
        style={{
          height: 410,
          width: '100%',
          border: '1px solid #e5e9f4',
          borderRadius: 12,
          overflow: 'hidden',
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          elementsSelectable={true}
          onNodeClick={(_event, node) => {
            if (node.id === 'humanReview' || node.id === 'humanApproval') onReviewSelect?.();
          }}
          defaultEdgeOptions={{ type: 'smoothstep' }}
        >
          <Background gap={18} color="#e7ecf4" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor={(n) => n.style?.background?.toString() || '#dfe5ed'}
          />
        </ReactFlow>
      </div>
      {workflow && onReviewSelect && (
        <Button variant="subtle" size="xs" mt="xs" onClick={onReviewSelect}>
          View human review details
        </Button>
      )}
      {workflow?.stage === 'error' && (
        <Text size="xs" c="red" mt="xs">
          Workflow error; the failed node is not identified here.
        </Text>
      )}
    </Paper>
  );
}
