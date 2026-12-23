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
import { Badge, Box, Group, Paper, Stack, Text, Title } from '@mantine/core';
import type { FindingResolution, ReviewClaim } from './client';

const nodeStyle = (color: string) => ({
  border: `2px solid ${color}`,
  borderRadius: 12,
  padding: 12,
  width: 260,
  background: '#fff',
  boxShadow: '0 3px 14px #28365b10',
});
const label = (title: string, subtitle: string, color: string, details?: string[]) => (
  <Stack gap={4}>
    <Badge size="xs" color={color}>
      {title}
    </Badge>
    <Text size="sm" fw={750}>
      {subtitle}
    </Text>
    {details?.map((detail) => (
      <Text key={detail} size="xs" c="dimmed">
        {detail}
      </Text>
    ))}
  </Stack>
);

export default function ResolutionCanvas({ resolution }: { resolution: FindingResolution }) {
  const { nodes, edges } = useMemo(() => {
    const claim = (id: string, claim: ReviewClaim, color: string, side: string): Node => ({
      id,
      position: { x: side === 'left' ? 0 : 560, y: 50 },
      data: {
        label: label('CLAIM', `${claim.attribute}: ${claim.value}`, color, [
          claim.documentName,
          claim.sectionLocation,
          `Evidence: ${claim.evidence.slice(0, 160)}`,
        ]),
      },
      style: nodeStyle(color),
      draggable: false,
    });
    const nodes: Node[] = [
      claim('claim-a', resolution.claimA, 'indigo', 'left'),
      claim('claim-b', resolution.claimB, 'orange', 'right'),
      {
        id: 'issue',
        position: { x: 285, y: 220 },
        data: {
          label: label('ISSUE', resolution.kind, 'red', [
            resolution.rationale,
            `Status: ${resolution.status}`,
          ]),
        },
        style: nodeStyle('#d14d55'),
        draggable: false,
      },
      {
        id: 'review',
        position: { x: 0, y: 430 },
        data: {
          label: label(
            'REVIEW',
            resolution.review.status === 'proposed'
              ? 'Recommendation submitted'
              : 'Recommendation pending',
            resolution.review.status === 'proposed' ? 'teal' : 'gray',
            [
              resolution.review.status === 'proposed' && resolution.review.actor
                ? `Reviewer: ${resolution.review.actor}`
                : 'Reviewer: unassigned',
              resolution.review.status === 'proposed' && resolution.review.recommendation
                ? `Incoming claim: ${resolution.review.recommendation}`
                : 'No claim recommendation recorded',
              resolution.review.status === 'proposed'
                ? resolution.review.note || 'No rationale'
                : 'Awaiting a new recommendation',
            ],
          ),
        },
        style: nodeStyle(resolution.review.status === 'proposed' ? '#2f9c73' : '#8890a0'),
        draggable: false,
      },
      {
        id: 'approval',
        position: { x: 560, y: 430 },
        data: {
          label: label(
            'APPROVAL',
            resolution.approval.status === 'pending'
              ? 'Approval pending'
              : resolution.approval.status === 'approved'
                ? 'Approved'
                : 'Rejected',
            resolution.approval.status === 'approved'
              ? 'teal'
              : resolution.approval.status === 'rejected'
                ? 'red'
                : 'gray',
            [
              resolution.approval.actor
                ? `Approver: ${resolution.approval.actor}`
                : 'Approver: unassigned',
              resolution.approval.reason || 'No rationale',
              ...(resolution.approval.claimDecision
                ? [`Incoming claim: ${resolution.approval.claimDecision}`]
                : []),
            ],
          ),
        },
        style: nodeStyle(
          resolution.approval.status === 'approved'
            ? '#2f9c73'
            : resolution.approval.status === 'rejected'
              ? '#d14d55'
              : '#8890a0',
        ),
        draggable: false,
      },
    ];
    const edges: Edge[] = [
      {
        id: 'a-issue',
        source: 'claim-a',
        target: 'issue',
        label: 'COMPARED',
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
      },
      {
        id: 'b-issue',
        source: 'claim-b',
        target: 'issue',
        label: 'COMPARED',
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
      },
      {
        id: 'issue-review',
        source: 'issue',
        target: 'review',
        label: 'RECOMMEND',
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
      },
      {
        id: 'review-approval',
        source: 'review',
        target: 'approval',
        label: 'INDEPENDENT APPROVAL',
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
      },
    ];
    return { nodes, edges };
  }, [resolution]);
  return (
    <Paper withBorder p="lg">
      <Group justify="space-between" mb="md">
        <Box>
          <Title order={4}>Claim issue resolution</Title>
          <Text size="xs" c="dimmed">
            Read-only evidence and decision flow
          </Text>
        </Box>
        <Badge
          color={
            resolution.status === 'resolved'
              ? 'teal'
              : resolution.status === 'proposed'
                ? 'orange'
                : 'gray'
          }
        >
          {resolution.status}
        </Badge>
      </Group>
      <div
        style={{
          height: 720,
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
          defaultEdgeOptions={{ type: 'smoothstep' }}
        >
          <Background gap={18} color="#e7ecf4" />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable />
        </ReactFlow>
      </div>
    </Paper>
  );
}
