import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  FileButton,
  Group,
  Paper,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { api, type Doc } from './client';

type Claim = {
  id: string;
  sectionId: string;
  entity: string;
  attribute: string;
  value: string;
  modality: string;
  evidence: string;
};
type Section = { id: string; location: string; text: string };
type Labels = {
  sections: Array<{ sectionId: string; expected: Array<Omit<Claim, 'id' | 'sectionId'>> }>;
  comparisons: Array<{
    sourceFactId: string;
    peerDocumentId: string;
    peerFactId: string;
    expected: string;
  }>;
};
export type Evaluation = {
  id: string;
  documentId: string;
  proposedBy: string;
  created: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy?: string;
  decidedAt?: string;
  reason?: string;
  input: Labels;
  snapshot: {
    claims: Array<Claim & { documentId: string }>;
    comparisons: Array<{
      source: Claim & { documentId: string };
      peer: Claim & { documentId: string };
      recordedKinds: string[];
    }>;
  };
  metrics: {
    extraction: {
      truePositive: number;
      falsePositive: number;
      falseNegative: number;
      precision: number | null;
      recall: number | null;
    };
    comparisons: {
      scored: number;
      ambiguous: number;
      correct: number;
      precision: number | null;
      recall: number | null;
      accuracy: number | null;
    };
  };
};
const emptyClaim = { entity: '', attribute: '', value: '', modality: 'actual', evidence: '' };
const percent = (value: number | null) =>
  value === null ? 'not defined' : `${(value * 100).toFixed(1)}%`;

export default function DocumentEvaluation({
  documentId,
  documents,
  userId,
  canPropose,
  canApprove,
  report,
  onChange,
}: {
  documentId: string;
  documents: Doc[];
  userId: string;
  canPropose: boolean;
  canApprove: boolean;
  report: (error: unknown) => void;
  onChange: (items: Evaluation[]) => void;
}) {
  const [items, setItems] = useState<Evaluation[]>([]);
  const [source, setSource] = useState<{ chunks: Section[]; facts: Claim[] } | null>(null);
  const [peerId, setPeerId] = useState<string | null>(null);
  const [peerFacts, setPeerFacts] = useState<Claim[]>([]);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [sections, setSections] = useState<Labels['sections']>([]);
  const [claim, setClaim] = useState(emptyClaim);
  const [sourceFactId, setSourceFactId] = useState<string | null>(null);
  const [peerFactId, setPeerFactId] = useState<string | null>(null);
  const [kind, setKind] = useState<string | null>('CONTRADICTION');
  const [comparisons, setComparisons] = useState<Labels['comparisons']>([]);
  const [imported, setImported] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function load() {
    const data = await api<Evaluation[]>(
      `/documents/${encodeURIComponent(documentId)}/evaluations`,
    );
    setItems(data);
    onChange(data);
  }
  useEffect(() => {
    let active = true;
    setItems([]);
    setSource(null);
    setSections([]);
    setComparisons([]);
    setImported('');
    setPeerId(null);
    setPeerFacts([]);
    setSectionId(null);
    setSourceFactId(null);
    setPeerFactId(null);
    setNotice('');
    Promise.all([
      api<Evaluation[]>(`/documents/${encodeURIComponent(documentId)}/evaluations`),
      canPropose
        ? api<{ chunks: Section[]; facts: Claim[] }>(`/documents/${encodeURIComponent(documentId)}`)
        : Promise.resolve(null),
    ])
      .then(([data, doc]) => {
        if (active) {
          setItems(data);
          onChange(data);
          setSource(doc);
        }
      })
      .catch((error) => {
        if (active) report(error);
      });
    return () => {
      active = false;
    };
  }, [documentId, canPropose]);
  useEffect(() => {
    let active = true;
    setPeerFacts([]);
    setPeerFactId(null);
    if (peerId)
      api<{ facts: Claim[] }>(`/documents/${encodeURIComponent(peerId)}`)
        .then((doc) => {
          if (active) setPeerFacts(doc.facts);
        })
        .catch((error) => {
          if (active) report(error);
        });
    return () => {
      active = false;
    };
  }, [peerId]);
  async function submit(body: unknown) {
    setBusy(true);
    setNotice('');
    try {
      await api(`/documents/${encodeURIComponent(documentId)}/evaluations`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await load();
      setNotice('Evaluation proposed for independent approval.');
      setSections([]);
      setComparisons([]);
      setImported('');
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function submitImport() {
    let body: unknown;
    try {
      body = JSON.parse(imported);
    } catch {
      report(new Error('The imported evaluation is not valid JSON.'));
      return;
    }
    await submit(body);
  }
  async function decide(id: string, approve: boolean) {
    setBusy(true);
    setNotice('');
    try {
      await api(
        `/documents/${encodeURIComponent(documentId)}/evaluations/${encodeURIComponent(id)}/decision`,
        {
          method: 'POST',
          body: JSON.stringify({ approve, reason }),
        },
      );
      await load();
      setReason('');
      setNotice(approve ? 'Evaluation labels approved.' : 'Evaluation labels rejected.');
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  const factOptions = (facts: Claim[]) =>
    facts.map((fact) => ({
      value: fact.id,
      label: `${fact.entity} · ${fact.attribute}: ${fact.value}`,
    }));
  return (
    <Paper withBorder p="lg">
      <Title order={4}>Human-labelled quality evaluation</Title>
      <Text size="xs" c="dimmed" mt="xs">
        Each proposal records a snapshot of active claims and recorded findings at submission. Only
        an independently approved set is an approved evaluation. Select a section only after
        labelling all expected claims in it; add missing claims as well as extracted ones. Exact
        matches include entity, attribute, value, modality and evidence. A comparison without a
        recorded finding is scored as “no finding”, not proof that no discrepancy exists.
      </Text>
      {notice && (
        <Alert color="teal" mt="sm">
          {notice}
        </Alert>
      )}
      {items.length === 0 && (
        <Text size="sm" mt="sm">
          No accessible evaluations recorded.
        </Text>
      )}
      {items.map((item) => (
        <Paper key={item.id} withBorder p="sm" mt="sm">
          <Text size="sm" fw={600}>
            {item.status} · proposed by {item.proposedBy} ·{' '}
            {new Date(item.created).toLocaleString()}
          </Text>
          <Text size="xs" c="dimmed">
            {item.input.sections.length} labelled section(s) · {item.input.comparisons.length}{' '}
            labelled comparison(s)
            {item.decidedBy && ` · decided by ${item.decidedBy}`}
            {item.reason && ` · ${item.reason}`}
          </Text>
          <Text size="sm">
            Claim precision {percent(item.metrics.extraction.precision)} · recall{' '}
            {percent(item.metrics.extraction.recall)} (matched{' '}
            {item.metrics.extraction.truePositive}, extra {item.metrics.extraction.falsePositive},
            missed {item.metrics.extraction.falseNegative})
          </Text>
          <Text size="sm">
            Comparison accuracy {percent(item.metrics.comparisons.accuracy)} · contradiction
            precision {percent(item.metrics.comparisons.precision)} · recall{' '}
            {percent(item.metrics.comparisons.recall)} · {item.metrics.comparisons.scored} scored ·{' '}
            {item.metrics.comparisons.ambiguous} ambiguous
          </Text>
          <details>
            <summary>Inspect submitted labels and recorded snapshot</summary>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {JSON.stringify(item.input, null, 2)}
            </pre>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {JSON.stringify(item.snapshot, null, 2)}
            </pre>
          </details>
          {item.status !== 'approved' && (
            <Text size="xs" c="orange">
              These scores are not approved ground truth.
            </Text>
          )}
          {item.status === 'pending' && canApprove && item.proposedBy !== userId && (
            <Stack mt="sm">
              <Text size="xs">Review the submitted labels before deciding.</Text>
              <TextInput
                label="Decision rationale"
                value={reason}
                onChange={(event) => setReason(event.currentTarget.value)}
              />
              <Group>
                <Button
                  size="xs"
                  disabled={busy || reason.trim().length < 5}
                  onClick={() => decide(item.id, true)}
                >
                  Approve labels
                </Button>
                <Button
                  size="xs"
                  color="red"
                  variant="light"
                  disabled={busy || reason.trim().length < 5}
                  onClick={() => decide(item.id, false)}
                >
                  Reject labels
                </Button>
              </Group>
            </Stack>
          )}
        </Paper>
      ))}
      {canPropose && source && (
        <Stack mt="md" gap="sm">
          <Title order={5}>Propose labelled examples</Title>
          <Select
            label="Fully labelled source section"
            searchable
            value={sectionId}
            onChange={setSectionId}
            data={source.chunks.map((section) => ({ value: section.id, label: section.location }))}
          />
          {sectionId && (
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {source.chunks.find((item) => item.id === sectionId)?.text}
            </Text>
          )}
          <Checkbox
            label="I have reviewed this whole section for the expected claims"
            checked={!!sectionId && sections.some((item) => item.sectionId === sectionId)}
            disabled={!sectionId}
            onChange={(event) => {
              if (!sectionId) return;
              const checked = event.currentTarget.checked;
              setSections((current) =>
                checked
                  ? [...current, { sectionId, expected: [] }]
                  : current.filter((item) => item.sectionId !== sectionId),
              );
            }}
          />
          {sectionId && sections.some((item) => item.sectionId === sectionId) && (
            <>
              <Select
                label="Copy an extracted claim to review"
                description="Check the copied values against the source before adding them."
                placeholder="Select an extracted claim"
                searchable
                value={null}
                data={factOptions(source.facts.filter((fact) => fact.sectionId === sectionId))}
                onChange={(id) => {
                  const selected = source.facts.find((fact) => fact.id === id);
                  if (selected) {
                    const { entity, attribute, value, modality, evidence } = selected;
                    setClaim({ entity, attribute, value, modality, evidence });
                  }
                }}
              />
              <Group grow>
                <TextInput
                  label="Entity"
                  value={claim.entity}
                  onChange={(event) => setClaim({ ...claim, entity: event.currentTarget.value })}
                />
                <TextInput
                  label="Attribute"
                  value={claim.attribute}
                  onChange={(event) => setClaim({ ...claim, attribute: event.currentTarget.value })}
                />
                <TextInput
                  label="Value"
                  value={claim.value}
                  onChange={(event) => setClaim({ ...claim, value: event.currentTarget.value })}
                />
                <TextInput
                  label="Modality"
                  value={claim.modality}
                  onChange={(event) => setClaim({ ...claim, modality: event.currentTarget.value })}
                />
              </Group>
              <Textarea
                label="Exact source evidence"
                value={claim.evidence}
                onChange={(event) => setClaim({ ...claim, evidence: event.currentTarget.value })}
              />
              <Button
                size="xs"
                variant="light"
                disabled={Object.values(claim).some((value) => !value.trim())}
                onClick={() => {
                  setSections((current) =>
                    current.map((item) =>
                      item.sectionId === sectionId
                        ? { ...item, expected: [...item.expected, claim] }
                        : item,
                    ),
                  );
                  setClaim(emptyClaim);
                }}
              >
                Add expected claim
              </Button>
            </>
          )}
          {sections.map((section) => (
            <div key={section.sectionId}>
              <Text size="xs" fw={600}>
                {source.chunks.find((item) => item.id === section.sectionId)?.location}:{' '}
                {section.expected.length} expected claim(s)
              </Text>
              {section.expected.map((item, index) => (
                <Group key={index}>
                  <Text size="xs">
                    {item.entity} · {item.attribute}: {item.value} · {item.evidence}
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() =>
                      setSections((current) =>
                        current.map((entry) =>
                          entry.sectionId === section.sectionId
                            ? { ...entry, expected: entry.expected.filter((_, i) => i !== index) }
                            : entry,
                        ),
                      )
                    }
                  >
                    Remove
                  </Button>
                </Group>
              ))}
            </div>
          ))}
          <Title order={5}>Label comparison pairs</Title>
          <Select
            label="Document claim"
            searchable
            value={sourceFactId}
            onChange={setSourceFactId}
            data={factOptions(source.facts)}
          />
          <Select
            label="Compare with document"
            searchable
            value={peerId}
            onChange={setPeerId}
            data={documents
              .filter((doc) => doc.id !== documentId)
              .map((doc) => ({ value: doc.id, label: doc.name }))}
          />
          <Select
            label="Other claim"
            searchable
            value={peerFactId}
            onChange={setPeerFactId}
            data={factOptions(peerFacts)}
          />
          <Select
            label="Expected classification"
            value={kind}
            onChange={setKind}
            data={[
              { value: 'NONE', label: 'No finding' },
              { value: 'CONTRADICTION', label: 'Contradiction' },
              { value: 'UNCERTAIN', label: 'Uncertain' },
              { value: 'COMPLIANCE_GAP', label: 'Compliance gap' },
              { value: 'APPARENT_DIFFERENCE', label: 'Apparent difference' },
              { value: 'LEGITIMATE_UPDATE', label: 'Legitimate update' },
            ]}
          />
          <Button
            size="xs"
            variant="light"
            disabled={!sourceFactId || !peerId || !peerFactId || !kind}
            onClick={() => {
              if (sourceFactId && peerId && peerFactId && kind)
                setComparisons((current) => [
                  ...current,
                  { sourceFactId, peerDocumentId: peerId, peerFactId, expected: kind },
                ]);
            }}
          >
            Add comparison
          </Button>
          {comparisons.map((item, index) => (
            <Group key={index}>
              <Text size="xs">
                {factOptions(source.facts).find((fact) => fact.value === item.sourceFactId)?.label}{' '}
                · {documents.find((doc) => doc.id === item.peerDocumentId)?.name} · {item.expected}
              </Text>
              <Button
                size="compact-xs"
                variant="subtle"
                onClick={() => setComparisons((current) => current.filter((_, i) => i !== index))}
              >
                Remove
              </Button>
            </Group>
          ))}
          <Button
            disabled={busy || (!sections.length && !comparisons.length)}
            onClick={() => submit({ sections, comparisons })}
          >
            Submit labels for approval
          </Button>
          <FileButton
            accept="application/json,.json"
            onChange={(file) => {
              if (file && file.size > 64 * 1024) {
                report(new Error('Evaluation files must be at most 64 KB.'));
              } else if (file) void file.text().then(setImported).catch(report);
            }}
          >
            {(props) => (
              <Button variant="light" {...props}>
                Import evaluation JSON
              </Button>
            )}
          </FileButton>
          {imported && (
            <>
              <Text size="xs">
                Review the imported labels before submitting. Format:{' '}
                {'{ "sections": [...], "comparisons": [...] }'}.
              </Text>
              <Textarea
                label="Imported evaluation"
                value={imported}
                onChange={(event) => setImported(event.currentTarget.value)}
                autosize
                minRows={6}
              />
              <Button disabled={busy} onClick={submitImport}>
                Submit imported labels for approval
              </Button>
            </>
          )}
        </Stack>
      )}
    </Paper>
  );
}
