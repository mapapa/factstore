import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  AppShell,
  Avatar,
  Badge,
  Box,
  Burger,
  Button,
  Card,
  Container,
  Divider,
  FileButton,
  Group,
  Grid,
  List,
  NavLink,
  Paper,
  Radio,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconBook,
  IconCheck,
  IconFile,
  IconGitBranch,
  IconHistory,
  IconLayoutDashboard,
  IconLock,
  IconLogout,
  IconSearch,
  IconShield,
  IconSparkles,
  IconUpload,
} from '@tabler/icons-react';
import {
  api,
  onAuthenticationRequired,
  resetAuth,
  type Doc,
  type Fact,
  type Finding,
  type Session,
  type Workflow,
  type ReviewContext,
  type FindingResolution,
} from './client';
import WorkflowCanvas from './WorkflowCanvas';
import KnowledgeGraphCanvas from './KnowledgeGraphCanvas';
import PageIndexPage from './PageIndexPage';
import Documentation from './Documentation';
import ResolutionCanvas from './ResolutionCanvas';
import FeedbackPage from './FeedbackPage';
import KnowledgeOverviewCanvas from './KnowledgeOverviewCanvas';
import BootstrapPage from './BootstrapPage';
import SearchSuggestions from './SearchSuggestions';
import WorkflowReviewContext, { ClaimEvidence } from './WorkflowReviewContext';
import DeclinedClaims from './DeclinedClaims';
import DocumentActivity from './DocumentActivity';
const DenseKnowledgeGraph = lazy(() => import('./DenseKnowledgeGraph'));
type Page =
  | 'overview'
  | 'documents'
  | 'document-activity'
  | 'query'
  | 'page-index'
  | 'findings'
  | 'declined-claims'
  | 'workflows'
  | 'graph'
  | 'knowledge-overview'
  | 'dense-graph'
  | 'documentation'
  | 'feedback'
  | 'bootstrap'
  | 'audit';
const nav: [Page, string, typeof IconFile][] = [
  ['overview', 'Overview', IconLayoutDashboard],
  ['documents', 'Documents', IconFile],
  ['document-activity', 'Document activity', IconHistory],
  ['query', 'Find supporting evidence', IconSearch],
  ['page-index', 'Document map', IconSearch],
  ['findings', 'Review differences', IconAlertTriangle],
  ['declined-claims', 'Declined claims', IconHistory],
  ['workflows', 'Review and approval', IconGitBranch],
  ['graph', 'Connection explorer', IconBook],
  ['knowledge-overview', 'Knowledge summary', IconBook],
  ['dense-graph', 'Explore all connections', IconBook],
  ['documentation', 'How FactStore works', IconBook],
  ['feedback', 'Share feedback', IconBook],
  ['bootstrap', 'Initialize FactStore (Admin)', IconBook],
  ['audit', 'Audit trail', IconHistory],
];
const people = [
  { value: 'reader', label: 'Alex · Reader' },
  { value: 'contributor', label: 'Blake · Contributor' },
  { value: 'reviewer', label: 'Casey · Reviewer' },
  { value: 'approver', label: 'Drew · Approver' },
  { value: 'auditor', label: 'Erin · Auditor' },
  { value: 'admin', label: 'Frank · Administrator' },
  { value: 'finance', label: 'Fran · Finance reviewer' },
];
function Heading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <Box mb="xl">
      <Text className="eyebrow">FACTSTORE KNOWLEDGE PLATFORM</Text>
      <Title order={2}>{title}</Title>
      <Text size="sm" c="dimmed" mt={6}>
        {subtitle}
      </Text>
    </Box>
  );
}
function Pill({ s }: { s: string }) {
  return (
    <Badge
      color={
        s === 'accepted' || s === 'completed' || s === 'resolved'
          ? 'teal'
          : s === 'pending' || s === 'open' || s === 'UNCERTAIN'
            ? 'orange'
            : s === 'rejected'
              ? 'red'
              : 'indigo'
      }
      variant="light"
    >
      {s.replaceAll('_', ' ')}
    </Badge>
  );
}
function Empty({ children }: { children: ReactNode }) {
  return (
    <Paper className="empty" p="xl">
      <Text c="dimmed" ta="center">
        {children}
      </Text>
    </Paper>
  );
}
export default function App() {
  const [session, setSession] = useState<Session | null>(null),
    [role, setRole] = useState('reviewer'),
    [page, setPage] = useState<Page>('overview'),
    [error, setError] = useState(''),
    [authenticationRequired, setAuthenticationRequired] = useState(false),
    [revision, setRevision] = useState(0),
    [activityDocumentId, setActivityDocumentId] = useState<string | null>(null),
    [reviewDocumentId, setReviewDocumentId] = useState<string | null>(null),
    [findingTarget, setFindingTarget] = useState<string | null>(null);
  const [opened, { toggle, close }] = useDisclosure(false);
  const refresh = () => setRevision((x) => x + 1);
  const report = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  useEffect(() => onAuthenticationRequired(() => setAuthenticationRequired(true)), []);
  useEffect(() => {
    api<Session | null>('/me')
      .then(setSession)
      .catch(() => {});
  }, []);
  const permitted = (action: string) => !!session?.permissions.includes(action);
  async function login() {
    try {
      setSession(await api<Session>('/demo/login?role=' + role, { method: 'POST' }));
      setAuthenticationRequired(false);
      setError('');
      refresh();
    } catch (e) {
      report(e);
    }
  }
  if (!session)
    return (
      <Box className="login">
        <Paper p="xl" shadow="xl" className="login-box">
          <ThemeIcon size={58}>
            <IconSparkles size={28} />
          </ThemeIcon>
          <Title order={2} mt="lg">
            FactStore Intelligence
          </Title>
          <Text size="sm" c="dimmed" my="lg">
            Turn investment documents, contracts, policies and operating reports into verified,
            traceable knowledge for faster portfolio decisions.
          </Text>
          <Text size="sm" fw={700} mb="xs">
            Built for private equity and investment teams
          </Text>
          <List size="sm" spacing={6} mb="lg">
            <List.Item>Find evidence across portfolio documents in natural language.</List.Item>
            <List.Item>
              Surface conflicts, updates and scope differences before decisions.
            </List.Item>
            <List.Item>Keep reviewer and approver controls with a complete audit trail.</List.Item>
          </List>
          <Badge color="orange" variant="light" mb="md">
            Local demo only · not real authentication
          </Badge>
          <Text size="xs" c="dimmed" mb="sm">
            If login fails, run <b>npm run dev:all</b> in the FactStore folder to start the API and
            UI together.
          </Text>
          <Select
            label="Demo persona"
            data={people}
            value={role}
            onChange={(v) => setRole(v || 'reader')}
          />
          <Button fullWidth mt="lg" onClick={login}>
            Enter workbench
          </Button>
          {error && (
            <Text c="red" mt="sm" size="sm">
              {error}
            </Text>
          )}
        </Paper>
      </Box>
    );
  return (
    <AppShell
      header={{ height: 72 }}
      navbar={{ width: 255, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="lg"
    >
      <AppShell.Header className="header">
        <Group px="xl" h="100%" justify="space-between">
          <Group>
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" />
            <ThemeIcon size={38}>
              <IconSparkles size={22} />
            </ThemeIcon>
            <Box>
              <Text fw={800}>
                factstore<span className="brand-dot">.</span>
              </Text>
              <Text size="xs" c="dimmed">
                ArcadeDB · TypeScript
              </Text>
            </Box>
          </Group>
          <Group>
            <Badge color="orange" variant="outline" visibleFrom="sm">
              Insecure demo
            </Badge>
            <Avatar color="indigo">{session.user.id.slice(0, 1).toUpperCase()}</Avatar>
            <Box visibleFrom="sm">
              <Text fw={700} size="sm">
                {session.user.id}
              </Text>
              <Text size="xs" c="dimmed">
                {session.user.role} · {session.user.department}
              </Text>
            </Box>
            <Button
              variant="subtle"
              color="gray"
              aria-label="Sign out"
              onClick={async () => {
                try {
                  await api('/logout', { method: 'POST' });
                } catch {}
                resetAuth();
                setSession(null);
              }}
            >
              <IconLogout size={18} />
            </Button>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="md" className="nav">
        <Text className="eyebrow" p="sm">
          WORKSPACE
        </Text>
        {nav
          .filter(([p]) => p !== 'audit' || permitted('audit'))
          .map(([p, name, Icon]) => (
            <NavLink
              mb={4}
              key={p}
              label={name}
              leftSection={<Icon size={18} />}
              active={p === page}
              disabled={p === 'bootstrap' && session.user.role !== 'admin'}
              onClick={() => {
                if (p === 'findings') setFindingTarget(null);
                setPage(p);
                close();
              }}
            />
          ))}
        <Paper withBorder mt="auto" p="md">
          <Group gap="xs">
            <IconShield size={18} color="#6167c9" />
            <Text fw={700} size="sm">
              Access scope
            </Text>
          </Group>
          <Text size="xs" mt="xs" c="dimmed">
            {session.user.role} · {session.user.department}
            <br />
            Enforced by Fastify, not the diagram.
          </Text>
        </Paper>
      </AppShell.Navbar>
      <AppShell.Main className="content-area">
        <Container size="xl" py="lg">
          {authenticationRequired && (
            <Alert color="orange" title="Sign in again" mb="lg">
              <Text size="sm">
                Your session expired or the API restarted. Sign in again to continue; your current
                page remains open until you do.
              </Text>
              <Button
                mt="sm"
                size="xs"
                onClick={() => {
                  resetAuth();
                  setAuthenticationRequired(false);
                  setError('');
                  setSession(null);
                }}
              >
                Sign in again
              </Button>
            </Alert>
          )}
          {error && (
            <Paper mb="lg" p="md" withBorder>
              <Group justify="space-between">
                <Text size="sm" c="red">
                  {error}
                </Text>
                <Button size="xs" variant="subtle" onClick={() => setError('')}>
                  Dismiss
                </Button>
              </Group>
            </Paper>
          )}
          {page === 'overview' && (
            <Overview revision={revision} report={report} setPage={setPage} />
          )}
          {page === 'documents' && (
            <Documents
              revision={revision}
              permitted={permitted}
              report={report}
              refresh={refresh}
              onActivity={(id) => {
                setActivityDocumentId(id);
                setPage('document-activity');
              }}
            />
          )}
          {page === 'document-activity' && (
            <DocumentActivity
              initialDocumentId={activityDocumentId}
              report={report}
              userId={session.user.id}
              canPropose={permitted('propose')}
              canApprove={permitted('approve')}
              onReview={(id) => {
                setReviewDocumentId(id);
                setPage('workflows');
              }}
            />
          )}
          {page === 'query' && <Query report={report} />}
          {page === 'page-index' && <PageIndexPage report={report} />}
          {page === 'findings' && (
            <Findings
              revision={revision}
              report={report}
              refresh={refresh}
              permitted={permitted}
              userId={session.user.id}
              initialFindingId={findingTarget}
              onBackToReview={findingTarget ? () => setPage('workflows') : undefined}
            />
          )}
          {page === 'declined-claims' && (
            <DeclinedClaims
              revision={revision}
              report={report}
              refresh={refresh}
              permitted={permitted}
              userId={session.user.id}
              onOpenFinding={(id) => {
                setFindingTarget(id);
                setPage('findings');
              }}
            />
          )}
          {page === 'workflows' && (
            <Workflows
              revision={revision}
              report={report}
              refresh={refresh}
              permitted={permitted}
              userId={session.user.id}
              initialDocumentId={reviewDocumentId}
              onSelectDocument={setReviewDocumentId}
              onOpenFinding={(id) => {
                setFindingTarget(id);
                setPage('findings');
              }}
            />
          )}
          {page === 'graph' && <KnowledgeGraph revision={revision} report={report} />}
          {page === 'knowledge-overview' && (
            <KnowledgeOverview revision={revision} report={report} />
          )}
          {page === 'dense-graph' && <DenseGraphPage revision={revision} report={report} />}
          {page === 'documentation' && <Documentation />}
          {page === 'feedback' && <FeedbackPage report={report} />}
          {page === 'bootstrap' && (
            <BootstrapPage
              report={report}
              onActivity={(id) => {
                setActivityDocumentId(id);
                setPage('document-activity');
              }}
            />
          )}
          {page === 'audit' && <Audit report={report} revision={revision} />}
        </Container>
      </AppShell.Main>
    </AppShell>
  );
}
function Overview({
  revision,
  report,
  setPage,
}: {
  revision: number;
  report: (e: unknown) => void;
  setPage: (p: Page) => void;
}) {
  const [overview, setOverview] = useState<{
    documents: number;
    open: number;
    waiting: number;
  } | null>(null);
  useEffect(() => {
    api<typeof overview>('/overview').then(setOverview).catch(report);
  }, [revision]);
  return (
    <>
      <Heading
        title="Decision intelligence for portfolio teams"
        subtitle="A single view of evidence, differences, approvals and portfolio knowledge."
      />
      <Paper withBorder p="xl" mb="lg">
        <Title order={4}>Why FactStore</Title>
        <Text size="sm" c="dimmed" mt="sm">
          Investment teams work across investment memoranda, contracts, management accounts,
          policies, legal records and operating reports. FactStore converts those sources into
          structured, evidence-grounded knowledge so teams can validate claims without losing the
          original context.
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 3 }} mt="lg">
          <Box>
            <Text fw={700}>Faster diligence</Text>
            <Text size="sm" c="dimmed">
              Search portfolio evidence across documents instead of manually reviewing every page.
            </Text>
          </Box>
          <Box>
            <Text fw={700}>Better decision confidence</Text>
            <Text size="sm" c="dimmed">
              Compare claims, distinguish updates from contradictions and retain the source.
            </Text>
          </Box>
          <Box>
            <Text fw={700}>Governed workflow</Text>
            <Text size="sm" c="dimmed">
              Separate reviewer and approver responsibilities with auditable decisions.
            </Text>
          </Box>
        </SimpleGrid>
      </Paper>
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {[
          ['Documents', overview?.documents ?? '—'],
          ['Open findings', overview?.open ?? '—'],
          ['Awaiting review', overview?.waiting ?? '—'],
        ].map(([label, count]) => (
          <Card className="card" withBorder p="lg" key={label}>
            <Text c="dimmed" fw={600} size="sm">
              {label}
            </Text>
            <Title mt="lg" order={1}>
              {count}
            </Title>
            <Text c="dimmed" size="xs">
              Within your authorized scope
            </Text>
          </Card>
        ))}
      </SimpleGrid>
      <SimpleGrid mt="lg" cols={{ base: 1, md: 2 }}>
        <Paper p="xl" withBorder>
          <IconFile color="#6366d1" />
          <Title mt="sm" order={4}>
            Portfolio document repository
          </Title>
          <Text size="sm" c="dimmed" my="sm">
            Upload portfolio sources, preserve evidence and build a traceable knowledge graph.
          </Text>
          <Button variant="light" onClick={() => setPage('documents')}>
            Repository
          </Button>
        </Paper>
        <Paper p="xl" withBorder>
          <IconGitBranch color="#6366d1" />
          <Title mt="sm" order={4}>
            Review and approval
          </Title>
          <Text size="sm" c="dimmed" my="sm">
            Inspect durable workflow checkpoints and two-stage human approval.
          </Text>
          <Button variant="light" onClick={() => setPage('workflows')}>
            Workflows
          </Button>
        </Paper>
      </SimpleGrid>
      <Paper withBorder p="xl" mt="lg">
        <Title order={4}>Future developments</Title>
        <Text size="sm" c="dimmed" mt="sm">
          The platform roadmap includes portfolio-level dashboards, automated monitoring of new
          information, comparable company and deal intelligence, advanced graph analytics,
          model-backed diligence workflows and integrations with investment systems.
        </Text>
        <Text size="xs" c="dimmed" mt="sm">
          Roadmap items are directional and not yet production functionality.
        </Text>
      </Paper>
    </>
  );
}
function Documents({
  revision,
  permitted,
  report,
  refresh,
  onActivity,
}: {
  revision: number;
  permitted: (a: string) => boolean;
  report: (e: unknown) => void;
  refresh: () => void;
  onActivity: (id: string) => void;
}) {
  const [docs, setDocs] = useState<Doc[]>([]),
    [department, setDepartment] = useState('operations'),
    [classification, setClassification] = useState('internal'),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<{ name: string; facts: Fact[] } | null>(null);
  useEffect(() => {
    api<Doc[]>('/documents').then(setDocs).catch(report);
  }, [revision]);
  async function upload(file: File | null) {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append('department', department);
      body.append('classification', classification);
      body.append('file', file);
      await api('/documents', { method: 'POST', body });
      refresh();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Heading
        title="Documents"
        subtitle="Source files are processed into ArcadeDB vertices with section-level provenance."
      />
      {permitted('upload') && (
        <Paper withBorder p="lg" mb="lg">
          <Group justify="space-between" align="end">
            <Box>
              <Text fw={700}>Upload a new document</Text>
              <Text size="xs" c="dimmed">
                PDF, Word, Excel · 15MB maximum
              </Text>
            </Box>
            <Group>
              <Select
                label="Department"
                size="sm"
                w={135}
                data={['operations', 'security', 'finance', 'legal', 'hr']}
                value={department}
                onChange={(v) => setDepartment(v || 'operations')}
              />
              <Select
                label="Classification"
                size="sm"
                w={135}
                data={['internal', 'restricted']}
                value={classification}
                onChange={(v) => setClassification(v || 'internal')}
              />
              <FileButton onChange={upload} accept=".pdf,.docx,.xlsx">
                {(props) => (
                  <Button {...props} loading={busy} leftSection={<IconUpload size={16} />}>
                    Upload document
                  </Button>
                )}
              </FileButton>
            </Group>
          </Group>
        </Paper>
      )}
      {docs.length === 0 ? (
        <Empty>No documents in your scope.</Empty>
      ) : (
        <Paper withBorder>
          <ScrollArea>
            <Table striped highlightOnHover verticalSpacing="md">
              <Table.Thead>
                <Table.Tr>
                  {['Name', 'Skill', 'Department', 'Access', 'Status', ''].map((h) => (
                    <Table.Th key={h}>{h}</Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {docs.map((d) => (
                  <Table.Tr key={d.id}>
                    <Table.Td>
                      <Text fw={700} size="sm">
                        {d.name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {d.id.slice(0, 8)}
                      </Text>
                    </Table.Td>
                    <Table.Td>{d.domain}</Table.Td>
                    <Table.Td>{d.department}</Table.Td>
                    <Table.Td>
                      <Badge variant="outline">{d.classification}</Badge>
                    </Table.Td>
                    <Table.Td>
                      <Pill s={d.status} />
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs">
                        <Button
                          size="xs"
                          variant="subtle"
                          onClick={async () => {
                            try {
                              setSelected(await api('/documents/' + d.id));
                            } catch (e) {
                              report(e);
                            }
                          }}
                        >
                          Inspect
                        </Button>
                        <Button size="xs" variant="subtle" onClick={() => onActivity(d.id)}>
                          Activity
                        </Button>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Paper>
      )}
      {selected && (
        <Paper withBorder p="lg" mt="lg">
          <Group justify="space-between">
            <Title order={4}>{selected.name}</Title>
            <Button variant="subtle" onClick={() => setSelected(null)}>
              Close
            </Button>
          </Group>
          {selected.facts.map((f) => (
            <Box key={f.id} mt="md" className="claim">
              <Text fw={700}>
                {f.attribute}: {f.value}
              </Text>
              <Text size="xs" c="dimmed">
                {f.evidence}
              </Text>
            </Box>
          ))}
          {!selected.facts.length && (
            <Text c="dimmed" mt="md">
              No facts extracted.
            </Text>
          )}
        </Paper>
      )}
    </>
  );
}
function Query({ report }: { report: (e: unknown) => void }) {
  const [prompt, setPrompt] = useState(''),
    [result, setResult] = useState<{
      answer: string;
      hits: { documentId: string; filename: string; location: string; snippet: string }[];
      warnings?: string[];
    } | null>(null);
  async function go(question: string) {
    try {
      setResult(
        await api('/query-plan', {
          method: 'POST',
          body: JSON.stringify({ prompt: question }),
        }),
      );
    } catch (e) {
      report(e);
    }
  }
  async function goSuggested(documentId: string, factId: string) {
    try {
      setResult(
        await api('/query-plan/suggestion', {
          method: 'POST',
          body: JSON.stringify({ documentId, factId }),
        }),
      );
    } catch (e) {
      report(e);
    }
  }
  return (
    <>
      <Heading
        title="Evidence search"
        subtitle="Retrieval searches authorized extracted facts; results may include pending or rejected documents."
      />
      <Paper withBorder p="lg">
        <Textarea
          minRows={3}
          label="Ask the repository"
          placeholder="Ask a business question about your documents"
          value={prompt}
          onChange={(e) => setPrompt(e.currentTarget.value)}
        />
        <SearchSuggestions
          path="/search-suggestions"
          body={{ kind: 'evidence', purpose: 'business' }}
          heading="Ollama: suggested business questions"
          emptyMessage="No informative questions were selected from accessible facts."
          scopeHint="Selecting a suggestion opens its source-linked fact. Typed questions use the query planner."
          onSelect={(suggestion, choice) => {
            setPrompt(suggestion);
            if (choice?.documentId && choice.nodeId)
              void goSuggested(choice.documentId, choice.nodeId);
            else void go(suggestion);
          }}
        />
        <Group mt="md" justify="space-between">
          <Text size="xs" c="dimmed">
            <IconLock size={14} /> Access-controlled provenance
          </Text>
          <Button disabled={prompt.trim().length < 2} onClick={() => go(prompt)}>
            Find evidence
          </Button>
        </Group>
      </Paper>
      {result && (
        <Stack mt="lg">
          <Paper withBorder p="lg">
            <Text>{result.answer}</Text>
            {result.warnings?.map((warning) => (
              <Alert key={warning} color="orange" mt="sm">
                {warning}
              </Alert>
            ))}
            {'plan' in result && (
              <Text size="xs" c="dimmed" mt="xs">
                Structured query: {JSON.stringify(result.plan)}
              </Text>
            )}
          </Paper>
          {result.hits.map((hit, i) => (
            <Paper withBorder p="lg" key={i}>
              <Group justify="space-between">
                <Text size="sm" fw={700}>
                  {hit.filename}
                </Text>
                <Badge variant="light">{hit.location}</Badge>
              </Group>
              <Text className="snippet" mt="md" size="sm">
                {hit.snippet}
              </Text>
            </Paper>
          ))}
        </Stack>
      )}
    </>
  );
}
function Findings({
  revision,
  report,
  refresh,
  permitted,
  userId,
  initialFindingId,
  onBackToReview,
}: {
  revision: number;
  report: (e: unknown) => void;
  refresh: () => void;
  permitted: (a: string) => boolean;
  userId: string;
  initialFindingId: string | null;
  onBackToReview?: () => void;
}) {
  const [items, setItems] = useState<Finding[]>([]),
    [selected, setSelected] = useState<Finding | null>(null),
    [resolution, setResolution] = useState<FindingResolution | null>(null),
    [loadingResolution, setLoadingResolution] = useState(false),
    [submitting, setSubmitting] = useState(false),
    [recommendation, setRecommendation] = useState<'accept' | 'decline' | null>(null),
    [note, setNote] = useState('');
  useEffect(() => {
    api<Finding[]>('/findings')
      .then((rows) => {
        setItems(rows);
        setSelected(
          (old) =>
            rows.find((f) => f.id === old?.id) ||
            rows.find((f) => f.id === initialFindingId) ||
            rows[0] ||
            null,
        );
      })
      .catch(report);
  }, [revision]);
  useEffect(() => {
    let active = true;
    setResolution(null);
    if (!selected) {
      setLoadingResolution(false);
      return () => {
        active = false;
      };
    }
    setLoadingResolution(true);
    api<FindingResolution>(`/findings/${encodeURIComponent(selected.id)}/resolution`)
      .then((result) => {
        if (active) setResolution(result);
      })
      .catch((error) => {
        if (active) report(error);
      })
      .finally(() => {
        if (active) setLoadingResolution(false);
      });
    return () => {
      active = false;
    };
  }, [selected?.id, revision]);
  async function decide(mode: 'propose' | 'approve' | 'reject') {
    if (!selected || !resolution || submitting || note.trim().length < 5) return;
    if (mode === 'propose' && !recommendation) return;
    setSubmitting(true);
    try {
      await api(
        `/findings/${encodeURIComponent(selected.id)}/${mode === 'propose' ? 'propose' : 'decide'}`,
        {
          method: 'POST',
          body: JSON.stringify(
            mode === 'propose'
              ? { note: note.trim(), claimRecommendation: recommendation }
              : { approve: mode === 'approve', reason: note.trim() },
          ),
        },
      );
      setNote('');
      setRecommendation(null);
      setResolution(null);
      refresh();
    } catch (e) {
      report(e);
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <>
      <Heading
        title="Discrepancies"
        subtitle="Review candidate contradictions before accepting authoritative information."
      />
      {onBackToReview && (
        <Button variant="light" mb="md" onClick={onBackToReview}>
          Back to document review
        </Button>
      )}
      {!items.length ? (
        <Empty>No discrepancy candidates yet.</Empty>
      ) : (
        <Grid>
          <Grid.Col span={{ base: 12, md: 4 }}>
            <Paper p="sm" withBorder>
              {items.map((f) => (
                <NavLink
                  key={f.id}
                  active={selected?.id === f.id}
                  disabled={submitting}
                  label={f.kind}
                  description={f.nameB}
                  onClick={() => {
                    setSelected(f);
                    setNote('');
                    setRecommendation(null);
                  }}
                />
              ))}
            </Paper>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 8 }}>
            {selected && (
              <Stack>
                {loadingResolution && (
                  <Paper withBorder p="lg">
                    <Text>Loading claim evidence and resolution...</Text>
                  </Paper>
                )}
                {!loadingResolution && !resolution && (
                  <Alert color="red">
                    The claim evidence could not be loaded. Resolution is unavailable.
                  </Alert>
                )}
                {resolution && (
                  <>
                    <Paper withBorder p="lg">
                      <Group justify="space-between">
                        <Title order={4}>1. Compare the claims</Title>
                        <Pill s={resolution.status} />
                      </Group>
                      <Text size="sm" c="dimmed" mt="sm">
                        {resolution.kind}: {resolution.rationale}
                      </Text>
                      <SimpleGrid cols={{ base: 1, lg: 2 }} mt="lg">
                        <Paper className="claim" p="sm">
                          <Text fw={700} mb="xs">
                            Existing claim · {resolution.claimA.documentName}
                          </Text>
                          <ClaimEvidence {...resolution.claimA} />
                        </Paper>
                        <Paper className="claim" p="sm">
                          <Text fw={700} mb="xs">
                            Incoming claim · {resolution.claimB.documentName}
                          </Text>
                          <ClaimEvidence {...resolution.claimB} />
                        </Paper>
                      </SimpleGrid>
                    </Paper>
                    <Paper withBorder p="lg">
                      <Title order={4}>2. Decide what to do with the incoming claim</Title>
                      <Text size="sm" mt="xs">
                        A reviewer recommends accepting or declining the incoming claim. A different
                        approver must confirm that recommendation. Declined claims are excluded from
                        normal fact search and graphs; the original source remains available.
                      </Text>
                      {resolution.status === 'open' &&
                        resolution.approval.status === 'rejected' && (
                          <Alert color="orange" mt="md" title="Previous recommendation sent back">
                            {resolution.approval.reason || 'No reason recorded.'} Submit a new
                            recommendation below.
                          </Alert>
                        )}
                      {resolution.status === 'open' && permitted('propose') && (
                        <Radio.Group
                          mt="md"
                          label="Your recommendation for the incoming claim"
                          description="Select one option and provide a rationale of at least five characters."
                          value={recommendation ?? ''}
                          onChange={(value) =>
                            setRecommendation(
                              value === 'accept' || value === 'decline' ? value : null,
                            )
                          }
                          withAsterisk
                        >
                          <Stack gap="xs" mt="xs">
                            <Radio
                              value="accept"
                              label="Accept the incoming claim"
                              disabled={submitting}
                            />
                            <Radio
                              value="decline"
                              label="Decline the incoming claim"
                              disabled={submitting}
                            />
                          </Stack>
                        </Radio.Group>
                      )}
                      {resolution.status === 'open' &&
                        recommendation &&
                        resolution.claimB.reviewStatus &&
                        (recommendation === 'accept' ? 'accepted' : 'declined') !==
                          resolution.claimB.reviewStatus && (
                          <Alert color="orange" mt="sm">
                            The incoming claim is currently {resolution.claimB.reviewStatus}. If
                            independently approved, this recommendation changes its status
                            everywhere it is used.
                          </Alert>
                        )}
                      {resolution.status === 'open' && !permitted('propose') && (
                        <Alert color="blue" mt="md">
                          A reviewer must submit a recommendation. Your current role cannot propose
                          one.
                        </Alert>
                      )}
                      {resolution.status === 'proposed' && (
                        <Alert
                          color="blue"
                          mt="md"
                          title="Recommendation awaiting independent approval"
                        >
                          {resolution.review.actor || 'A reviewer'} recommends{' '}
                          {resolution.review.recommendation === 'accept'
                            ? 'accepting the incoming claim'
                            : resolution.review.recommendation === 'decline'
                              ? 'declining the incoming claim'
                              : 'resolving the issue without a recorded claim decision'}
                          . Reason: {resolution.review.note || 'Unavailable'}
                        </Alert>
                      )}
                      {resolution.status === 'proposed' && resolution.review.actor === userId && (
                        <Alert color="orange" mt="sm">
                          You submitted this recommendation. A different approver must decide it.
                        </Alert>
                      )}
                      {resolution.status === 'proposed' && !permitted('approve') && (
                        <Alert color="blue" mt="sm">
                          Ask an independent approver to confirm the recommendation or send it back.
                          In the local demo, sign out and choose the Approver persona.
                        </Alert>
                      )}
                      {resolution.status === 'resolved' && (
                        <Alert color="teal" mt="md" title="Resolution approved">
                          {resolution.approval.claimDecision
                            ? `The incoming claim was ${resolution.approval.claimDecision}.`
                            : 'This older resolution did not record an individual claim decision.'}{' '}
                          Approver: {resolution.approval.actor || 'Unavailable'}. Reason:{' '}
                          {resolution.approval.reason || 'Unavailable'}
                        </Alert>
                      )}
                      {((resolution.status === 'open' && permitted('propose')) ||
                        (resolution.status === 'proposed' &&
                          permitted('approve') &&
                          resolution.review.actor !== userId)) && (
                        <>
                          <Textarea
                            mt="md"
                            value={note}
                            disabled={submitting}
                            onChange={(e) => setNote(e.currentTarget.value)}
                            label="Rationale"
                            description={
                              note.trim().length < 5
                                ? `Enter at least ${5 - note.trim().length} more character(s).`
                                : 'Explain your decision using the evidence above.'
                            }
                            minRows={3}
                            maxLength={2000}
                            withAsterisk
                          />
                          <Group mt="md">
                            {resolution.status === 'open' && (
                              <Button
                                loading={submitting}
                                disabled={!recommendation || note.trim().length < 5}
                                onClick={() => decide('propose')}
                              >
                                Propose resolution
                              </Button>
                            )}
                            {resolution.status === 'proposed' && (
                              <>
                                <Button
                                  color="teal"
                                  loading={submitting}
                                  disabled={note.trim().length < 5}
                                  onClick={() => decide('approve')}
                                >
                                  Approve recommendation
                                  {resolution.review.recommendation
                                    ? ` (${resolution.review.recommendation} claim)`
                                    : ''}
                                </Button>
                                <Button
                                  color="red"
                                  variant="light"
                                  loading={submitting}
                                  disabled={note.trim().length < 5}
                                  onClick={() => decide('reject')}
                                >
                                  Send back for review
                                </Button>
                              </>
                            )}
                          </Group>
                        </>
                      )}
                    </Paper>
                    <ResolutionCanvas resolution={resolution} />
                  </>
                )}
              </Stack>
            )}
          </Grid.Col>
        </Grid>
      )}
    </>
  );
}
function Workflows({
  revision,
  report,
  refresh,
  permitted,
  userId,
  initialDocumentId,
  onSelectDocument,
  onOpenFinding,
}: {
  revision: number;
  report: (e: unknown) => void;
  refresh: () => void;
  permitted: (a: string) => boolean;
  userId: string;
  initialDocumentId: string | null;
  onSelectDocument: (id: string | null) => void;
  onOpenFinding: (id: string) => void;
}) {
  const [items, setItems] = useState<Workflow[]>([]),
    [documents, setDocuments] = useState<Doc[]>([]),
    [selected, setSelected] = useState<string | null>(initialDocumentId),
    [detail, setDetail] = useState<Workflow | null>(null),
    [context, setContext] = useState<ReviewContext | null>(null),
    [loading, setLoading] = useState(false),
    [submitting, setSubmitting] = useState(false),
    [note, setNote] = useState(''),
    [rec, setRec] = useState<string | null>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    Promise.all([api<Workflow[]>('/workflows'), api<Doc[]>('/documents')])
      .then(([rows, docs]) => {
        if (!active) return;
        setItems(rows);
        setDocuments(docs);
        setSelected((old) =>
          old && rows.some((w) => w.documentId === old) ? old : rows[0]?.documentId || null,
        );
      })
      .catch((error) => {
        if (active) report(error);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  useEffect(() => {
    let active = true;
    setDetail(null);
    setContext(null);
    if (!selected) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    setLoading(true);
    Promise.all([
      api<Workflow>('/workflows/' + encodeURIComponent(selected)),
      api<ReviewContext>('/workflows/' + encodeURIComponent(selected) + '/review-context'),
    ])
      .then(([workflow, reviewContext]) => {
        if (!active) return;
        setDetail(workflow);
        setContext(reviewContext);
      })
      .catch((error) => {
        if (active) report(error);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selected, revision]);
  async function act(kind: 'recommend' | 'approve', yes = true) {
    if (
      !selected ||
      detail?.documentId !== selected ||
      context?.document.id !== selected ||
      (kind === 'recommend' && !rec)
    )
      return;
    setSubmitting(true);
    try {
      await api(`/workflows/${selected}/${kind}`, {
        method: 'POST',
        body: JSON.stringify(
          kind === 'recommend' ? { decision: rec, reason: note } : { approve: yes, reason: note },
        ),
      });
      setNote('');
      setRec(null);
      refresh();
    } catch (e) {
      report(e);
    } finally {
      setSubmitting(false);
    }
  }
  const recommendation = detail?.values?.recommendation;
  const reviewReason = detail?.values?.reviewReason;
  const hasReviewContext =
    (recommendation === 'accept' || recommendation === 'reject') &&
    !!detail?.reviewer &&
    !!reviewReason?.trim();
  const selfApproval = !!detail?.reviewer && detail.reviewer === userId;
  return (
    <>
      <Heading
        title="Workflow orchestration"
        subtitle="Durable LangGraph execution and two independent human review gates."
      />
      <Paper withBorder p="lg" mb="lg">
        <Select
          label="Document workflow"
          searchable
          value={selected}
          onChange={(value) => {
            setSelected(value);
            setDetail(null);
            setContext(null);
            onSelectDocument(value);
            setNote('');
            setRec(null);
          }}
          data={items.map((w) => ({
            value: w.documentId,
            label: `${documents.find((doc) => doc.id === w.documentId)?.name || 'Document unavailable'} · ${w.documentId.slice(0, 8)} · ${w.stage.replaceAll('_', ' ')}`,
          }))}
        />
      </Paper>
      <WorkflowCanvas
        workflow={detail}
        reviewSummary={
          context ? { facts: context.facts.length, findings: context.findings.length } : undefined
        }
        onReviewSelect={() =>
          reviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      />
      {loading && (
        <Text size="sm" c="dimmed" mt="lg">
          Loading review evidence...
        </Text>
      )}
      <Box ref={reviewRef}>
        {detail && context && (detail.stage === 'approval_pending' || detail.reviewer) && (
          <>
            {recommendation && (
              <Alert color="blue" mt="lg" title="Reviewer recommendation">
                {detail.reviewer || 'Unknown reviewer'} recommends{' '}
                {recommendation === 'accept' ? 'acceptance' : 'rejection'}. Rationale:{' '}
                {reviewReason || 'Unavailable'}
              </Alert>
            )}
            {detail.stage === 'approval_pending' && !hasReviewContext && (
              <Alert color="red" mt="md">
                The reviewer, recommendation or rationale is unavailable. Approval controls are
                disabled.
              </Alert>
            )}
            {detail.stage === 'approval_pending' && (
              <Text size="sm" mt="sm">
                Approving a recommendation to reject rejects the document. Rejecting a
                recommendation also rejects the document; it does not return the workflow for
                another review.
              </Text>
            )}
            {detail.stage === 'approval_pending' && selfApproval && (
              <Alert color="orange" mt="sm">
                The reviewer cannot approve their own recommendation.
              </Alert>
            )}
          </>
        )}
        {detail && context && detail.stage === 'completed' && (
          <Alert color="teal" mt="lg" title="Final document decision">
            Outcome: {context.document.status}. Approver: {detail.approver || 'Unavailable'}.
            Rationale: {detail.values?.approvalReason || 'Unavailable'}
          </Alert>
        )}
        {context && (
          <WorkflowReviewContext
            key={context.document.id}
            context={context}
            onOpenFinding={(id) => {
              onSelectDocument(selected);
              onOpenFinding(id);
            }}
          />
        )}
      </Box>
      {detail && context && (
        <Paper withBorder p="lg" mt="lg">
          <Group justify="space-between">
            <Title order={4}>Document decision</Title>
            <Pill s={detail.stage} />
          </Group>
          <Text size="xs" mt="sm" c="dimmed">
            Pending node: {detail.graphNext?.join(', ') || 'none'} · Reviewer:{' '}
            {detail.reviewer || 'unassigned'} · Approver: {detail.approver || 'unassigned'}
          </Text>
          {detail.stage === 'review_pending' && permitted('propose') && (
            <Select
              label="Recommendation"
              mt="lg"
              value={rec}
              onChange={setRec}
              placeholder="Choose a recommendation"
              data={[
                { value: 'accept', label: 'Recommend acceptance' },
                { value: 'reject', label: 'Recommend rejection' },
              ]}
            />
          )}
          <Textarea
            minRows={3}
            mt="lg"
            label="Decision rationale"
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
          <Group mt="md">
            {detail.stage === 'review_pending' && permitted('propose') && (
              <Button
                loading={submitting}
                disabled={!rec || note.trim().length < 5}
                onClick={() => act('recommend')}
              >
                Submit review
              </Button>
            )}
            {detail.stage === 'approval_pending' && permitted('approve') && (
              <>
                <Button
                  loading={submitting}
                  disabled={
                    selfApproval ||
                    !hasReviewContext ||
                    note.trim().length < 5 ||
                    (recommendation === 'accept' && context.acceptanceBlocked)
                  }
                  onClick={() => act('approve', true)}
                >
                  Approve recommendation (
                  {recommendation === 'accept' ? 'accept document' : 'reject document'})
                </Button>
                <Button
                  color="red"
                  variant="light"
                  loading={submitting}
                  disabled={selfApproval || !hasReviewContext || note.trim().length < 5}
                  onClick={() => act('approve', false)}
                >
                  Reject recommendation (reject document)
                </Button>
              </>
            )}
          </Group>
        </Paper>
      )}
    </>
  );
}
function KnowledgeGraph({ revision, report }: { revision: number; report: (e: unknown) => void }) {
  return (
    <>
      <Heading
        title="Knowledge graph"
        subtitle="Search, traverse and inspect native ArcadeDB assertion relationships."
      />
      <KnowledgeGraphCanvas revision={revision} report={report} />
    </>
  );
}

function KnowledgeOverview({
  revision,
  report,
}: {
  revision: number;
  report: (e: unknown) => void;
}) {
  return (
    <>
      <Heading
        title="Knowledge summary"
        subtitle="A bird's-eye view of topics, documents, source evidence and extracted facts."
      />
      <KnowledgeOverviewCanvas revision={revision} report={report} />
    </>
  );
}

function DenseGraphPage({ revision, report }: { revision: number; report: (e: unknown) => void }) {
  return (
    <>
      <Heading
        title="Explore all connections"
        subtitle="Explore how topics, documents, evidence and facts connect across the knowledge base."
      />
      <Suspense fallback={<Text c="dimmed">Loading dense graph renderer...</Text>}>
        <DenseKnowledgeGraph revision={revision} report={report} />
      </Suspense>
    </>
  );
}
function Audit({ revision, report }: { revision: number; report: (e: unknown) => void }) {
  const [rows, setRows] = useState<
    {
      id: string;
      action: string;
      actor: string;
      target: string;
      created: string;
      details?: unknown;
    }[]
  >([]);
  useEffect(() => {
    api<typeof rows>('/audit').then(setRows).catch(report);
  }, [revision]);
  return (
    <>
      <Heading
        title="Audit trail"
        subtitle="Human decisions and document operations retained inside ArcadeDB."
      />
      {rows.map((r) => (
        <Paper key={r.id} mb="xs" p="lg" withBorder>
          <Group justify="space-between">
            <Text fw={700}>{r.action}</Text>
            <Text size="xs" c="dimmed">
              {r.created}
            </Text>
          </Group>
          <Text size="sm" c="dimmed">
            {r.actor} · {r.target.slice(0, 8)}
          </Text>
          {r.details != null && (
            <details>
              <summary>Decision details</summary>
              <Text
                component="pre"
                size="xs"
                style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {JSON.stringify(r.details, null, 2)}
              </Text>
            </details>
          )}
        </Paper>
      ))}
    </>
  );
}
