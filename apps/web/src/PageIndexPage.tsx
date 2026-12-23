import { useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Group,
  NavLink,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { api } from './client';
import SearchSuggestions from './SearchSuggestions';

type DocumentSummary = { documentId: string; name: string; status: string };
type Entry = {
  id: string;
  documentId: string;
  location: string;
  title: string;
  summary: string;
  keywords: string[];
  hierarchy: string[];
  textPreview: string;
  factCount: number;
  extractionMethod: string;
};
type Hit = Entry & { filename: string; score: number };

export default function PageIndexPage({ report }: { report: (error: unknown) => void }) {
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [documentId, setDocumentId] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    api<DocumentSummary[]>('/page-index')
      .then((rows) => {
        setDocuments(rows);
        setDocumentId((current) => current || rows[0]?.documentId || '');
      })
      .catch(report);
  }, []);
  useEffect(() => {
    if (documentId)
      api<Entry[]>(`/page-index/${encodeURIComponent(documentId)}`)
        .then(setEntries)
        .catch(report);
  }, [documentId]);
  async function search(searchQuery: string) {
    try {
      setHits(
        await api<Hit[]>('/page-index/search', {
          method: 'POST',
          body: JSON.stringify({ query: searchQuery }),
        }),
      );
    } catch (error) {
      report(error);
    }
  }
  async function reindex() {
    if (!documentId) return;
    try {
      await api(`/page-index/${encodeURIComponent(documentId)}/reindex`, { method: 'POST' });
      setEntries(await api<Entry[]>(`/page-index/${encodeURIComponent(documentId)}`));
    } catch (error) {
      report(error);
    }
  }
  return (
    <>
      <Paper withBorder p="xl" mb="lg">
        <Group justify="space-between">
          <Box>
            <Title order={2}>Document map</Title>
            <Text c="dimmed" mt="xs">
              Browse document sections and search supporting evidence across authorized documents.
            </Text>
          </Box>
          <Button variant="light" disabled={!documentId} onClick={reindex}>
            Reindex selected document
          </Button>
        </Group>
      </Paper>
      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Paper withBorder p="sm">
          <Text fw={700} p="xs">
            Documents
          </Text>
          <ScrollArea h={560}>
            {documents.map((document) => (
              <NavLink
                key={document.documentId}
                active={document.documentId === documentId}
                label={document.name}
                description={document.status}
                onClick={() => setDocumentId(document.documentId)}
              />
            ))}
          </ScrollArea>
        </Paper>
        <Box style={{ gridColumn: 'span 2' }}>
          <Paper withBorder p="lg" mb="lg">
            <Title order={4}>Search the document map</Title>
            <Text size="sm" c="dimmed" mt="xs">
              Search document section text and location details across documents authorized for your
              role.
            </Text>
            <Textarea
              label="Search query"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              mt="md"
              minRows={2}
            />
            <SearchSuggestions
              path={documentId ? '/search-suggestions' : undefined}
              body={{ kind: 'page-index', documentId, purpose: 'business' }}
              heading="Ollama: suggested business topics"
              emptyMessage="No informative business topics were selected from this document's index."
              scopeHint="Suggestions are based on the selected document; searches cover all authorized documents."
              onSelect={(suggestion) => {
                setQuery(suggestion);
                void search(suggestion);
              }}
            />
            <Group mt="md" justify="flex-end">
              <Button disabled={query.trim().length < 2} onClick={() => search(query)}>
                Search index
              </Button>
            </Group>
          </Paper>
          {hits.length > 0 && (
            <Stack mb="lg">
              {hits.map((hit) => (
                <Paper key={`${hit.documentId}-${hit.id}`} withBorder p="lg">
                  <Group justify="space-between">
                    <Text fw={700}>{hit.filename}</Text>
                    <Badge>{hit.score} terms</Badge>
                  </Group>
                  <Text size="sm" c="dimmed">
                    {hit.location} · {hit.factCount} facts
                  </Text>
                  <Text size="sm" mt="sm">
                    {hit.textPreview}
                  </Text>
                </Paper>
              ))}
            </Stack>
          )}
          <Stack>
            {entries.map((entry) => (
              <Paper key={entry.id} withBorder p="lg">
                <Group justify="space-between">
                  <Title order={5}>{entry.title}</Title>
                  <Badge variant="light">{entry.factCount} facts</Badge>
                </Group>
                <Text size="xs" c="dimmed" mt="xs">
                  {entry.hierarchy.join(' > ') || entry.location} · {entry.extractionMethod}
                </Text>
                <Text size="sm" mt="sm">
                  {entry.summary}
                </Text>
                <Group mt="sm">
                  {entry.keywords.map((keyword) => (
                    <Badge key={keyword} variant="outline">
                      {keyword}
                    </Badge>
                  ))}
                </Group>
                <Text size="xs" c="dimmed" mt="sm">
                  Source: {entry.textPreview}
                </Text>
              </Paper>
            ))}
          </Stack>
        </Box>
      </SimpleGrid>
    </>
  );
}
