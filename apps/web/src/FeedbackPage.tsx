import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { api } from './client';

type Registry = {
  skills: Array<{ name: string; promptVersion: string }>;
  prompts: Array<{ id: string; kind: string; domain: string; version: string }>;
  agents: Array<{ id: string; name: string; promptVersion: string; model: string }>;
  feedback: {
    count: number;
    averageRating: number | null;
    accepted: number | null;
  };
};

export default function FeedbackPage({ report }: { report: (error: unknown) => void }) {
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [targetType, setTargetType] = useState('fact');
  const [targetId, setTargetId] = useState('');
  const [rating, setRating] = useState<number | string>(5);
  const [accepted, setAccepted] = useState('true');
  const [comment, setComment] = useState('');
  const [skill, setSkill] = useState('general');
  const [promptVersion, setPromptVersion] = useState('');
  const [model, setModel] = useState('');
  const [submitted, setSubmitted] = useState('');

  useEffect(() => {
    api<Registry>('/registry').then(setRegistry).catch(report);
  }, []);

  async function submit() {
    try {
      const result = await api<{ id: string }>('/feedback', {
        method: 'POST',
        body: JSON.stringify({
          targetType,
          targetId,
          rating: Number(rating),
          accepted: accepted === 'true',
          comment,
          skill,
          promptVersion: promptVersion || undefined,
          model: model || undefined,
        }),
      });
      setSubmitted(result.id);
      setTargetId('');
      setComment('');
      setRegistry(await api<Registry>('/registry'));
    } catch (error) {
      report(error);
    }
  }

  return (
    <>
      <Paper withBorder p="xl" mb="lg">
        <Title order={2}>Feedback and registry</Title>
        <Text c="dimmed" mt="xs">
          Record user feedback against facts, entities, PageIndex entries, findings or workflows.
          Registry metrics are used to compare prompt and model versions.
        </Text>
      </Paper>
      <SimpleGrid cols={{ base: 1, md: 3 }} mb="lg">
        <Paper withBorder p="lg">
          <Text c="dimmed">Feedback count</Text>
          <Title order={2}>{registry ? registry.feedback.count : '—'}</Title>
        </Paper>
        <Paper withBorder p="lg">
          <Text c="dimmed">Average rating</Text>
          <Title order={2}>{registry?.feedback.averageRating?.toFixed(2) || 'N/A'}</Title>
        </Paper>
        <Paper withBorder p="lg">
          <Text c="dimmed">Acceptance rate</Text>
          <Title order={2}>
            {registry?.feedback.accepted === null || registry?.feedback.accepted === undefined
              ? 'N/A'
              : `${Math.round(registry.feedback.accepted * 100)}%`}
          </Title>
        </Paper>
      </SimpleGrid>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Paper withBorder p="lg">
          <Title order={4}>Submit feedback</Title>
          <Stack mt="md">
            <Select
              label="Target type"
              value={targetType}
              onChange={(value) => setTargetType(value || 'fact')}
              data={[
                { value: 'fact', label: 'Fact' },
                { value: 'entity', label: 'Entity' },
                { value: 'page_index', label: 'PageIndex' },
                { value: 'finding', label: 'Finding' },
                { value: 'workflow', label: 'Workflow' },
              ]}
            />
            <TextInput
              label="Target ID"
              value={targetId}
              onChange={(event) => setTargetId(event.currentTarget.value)}
            />
            <NumberInput label="Rating" min={1} max={5} value={rating} onChange={setRating} />
            <Select
              label="Accepted"
              value={accepted}
              onChange={(value) => setAccepted(value || 'true')}
              data={[
                { value: 'true', label: 'Accepted / correct' },
                { value: 'false', label: 'Rejected / incorrect' },
              ]}
            />
            <Select
              label="Skill"
              value={skill}
              onChange={(value) => setSkill(value || 'general')}
              data={
                registry?.skills.map((entry) => ({
                  value: entry.name,
                  label: entry.name,
                })) || [{ value: 'general', label: 'general' }]
              }
            />
            <TextInput
              label="Prompt version"
              value={promptVersion}
              onChange={(event) => setPromptVersion(event.currentTarget.value)}
            />
            <TextInput
              label="Model"
              value={model}
              onChange={(event) => setModel(event.currentTarget.value)}
            />
            <Textarea
              label="Comment"
              minRows={3}
              value={comment}
              onChange={(event) => setComment(event.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button disabled={!targetId.trim()} onClick={submit}>
                Record feedback
              </Button>
            </Group>
            {submitted && <Badge color="teal">Recorded: {submitted}</Badge>}
          </Stack>
        </Paper>
        <Paper withBorder p="lg">
          <Title order={4}>Active registry</Title>
          <Stack mt="md">
            <Text fw={700}>Skills</Text>
            {registry?.skills.map((entry) => (
              <Group key={entry.name} justify="space-between">
                <Text>{entry.name}</Text>
                <Badge variant="light">{entry.promptVersion}</Badge>
              </Group>
            ))}
            <Text fw={700} mt="sm">
              Agents
            </Text>
            {registry?.agents.map((entry) => (
              <Group key={entry.id} justify="space-between">
                <Text>{entry.name}</Text>
                <Badge variant="light">{entry.promptVersion}</Badge>
              </Group>
            ))}
          </Stack>
        </Paper>
      </SimpleGrid>
    </>
  );
}
