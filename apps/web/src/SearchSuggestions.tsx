import { useEffect, useState } from 'react';
import { Alert, Box, Button, Group, Text } from '@mantine/core';
import { api } from './client';

type Suggestion = { label: string; query: string; nodeId?: string; documentId?: string };

export default function SearchSuggestions({
  path,
  body,
  onSelect,
  emptyMessage,
  idleMessage = 'Select a document to see suggested searches.',
  scopeHint,
  heading = 'Ollama search suggestions',
}: {
  path?: string;
  body?: object;
  onSelect: (suggestion: string, choice?: Suggestion) => void;
  emptyMessage: string;
  idleMessage?: string;
  scopeHint?: string;
  heading?: string;
}) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'empty' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [responseKey, setResponseKey] = useState('');
  const bodyJson = body ? JSON.stringify(body) : undefined;
  const requestKey = path ? `${path}\n${bodyJson ?? ''}` : '';
  const current = requestKey === responseKey;

  useEffect(() => {
    let active = true;
    setResponseKey(requestKey);
    setSuggestions([]);
    setErrorMessage('');
    if (!path) {
      setStatus('idle');
      return;
    }
    setStatus('loading');
    api<{ suggestions: string[]; choices?: Suggestion[] }>(path, { method: 'POST', body: bodyJson })
      .then((result) => {
        if (!active) return;
        const choices =
          result.choices ?? result.suggestions.map((query) => ({ label: query, query }));
        setSuggestions(choices);
        setStatus(choices.length ? 'idle' : 'empty');
      })
      .catch((error: unknown) => {
        if (!active) return;
        setErrorMessage(error instanceof Error ? error.message : 'Search suggestions failed.');
        setStatus('error');
      });
    return () => {
      active = false;
    };
  }, [path, bodyJson, attempt, requestKey]);

  return (
    <Box mt="xs" p="xs" style={{ border: '1px solid #e5e9f4', borderRadius: 8 }}>
      <Text size="xs" fw={600}>
        {heading}
      </Text>
      {!path && (
        <Text size="xs" c="dimmed" mt={4}>
          {idleMessage}
        </Text>
      )}
      {path && (!current || status === 'loading' || (status === 'idle' && !suggestions.length)) && (
        <Text size="xs" c="dimmed" mt={4}>
          Finding suggestions...
        </Text>
      )}
      {path && current && status === 'empty' && (
        <Text size="xs" c="dimmed" mt={4}>
          {emptyMessage}
        </Text>
      )}
      {path && current && status === 'error' && (
        <Alert color="yellow" mt="xs" title="Search suggestions unavailable">
          <Group justify="space-between">
            <Text size="sm">{errorMessage}</Text>
            <Button variant="light" size="xs" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </Button>
          </Group>
        </Alert>
      )}
      {path && current && suggestions.length > 0 && (
        <Group mt="xs" gap="xs">
          {suggestions.map((suggestion) => (
            <Button
              key={`${suggestion.nodeId ?? ''}:${suggestion.label}`}
              size="xs"
              variant="light"
              onClick={() => onSelect(suggestion.query, suggestion)}
              style={{ maxWidth: '100%', height: 'auto', minHeight: 28 }}
              styles={{ label: { whiteSpace: 'normal', textAlign: 'left' } }}
            >
              {suggestion.label}
            </Button>
          ))}
        </Group>
      )}
      {path && current && suggestions.length > 0 && scopeHint && (
        <Text size="xs" c="dimmed" mt="xs">
          {scopeHint}
        </Text>
      )}
    </Box>
  );
}
