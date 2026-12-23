import { useEffect, useMemo, useRef, useState } from 'react';
import { Graph } from '@antv/g6';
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
  type:
    | 'Domain'
    | 'Concept'
    | 'Claim'
    | 'Fact'
    | 'Document'
    | 'Section'
    | 'Assertion'
    | 'Entity'
    | 'PageIndex';
  label?: string;
  entityType?: string;
};
type GraphEdge = {
  fromId: string;
  toId: string;
  type: string;
};
type GraphData = { nodes: GraphNode[]; edges: GraphEdge[] };
type DocumentOption = { id: string; name: string };

const colors: Record<string, string> = {
  Domain: '#5b61d6',
  Concept: '#a45fbd',
  Claim: '#d68a32',
  Fact: '#2f9c73',
  Document: '#4796b3',
  Section: '#8890a0',
  Assertion: '#2f9c73',
  Entity: '#d68a32',
  PageIndex: '#a45fbd',
};

export default function DenseKnowledgeGraph({
  revision,
  report,
}: {
  revision: number;
  report: (error: unknown) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<Graph | null>(null);
  const [data, setData] = useState<GraphData>({ nodes: [], edges: [] });
  const [documents, setDocuments] = useState<DocumentOption[]>([]);
  const [documentId, setDocumentId] = useState('');
  const [requested, setRequested] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [anchorId, setAnchorId] = useState<string | null>(null);
  const [domain, setDomain] = useState('all');
  const [entityType, setEntityType] = useState('all');
  const [depth, setDepth] = useState('2');
  const [limit, setLimit] = useState('750');
  const [selected, setSelected] = useState<GraphNode | null>(null);

  const domains = useMemo(
    () =>
      [...new Set(data.nodes.filter((node) => node.type === 'Domain').map((node) => node.label))]
        .filter(Boolean)
        .sort(),
    [data],
  );
  const entityTypes = useMemo(
    () =>
      [
        ...new Set(
          data.nodes.filter((node) => node.type === 'Concept').map((node) => node.entityType),
        ),
      ]
        .filter(Boolean)
        .sort(),
    [data],
  );

  useEffect(() => {
    api<DocumentOption[]>('/documents').then(setDocuments).catch(report);
  }, []);

  useEffect(() => {
    if (!requested) return;
    let active = true;
    const params = new URLSearchParams({ depth, limit });
    if (documentId) params.set('documentId', documentId);
    if (search.trim()) params.set('query', search.trim());
    if (anchorId) params.set('start', anchorId);
    if (domain !== 'all') params.set('domain', domain);
    if (entityType !== 'all') params.set('entityType', entityType);
    api<GraphData>(`/knowledge-overview?${params}`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((error: unknown) => {
        if (active) report(error);
      });
    return () => {
      active = false;
    };
  }, [revision, requested, documentId, search, anchorId, domain, entityType, depth, limit]);

  useEffect(() => {
    if (!containerRef.current || !data.nodes.length) return;
    const container = containerRef.current;
    const rect = container.getBoundingClientRect();
    const previous = graphRef.current;
    graphRef.current = null;
    if (previous && typeof previous.destroy === 'function') {
      try {
        previous.destroy();
      } catch {
        // G6 may already be destroyed during React Strict Mode cleanup.
      }
    }
    const graph = new Graph({
      container,
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
      data: {
        nodes: data.nodes.map((node) => ({
          id: node.id,
          data: {
            label: node.label || node.id.slice(0, 14),
            type: node.type,
            color: colors[node.type] || '#8492c9',
          },
        })),
        edges: data.edges.map((edge) => ({
          id: `${edge.fromId}-${edge.type}-${edge.toId}`,
          source: edge.fromId,
          target: edge.toId,
          data: { label: edge.type },
        })),
      },
      node: {
        type: 'circle',
        style: {
          size: 26,
          fill: (datum) => datum.data?.color as string,
          stroke: '#ffffff',
          lineWidth: 2,
          labelText: (datum) => datum.data?.label as string,
          labelPlacement: 'bottom',
          labelFontSize: 11,
          labelFill: '#242944',
        },
      },
      edge: {
        style: {
          stroke: '#b7bfd2',
          lineWidth: 1,
          endArrow: true,
          labelText: (datum) => datum.data?.label as string,
          labelFontSize: 9,
          labelFill: '#6b7280',
        },
      },
      layout: {
        type: 'force',
        preventOverlap: true,
        linkDistance: 105,
        nodeStrength: -30,
        edgeStrength: 0.4,
      },
      behaviors: ['drag-canvas', 'zoom-canvas', 'drag-element'],
      autoFit: 'view',
    });
    graph.on('node:click', (event: unknown) => {
      const target = (event as { target?: { id?: string } }).target;
      const node = data.nodes.find((item) => item.id === target?.id);
      setSelected(node || null);
    });
    void graph.render().catch(() => {
      // G6 can reject an async render after React Strict Mode destroys the instance.
    });
    graphRef.current = graph;
    return () => {
      if (graphRef.current === graph) graphRef.current = null;
      if (typeof graph.destroy === 'function') {
        try {
          graph.destroy();
        } catch {
          // G6 may already be destroyed during React Strict Mode cleanup.
        }
      }
    };
  }, [data]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const resize = () => {
      const graph = graphRef.current;
      if (!graph) return;
      try {
        const rect = container.getBoundingClientRect();
        graph.resize(Math.max(1, rect.width), Math.max(1, rect.height));
      } catch {
        // Ignore resize calls after G6 teardown.
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    window.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <>
      <Paper withBorder p="lg" mb="lg">
        <Group align="start" justify="space-between">
          <Box w={400} maw="100%">
            <Group align="end">
              <TextInput
                label="Search graph"
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                w={280}
                maw="100%"
              />
              <Button
                disabled={!query.trim()}
                onClick={() => {
                  setSearch(query.trim());
                  setAnchorId(null);
                  setRequested(true);
                  setSelected(null);
                }}
              >
                Search
              </Button>
            </Group>
            <SearchSuggestions
              path={documentId ? '/search-suggestions' : undefined}
              body={{
                kind: 'overview',
                documentId,
                domain: domain === 'all' ? undefined : domain,
                entityType: entityType === 'all' ? undefined : entityType,
                limit: Number(limit),
                purpose: 'business',
              }}
              heading="Ollama: suggested business topics"
              emptyMessage="No informative fact-based topics match the selected document and filters."
              scopeHint="Suggestions use extracted facts matching the current filters."
              onSelect={(suggestion, choice) => {
                setQuery(suggestion);
                setSearch(choice?.nodeId ? '' : suggestion);
                setAnchorId(choice?.nodeId ?? null);
                setRequested(true);
                setSelected(null);
              }}
            />
          </Box>
          <Group align="end">
            <Select
              label="Document"
              value={documentId}
              onChange={(value) => {
                setDocumentId(value || '');
                setRequested(!!value);
                setSelected(null);
                setAnchorId(null);
                setSearch('');
                setQuery('');
              }}
              data={[
                { value: '', label: 'Choose a document' },
                ...documents.map((document) => ({
                  value: document.id,
                  label: document.name,
                })),
              ]}
              w={240}
            />
            <Select
              label="Domain"
              value={domain}
              onChange={(value) => {
                setDomain(value || 'all');
                setAnchorId(null);
              }}
              data={[
                { value: 'all', label: 'All domains' },
                ...domains.map((value) => ({ value: value as string, label: value as string })),
              ]}
              w={160}
            />
            <Select
              label="Entity type"
              value={entityType}
              onChange={(value) => {
                setEntityType(value || 'all');
                setAnchorId(null);
              }}
              data={[
                { value: 'all', label: 'All entity types' },
                ...entityTypes.map((value) => ({
                  value: value as string,
                  label: value as string,
                })),
              ]}
              w={180}
            />
            <Select
              label="Depth"
              value={depth}
              onChange={(value) => setDepth(value || '2')}
              data={['0', '1', '2', '3', '4'].map((value) => ({
                value,
                label: value === '0' ? 'Selected only' : `${value} hops`,
              }))}
              w={140}
            />
            <Select
              label="Node limit"
              value={limit}
              onChange={(value) => setLimit(value || '750')}
              data={[
                { value: '250', label: '250 nodes' },
                { value: '750', label: '750 nodes' },
                { value: '1500', label: '1,500 nodes' },
                { value: '3000', label: '3,000 nodes' },
              ]}
              w={150}
            />
          </Group>
        </Group>
      </Paper>
      {!requested && (
        <Paper withBorder p="xl">
          <Stack align="center" gap="xs">
            <Title order={4}>Choose a document or run a search</Title>
            <Text c="dimmed" ta="center">
              No graph is rendered until you select a document or enter a search. This keeps the
              view focused and avoids displaying the entire knowledge base.
            </Text>
          </Stack>
        </Paper>
      )}
      {requested && data.nodes.length === 0 && (
        <Paper withBorder p="xl">
          <Text c="dimmed" ta="center">
            No matching knowledge was found for the current selection.
          </Text>
        </Paper>
      )}
      {requested && data.nodes.length > 0 && (
        <>
          <SimpleGrid cols={{ base: 1, md: 4 }} mb="lg">
            <Paper withBorder p="lg">
              <Text c="dimmed">Nodes</Text>
              <Title order={2}>{data.nodes.length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Edges</Text>
              <Title order={2}>{data.edges.length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Domains</Text>
              <Title order={2}>{domains.length}</Title>
            </Paper>
            <Paper withBorder p="lg">
              <Text c="dimmed">Selected</Text>
              <Title order={4}>{selected?.label || selected?.type || 'None'}</Title>
            </Paper>
          </SimpleGrid>
          <Paper withBorder p="lg">
            <Text size="xs" c="dimmed" mb="sm">
              G6 canvas rendering with server-bounded data. The backend remains the authorization
              boundary.
            </Text>
            <div
              ref={containerRef}
              style={{
                height: 'clamp(480px, calc(100vh - 300px), 820px)',
                width: '100%',
                border: '1px solid #e5e9f4',
                borderRadius: 12,
                overflow: 'hidden',
              }}
            />
          </Paper>
        </>
      )}
      {selected && (
        <Paper withBorder p="lg" mt="lg">
          <Group justify="space-between">
            <Title order={4}>{selected.label || selected.type}</Title>
            <Badge>{selected.type}</Badge>
          </Group>
          <Text size="sm" c="dimmed" mt="xs">
            {selected.id}
          </Text>
        </Paper>
      )}
    </>
  );
}
