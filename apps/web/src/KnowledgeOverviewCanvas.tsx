import { useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Badge,
  Box,
  Button,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { api } from './client';
import SearchSuggestions from './SearchSuggestions';

type OverviewNode = {
  id: string;
  type: 'Domain' | 'Concept' | 'Claim' | 'Fact' | 'Document' | 'Section';
  label?: string;
};
type OverviewEdge = {
  fromId: string;
  toId: string;
  type: 'DOMAIN_OF' | 'HAS_CONCEPT' | 'HAS_CLAIM' | 'NORMALIZES' | 'CONTAINS';
};
type OverviewData = { nodes: OverviewNode[]; edges: OverviewEdge[] };
type DocumentOption = { id: string; name: string };

const colors = {
  Domain: '#5b61d6',
  Concept: '#a45fbd',
  Claim: '#d68a32',
  Fact: '#2f9c73',
  Document: '#4796b3',
  Section: '#8890a0',
};
const rank = { Domain: 0, Document: 1, Section: 2, Claim: 3, Fact: 4, Concept: 5 };

export default function KnowledgeOverviewCanvas({
  revision,
  report,
}: {
  revision: number;
  report: (error: unknown) => void;
}) {
  const [data, setData] = useState<OverviewData>({ nodes: [], edges: [] });
  const [documents, setDocuments] = useState<DocumentOption[]>([]);
  const [documentId, setDocumentId] = useState('');
  const [requested, setRequested] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [depth, setDepth] = useState('2');
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    api<DocumentOption[]>('/documents').then(setDocuments).catch(report);
  }, []);
  useEffect(() => {
    if (!requested) return;
    let active = true;
    const params = new URLSearchParams({ depth });
    if (documentId) params.set('documentId', documentId);
    if (search.trim()) params.set('query', search.trim());
    if (selected) params.set('start', selected);
    api<OverviewData>(`/knowledge-overview?${params}`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((error: unknown) => {
        if (active) report(error);
      });
    return () => {
      active = false;
    };
  }, [revision, requested, documentId, search, depth, selected]);

  const selectedNode = data.nodes.find((node) => node.id === selected);
  const { nodes, edges } = useMemo(() => {
    const grouped = new Map<string, OverviewNode[]>();
    for (const node of data.nodes) {
      const group = grouped.get(node.type) || [];
      group.push(node);
      grouped.set(node.type, group);
    }
    const nodes: Node[] = data.nodes.map((node) => {
      const index = (grouped.get(node.type) || []).indexOf(node);
      const row = Math.floor(index / 4);
      const column = index % 4;
      return {
        id: node.id,
        position: { x: rank[node.type] * 300 + column * 55, y: row * 120 },
        data: {
          label: (
            <Stack gap={3}>
              <Badge
                size="xs"
                color={
                  node.type === 'Domain'
                    ? 'indigo'
                    : node.type === 'Concept'
                      ? 'grape'
                      : node.type === 'Claim'
                        ? 'orange'
                        : node.type === 'Fact'
                          ? 'teal'
                          : 'cyan'
                }
              >
                {node.type}
              </Badge>
              <Text size="sm" fw={700}>
                {node.label || node.id.slice(0, 14)}
              </Text>
              <Text size="xs" c="dimmed">
                {node.id.slice(0, 10)}
              </Text>
            </Stack>
          ),
        },
        style: {
          border: `2px solid ${colors[node.type]}`,
          borderRadius: 12,
          padding: 10,
          width: 220,
          background: '#fff',
        },
        draggable: false,
      };
    });
    const edges: Edge[] = data.edges.map((edge) => ({
      id: `${edge.fromId}-${edge.type}-${edge.toId}`,
      source: edge.fromId,
      target: edge.toId,
      label: edge.type,
      type: 'smoothstep',
      markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
      style: { stroke: '#8492c9', strokeWidth: 2 },
    }));
    return { nodes, edges };
  }, [data]);

  return (
    <>
      <Paper withBorder p="lg" mb="lg">
        <Group align="start" justify="space-between">
          <Box w={440} maw="100%">
            <Group align="end">
              <TextInput
                label="Search knowledge"
                placeholder="Domain, concept, fact or claim"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                w={320}
                maw="100%"
              />
              <Button
                disabled={!query.trim()}
                onClick={() => {
                  if (!query.trim()) return;
                  setSearch(query.trim());
                  setRequested(true);
                  setSelected(null);
                }}
              >
                Search
              </Button>
            </Group>
            <SearchSuggestions
              path={documentId ? '/search-suggestions' : undefined}
              body={{ kind: 'overview', documentId, purpose: 'business' }}
              heading="Ollama: suggested business topics"
              emptyMessage="No informative fact-based topics were selected for this document."
              scopeHint="Suggestions are extracted facts, not investment advice or verified conclusions. Select one to focus its graph."
              onSelect={(suggestion, choice) => {
                setQuery(suggestion);
                setSearch(choice?.nodeId ? '' : suggestion);
                setRequested(true);
                setSelected(choice?.nodeId ?? null);
              }}
            />
          </Box>
          <Select
            label="Document"
            value={documentId}
            onChange={(value) => {
              setDocumentId(value || '');
              setRequested(!!value);
              setSelected(null);
              setSearch('');
              setQuery('');
            }}
            data={[
              { value: '', label: 'Choose a document' },
              ...documents.map((document) => ({ value: document.id, label: document.name })),
            ]}
            w={240}
          />
          <Select
            label="Neighborhood depth"
            value={depth}
            onChange={(value) => setDepth(value || '2')}
            data={[
              { value: '0', label: 'Selected node only' },
              { value: '1', label: '1 hop' },
              { value: '2', label: '2 hops' },
              { value: '3', label: '3 hops' },
              { value: '4', label: '4 hops' },
            ]}
            w={180}
          />
        </Group>
      </Paper>
      {!requested && (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            Choose a document or enter a search before displaying the knowledge summary.
          </Text>
        </Paper>
      )}
      {requested && data.nodes.length === 0 && (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            No matching knowledge was found.
          </Text>
        </Paper>
      )}
      {requested && data.nodes.length > 0 && (
        <>
          <SimpleGrid cols={{ base: 1, md: 4 }} mb="lg">
            <Paper withBorder p="lg">
              <Text c="dimmed">Domains</Text>
              <Title order={2}>{data.nodes.filter((node) => node.type === 'Domain').length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Concepts</Text>
              <Title order={2}>{data.nodes.filter((node) => node.type === 'Concept').length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Claims</Text>
              <Title order={2}>{data.nodes.filter((node) => node.type === 'Claim').length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Facts</Text>
              <Title order={2}>{data.nodes.filter((node) => node.type === 'Fact').length}</Title>
            </Paper>
          </SimpleGrid>
          <Paper withBorder p="lg">
            <Text size="xs" c="dimmed" mb="sm">
              Pan and zoom to inspect domains, concepts, source claims and normalized facts.
            </Text>
            <div
              style={{
                height: 620,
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
                elementsSelectable
                onNodeClick={(_, node) => setSelected(node.id)}
                onPaneClick={() => setSelected(null)}
                defaultEdgeOptions={{ type: 'smoothstep' }}
              >
                <Background gap={18} color="#e7ecf4" />
                <Controls showInteractive={false} />
                <MiniMap pannable zoomable />
              </ReactFlow>
            </div>
          </Paper>
        </>
      )}
      {selectedNode && (
        <Paper withBorder p="lg" mt="lg">
          <Title order={4}>{selectedNode.label || selectedNode.type}</Title>
          <Text size="sm" c="dimmed" mt="xs">
            {selectedNode.type} · {selectedNode.id}
          </Text>
          <Text size="sm" mt="sm">
            This node is the traversal anchor. Search or change depth to expand the visible
            neighborhood.
          </Text>
        </Paper>
      )}
    </>
  );
}
