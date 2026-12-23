import { useEffect, useMemo, useState } from 'react';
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

type GraphNode = {
  id: string;
  type: 'Document' | 'Section' | 'Assertion' | 'Entity' | 'PageIndex';
  label?: string;
};
type GraphEdge = {
  fromId: string;
  toId: string;
  type: 'CONTAINS' | 'ASSERTS' | 'ABOUT' | 'CONTRADICTS' | 'INDEXES' | 'SUMMARIZES';
};
type GraphData = { nodes: GraphNode[]; edges: GraphEdge[] };
type DocumentOption = { id: string; name: string };

const colors = {
  Document: '#5b61d6',
  Section: '#4796b3',
  Assertion: '#2f9c73',
  Entity: '#d68a32',
  PageIndex: '#a45fbd',
};
const rank = { Document: 0, Section: 1, Assertion: 2, Entity: 3, PageIndex: 4 };

export default function KnowledgeGraphCanvas({
  revision,
  report,
}: {
  revision: number;
  report: (error: unknown) => void;
}) {
  const [data, setData] = useState<GraphData>({ nodes: [], edges: [] });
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
    api<GraphData>(`/graph?${params}`)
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
    const grouped = new Map<string, GraphNode[]>();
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
        position: { x: rank[node.type] * 310 + column * 70, y: row * 115 },
        data: {
          label: (
            <Stack gap={3}>
              {' '}
              <Badge
                size="xs"
                color={
                  node.type === 'Document'
                    ? 'indigo'
                    : node.type === 'Section'
                      ? 'cyan'
                      : node.type === 'Assertion'
                        ? 'teal'
                        : node.type === 'PageIndex'
                          ? 'grape'
                          : 'orange'
                }
              >
                {node.type}
              </Badge>
              <Text size="sm" fw={700}>
                {node.label || node.id.slice(0, 12)}
              </Text>
              <Text size="xs" c="dimmed">
                {node.id.slice(0, 8)}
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
    const edges: Edge[] = data.edges.map((edge) => {
      const key = `${edge.fromId}-${edge.toId}-${edge.type}`;
      return {
        id: key,
        source: edge.fromId,
        target: edge.toId,
        label: edge.type,
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed, color: '#8492c9' },
        style: { stroke: '#8492c9', strokeWidth: 2 },
      };
    });
    return { nodes, edges };
  }, [data]);
  function submitSearch() {
    if (!query.trim()) return;
    setSearch(query.trim());
    setRequested(true);
    setSelected(null);
  }
  return (
    <>
      <Paper withBorder p="lg" mb="lg">
        <Group align="start" justify="space-between">
          <Box w={440} maw="100%">
            <Group align="end">
              <TextInput
                label="Search graph nodes"
                placeholder="Business topic, entity, fact or section"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                w={320}
                maw="100%"
              />
              <Button disabled={!query.trim()} onClick={submitSearch}>
                Search
              </Button>
            </Group>
            <SearchSuggestions
              path={
                documentId
                  ? `/graph/${encodeURIComponent(documentId)}/suggestions?purpose=business`
                  : undefined
              }
              heading="Ollama: suggested business topics"
              emptyMessage="No informative fact-based topics were selected for this document."
              scopeHint="Suggestions are extracted facts; select one to explore its source connections."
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
            label="Multi-hop depth"
            value={depth}
            onChange={(value) => setDepth(value || '2')}
            data={[
              { value: '0', label: 'Selected node only' },
              { value: '1', label: '1 hop' },
              { value: '2', label: '2 hops' },
              { value: '3', label: '3 hops' },
              { value: '4', label: '4 hops' },
            ]}
            w={160}
          />
        </Group>
      </Paper>
      {!requested && (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            Choose a document or enter a search before displaying connections.
          </Text>
        </Paper>
      )}
      {requested && data.nodes.length === 0 && (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            No matching connections were found.
          </Text>
        </Paper>
      )}
      {requested && data.nodes.length > 0 && (
        <>
          <SimpleGrid cols={{ base: 1, md: 4 }} mb="lg">
            <Paper withBorder p="lg">
              <Text c="dimmed">Vertices</Text>
              <Title order={2}>{data.nodes.length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Edges</Text>
              <Title order={2}>{data.edges.length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Search</Text>
              <Title order={4}>{search || 'All nodes'}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Selected</Text>
              <Title order={4}>{selectedNode?.label || selectedNode?.type || 'None'}</Title>
            </Paper>
          </SimpleGrid>
          <Paper withBorder p="lg">
            <Text size="xs" c="dimmed" mb="sm">
              Pan and zoom the graph. Select a node to expand its connected neighborhood.
            </Text>
            <div
              style={{
                height: 560,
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
                fitViewOptions={{ padding: 0.2 }}
                nodesDraggable={false}
                nodesConnectable={false}
                edgesFocusable={false}
                elementsSelectable={true}
                onNodeClick={(_, node) => setSelected(node.id)}
                onPaneClick={() => setSelected(null)}
                defaultEdgeOptions={{ type: 'smoothstep' }}
              >
                <Background gap={18} color="#e7ecf4" />
                <Controls showInteractive={false} />
                <MiniMap
                  pannable
                  zoomable
                  nodeColor={(node) => String(node.style?.border || '#8492c9')}
                />
              </ReactFlow>
            </div>
          </Paper>
        </>
      )}
      {selectedNode && (
        <Paper withBorder p="lg" mt="lg">
          <Title order={4}>{selectedNode.label || selectedNode.type}</Title>
          <Text size="sm" c="dimmed" mt="xs">
            Type: {selectedNode.type} · ID: {selectedNode.id}
          </Text>
          <Text size="sm" mt="sm">
            The selected node is the traversal anchor. Change depth to expand or reduce its
            connected neighborhood.
          </Text>
        </Paper>
      )}
    </>
  );
}
