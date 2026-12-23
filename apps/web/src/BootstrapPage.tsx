import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Loader,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { AllCommunityModule, ModuleRegistry, type ColDef } from 'ag-grid-community';
import { AgGridReact } from 'ag-grid-react';
import 'ag-grid-community/styles/ag-grid.css';
import 'ag-grid-community/styles/ag-theme-quartz.css';
import { api } from './client';
import {
  persistBootstrapRun,
  persistBootstrapSelection,
  restoreBootstrapRun,
  subscribeToBootstrap,
} from './bootstrapEvents';
import {
  requestFinished,
  requestStarted,
  runFailed,
  runStarted,
  setClassification,
  setConcurrency,
  setConfirm,
  setDepartment,
  setReset,
  tick,
  type BootstrapResult,
} from './bootstrapSlice';
import { useAppDispatch, useAppSelector } from './bootstrapStore';

ModuleRegistry.registerModules([AllCommunityModule]);

type FileProcessRow = {
  file: string;
  status: 'Queued' | 'Processing' | 'Completed' | 'Failed';
  currentTask: string;
  warnings: number;
  errors: number;
  startedAt?: string;
  completedAt?: string;
  duration: string;
};

export default function BootstrapPage({
  report,
  onActivity,
}: {
  report: (error: unknown) => void;
  onActivity: (documentId: string) => void;
}) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const dispatch = useAppDispatch();
  const {
    busy,
    running,
    status,
    result,
    events,
    summary,
    startedAt,
    elapsedSeconds,
    selectedFileNames,
    department,
    classification,
    concurrency,
    reset,
    confirm,
  } = useAppSelector((state) => state.bootstrap);
  const runId = result?.runId;

  useEffect(() => {
    const checkApiStatus = () => {
      void restoreBootstrapRun().catch((error) => report(error));
    };
    checkApiStatus();
    const interval = window.setInterval(checkApiStatus, 10000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (runId && running) subscribeToBootstrap(runId);
    dispatch(tick(Date.now()));
    if (!running) return;
    const timer = window.setInterval(() => dispatch(tick(Date.now())), 1000);
    return () => window.clearInterval(timer);
  }, [dispatch, runId, running]);

  async function run() {
    dispatch(requestStarted());
    try {
      if (selectedFiles.length) {
        const body = new FormData();
        for (const file of selectedFiles) body.append('file', file, file.name);
        body.append('reset', String(reset));
        body.append('department', department);
        body.append('classification', classification);
        body.append('concurrency', String(concurrency));
        if (reset) body.append('confirm', confirm);
        const uploaded = await api<BootstrapResult>('/bootstrap/upload', {
          method: 'POST',
          body,
        });
        dispatch(
          runStarted({
            result: uploaded,
            selectedFileNames: selectedFiles.map((file) => file.name),
            now: Date.now(),
          }),
        );
        if (uploaded.runId) {
          persistBootstrapRun(uploaded.runId);
          persistBootstrapSelection(selectedFiles.map((file) => file.name));
          subscribeToBootstrap(uploaded.runId);
        }
      }
    } catch (error) {
      dispatch(runFailed());
      report(error);
    } finally {
      dispatch(requestFinished());
    }
  }

  function browseDirectory() {
    const input = directoryInputRef.current;
    if (!input) return;
    input.value = '';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
    input.click();
  }

  function browseDocuments() {
    fileInputRef.current?.click();
  }

  function selectFiles(files: File[]) {
    const supported = new Set(['pdf', 'docx', 'xlsx']);
    setSelectedFiles(
      files.filter((file) => supported.has(file.name.split('.').at(-1)?.toLowerCase() || '')),
    );
  }

  function formatElapsed(seconds: number) {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }

  function formatTimestamp(value?: string) {
    if (!value) return 'Time unavailable';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? 'Time unavailable'
      : date.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
  }

  function formatDuration(milliseconds: number) {
    if (milliseconds < 1000) return `${Math.max(0, Math.round(milliseconds))}ms`;
    return `${(milliseconds / 1000).toFixed(1)}s`;
  }

  const documentFileById = new Map<string, string>();
  for (const event of events) {
    if (event.documentId && event.file) documentFileById.set(event.documentId, event.file);
  }
  const documentGroups = new Map<
    string,
    { label: string; documentId?: string; events: typeof events }
  >();
  const runEvents: typeof events = [];
  for (const event of events) {
    const detailsDocumentId =
      typeof event.details?.documentId === 'string' ? event.details.documentId : undefined;
    const documentId = event.documentId || detailsDocumentId;
    const detailsFile = typeof event.details?.file === 'string' ? event.details.file : undefined;
    const file = event.file || detailsFile || (documentId && documentFileById.get(documentId));
    if (!file && !documentId) {
      runEvents.push(event);
      continue;
    }
    const key = file ? `file:${file}` : `document:${documentId}`;
    const group = documentGroups.get(key) || {
      label: file || documentId || 'Document',
      documentId,
      events: [],
    };
    if (documentId) group.documentId = documentId;
    group.events.push(event);
    documentGroups.set(key, group);
  }
  const nowMs = startedAt !== null ? startedAt + elapsedSeconds * 1000 : Date.now();
  const fileNames =
    selectedFileNames.length > 0 ? selectedFileNames : selectedFiles.map((file) => file.name);
  const fileRows: FileProcessRow[] = fileNames.map((file) => {
    const fileEvents = events.filter(
      (event) =>
        event.file === file ||
        (typeof event.details?.file === 'string' && event.details.file === file),
    );
    const latest = fileEvents.at(-1);
    const warningCount = fileEvents.reduce(
      (count, event) =>
        count + (Array.isArray(event.details?.warnings) ? event.details.warnings.length : 0),
      0,
    );
    const errorCount = fileEvents.reduce(
      (count, event) =>
        count + (typeof event.details?.error === 'string' && event.details.error ? 1 : 0),
      0,
    );
    const firstEventTime = Date.parse(fileEvents[0]?.createdAt || '');
    const lastEventTime = Date.parse(latest?.createdAt || '');
    const duration =
      Number.isFinite(firstEventTime) && Number.isFinite(lastEventTime)
        ? formatDuration(Math.max(0, lastEventTime - firstEventTime))
        : '-';
    const completed =
      latest?.phase === 'completed' ||
      latest?.status === 'completed' ||
      result?.files.find((item) => item.file === file)?.status === 'ingested';
    const failed =
      latest?.phase === 'failed' ||
      latest?.status === 'failed' ||
      result?.files.find((item) => item.file === file)?.status === 'failed';
    return {
      file,
      status: failed ? 'Failed' : completed ? 'Completed' : latest ? 'Processing' : 'Queued',
      currentTask: latest?.message || 'Waiting for processing',
      warnings: warningCount,
      errors: errorCount,
      startedAt: fileEvents[0]?.createdAt,
      completedAt: completed || failed ? latest?.createdAt : undefined,
      duration,
    };
  });
  const fileColumnDefs: ColDef<FileProcessRow>[] = [
    { field: 'file', headerName: 'File', minWidth: 240, flex: 2 },
    {
      field: 'status',
      headerName: 'Final state',
      minWidth: 130,
      cellClassRules: {
        'ag-grid-status-completed': (params) => params.value === 'Completed',
        'ag-grid-status-failed': (params) => params.value === 'Failed',
        'ag-grid-status-processing': (params) => params.value === 'Processing',
      },
    },
    { field: 'currentTask', headerName: 'Current task', minWidth: 240, flex: 2 },
    { field: 'warnings', headerName: 'Warnings', width: 110 },
    { field: 'errors', headerName: 'Errors', width: 90 },
    {
      field: 'startedAt',
      headerName: 'Started',
      width: 120,
      valueFormatter: (params) => formatTimestamp(params.value),
    },
    {
      field: 'completedAt',
      headerName: 'Completed',
      width: 120,
      valueFormatter: (params) => formatTimestamp(params.value),
    },
    { field: 'duration', headerName: 'Duration', width: 110 },
  ];

  return (
    <>
      <Paper withBorder p="xl" mb="lg">
        <Title order={2}>Initialize FactStore</Title>
        <Text c="dimmed" mt="xs">
          Reset the configured FactStore databases and ingest a document directory or explicit file
          list. This page is available only to the Administrator persona.
        </Text>
      </Paper>
      <Alert color="red" icon={<IconAlertTriangle />} mb="lg">
        Reset deletes FactStore business data from ArcadeDB and LangGraph checkpoint tables from
        PostgreSQL. It is irreversible. Use only against disposable local databases.
      </Alert>
      <Paper withBorder p="lg">
        <Stack>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx"
            style={{ display: 'none' }}
            onChange={(event) => selectFiles(Array.from(event.currentTarget.files || []))}
          />
          <input
            ref={directoryInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(event) => selectFiles(Array.from(event.currentTarget.files || []))}
          />
          <Group>
            <Button variant="light" onClick={browseDocuments}>
              Browse documents
            </Button>
            <Button variant="light" onClick={browseDirectory}>
              Browse document directory
            </Button>
            {(selectedFiles.length > 0 || selectedFileNames.length > 0) && (
              <Stack gap={2}>
                <Text size="sm" c="dimmed">
                  {selectedFiles.length || selectedFileNames.length} supported file(s) selected
                </Text>
                <Text size="xs" c="dimmed">
                  {(selectedFiles.length
                    ? selectedFiles.map((file) => file.name)
                    : selectedFileNames
                  )
                    .slice(0, 5)
                    .join(', ')}
                  {(selectedFiles.length || selectedFileNames.length) > 5
                    ? ` +${(selectedFiles.length || selectedFileNames.length) - 5} more`
                    : ''}
                </Text>
              </Stack>
            )}
          </Group>
          <Text size="xs" c="dimmed">
            Browse documents opens the Windows file chooser and shows PDF, DOCX and XLSX files.
            Browse document directory opens the folder chooser.
          </Text>
          <Group>
            <Select
              label="Department"
              value={department}
              onChange={(value) => dispatch(setDepartment(value || 'operations'))}
              data={['operations', 'security', 'finance', 'legal', 'hr']}
              w={180}
            />
            <Select
              label="Classification"
              value={classification}
              onChange={(value) => dispatch(setClassification(value || 'internal'))}
              data={['internal', 'restricted']}
              w={180}
            />
            <Select
              label="Parallel documents"
              value={String(concurrency)}
              onChange={(value) => dispatch(setConcurrency(Number(value || 4)))}
              data={[
                { value: '1', label: '1 · sequential' },
                { value: '2', label: '2' },
                { value: '4', label: '4 · default' },
                { value: '8', label: '8' },
              ]}
              w={180}
            />
          </Group>
          <Checkbox
            label="Reset configured databases before ingestion"
            checked={reset}
            onChange={(event) => dispatch(setReset(event.currentTarget.checked))}
          />
          {reset && (
            <TextInput
              label="Confirmation phrase"
              description="Enter DELETE ALL FACTSTORE DATA"
              value={confirm}
              onChange={(event) => dispatch(setConfirm(event.currentTarget.value))}
            />
          )}
          <Group justify="flex-end">
            <Button
              color={reset ? 'red' : 'indigo'}
              loading={busy}
              disabled={
                selectedFiles.length === 0 || (reset && confirm !== 'DELETE ALL FACTSTORE DATA')
              }
              onClick={run}
            >
              {reset ? 'Reset and bootstrap' : 'Bootstrap documents'}
            </Button>
          </Group>
        </Stack>
      </Paper>
      {fileRows.length > 0 && (
        <Paper withBorder p="lg" mt="lg">
          <Group justify="space-between" mb="md">
            <Stack gap={2}>
              <Title order={4}>Selected files</Title>
              <Text size="xs" c="dimmed">
                One row per selected document with its live processing state.
              </Text>
            </Stack>
            <Badge color={running ? 'indigo' : 'teal'} variant="light">
              {fileRows.filter((row) => row.status === 'Completed').length}/{fileRows.length}{' '}
              completed
            </Badge>
          </Group>
          <div className="ag-theme-quartz" style={{ height: 320, width: '100%' }}>
            <AgGridReact<FileProcessRow>
              rowData={fileRows}
              columnDefs={fileColumnDefs}
              getRowId={(params) => params.data.file}
              defaultColDef={{
                sortable: true,
                filter: true,
                resizable: true,
                wrapText: true,
                autoHeight: true,
              }}
              pagination
              paginationPageSize={10}
              animateRows
            />
          </div>
        </Paper>
      )}
      {result && (
        <Paper withBorder p="lg" mt="lg">
          <Title order={4}>Bootstrap result</Title>
          <Group mt="sm">
            <Badge>Requested: {result.requested}</Badge>
            <Badge color="teal">Ingested: {result.ingested}</Badge>
            <Badge color="red">Failed: {result.failed}</Badge>
          </Group>
          {result.files.length > 0 && (
            <Stack mt="md">
              {result.files.map((file) => (
                <Paper key={file.file} withBorder p="sm">
                  <Group justify="space-between">
                    <Text size="sm">{file.file}</Text>
                    <Badge color={file.status === 'ingested' ? 'teal' : 'red'}>{file.status}</Badge>
                  </Group>
                  {file.error && (
                    <Text size="xs" c="red" mt="xs">
                      {file.error}
                    </Text>
                  )}
                </Paper>
              ))}
            </Stack>
          )}
        </Paper>
      )}
      {(status !== 'idle' || events.length > 0) && (
        <Paper withBorder p="lg" mt="lg">
          <Group justify="space-between">
            <Group>
              {running && <Loader size="sm" />}
              <Stack gap={2}>
                <Title order={4}>Initialization workflow</Title>
                <Text size="xs" c="dimmed">
                  {status === 'stopped'
                    ? 'API run not available — processing stopped'
                    : status === 'failed'
                      ? 'Workflow failed'
                      : status === 'completed'
                        ? 'Workflow completed'
                        : running
                          ? `API is processing... ${events.at(-1)?.message || 'Starting workflow'}`
                          : 'Workflow pending'}
                </Text>
              </Stack>
            </Group>
            <Badge
              color={
                status === 'stopped' || status === 'failed'
                  ? 'red'
                  : running
                    ? 'indigo'
                    : events.at(-1)?.phase === 'failed'
                      ? 'red'
                      : 'teal'
              }
              variant="light"
            >
              {running
                ? `Running · ${formatElapsed(elapsedSeconds)}`
                : status === 'stopped'
                  ? 'Stopped'
                  : status === 'failed'
                    ? 'Failed'
                    : status === 'completed'
                      ? 'Completed'
                      : formatElapsed(elapsedSeconds)}
            </Badge>
          </Group>
          {runEvents.length > 0 && (
            <Stack mt="md">
              {runEvents.map((event) => (
                <Group key={event.id || `${event.phase}-${event.message}`} justify="space-between">
                  <Stack gap={2}>
                    <Text size="sm">{event.message}</Text>
                    <Text size="xs" c="dimmed">
                      {formatTimestamp(event.createdAt)}
                    </Text>
                  </Stack>
                  <Badge
                    color={
                      event.status === 'failed'
                        ? 'red'
                        : event.status === 'completed'
                          ? 'teal'
                          : 'indigo'
                    }
                  >
                    {event.phase}
                  </Badge>
                </Group>
              ))}
            </Stack>
          )}
          {[...documentGroups.values()].map((group) => {
            const latest = group.events.at(-1);
            const active = running && latest?.status === 'started';
            const documentId = group.documentId;
            return (
              <Paper key={group.label} withBorder p="sm" mt="md">
                <Group justify="space-between">
                  <Group>
                    {active && <Loader size="xs" />}
                    <Stack gap={2}>
                      <Text fw={600}>{group.label}</Text>
                      <Text size="xs" c="dimmed">
                        {active ? 'Processing' : 'Document tasks'}
                      </Text>
                    </Stack>
                  </Group>
                  <Group>
                    {documentId && (
                      <Button size="xs" variant="light" onClick={() => onActivity(documentId)}>
                        Document activity
                      </Button>
                    )}
                    <Badge color={active ? 'indigo' : 'gray'} variant="light">
                      {group.events.length} task{group.events.length === 1 ? '' : 's'}
                    </Badge>
                  </Group>
                </Group>
                <Stack mt="sm" gap="xs">
                  {group.events.map((event, index) => {
                    const next = group.events[index + 1];
                    const eventTime = Date.parse(event.createdAt || '');
                    const nextTime = next ? Date.parse(next.createdAt || '') : nowMs;
                    const duration =
                      Number.isFinite(eventTime) && Number.isFinite(nextTime)
                        ? Math.max(0, nextTime - eventTime)
                        : 0;
                    const error =
                      typeof event.details?.error === 'string' ? event.details.error : undefined;
                    const warnings = Array.isArray(event.details?.warnings)
                      ? event.details.warnings
                      : [];
                    return (
                      <Group
                        key={event.id || `${event.phase}-${event.message}-${index}`}
                        justify="space-between"
                        align="flex-start"
                      >
                        <Group align="flex-start" gap="xs">
                          {running && index === group.events.length - 1 && active && (
                            <Loader size="xs" mt={4} />
                          )}
                          <Stack gap={2}>
                            <Text size="sm">{event.message}</Text>
                            <Text size="xs" c="dimmed">
                              {formatTimestamp(event.createdAt)} · {formatDuration(duration)}
                            </Text>
                            {warnings.map((warning, warningIndex) => (
                              <Text key={warningIndex} size="xs" c="orange">
                                Warning: {String(warning)}
                              </Text>
                            ))}
                            {error && (
                              <Text size="xs" c="red">
                                Error: {error}
                              </Text>
                            )}
                          </Stack>
                        </Group>
                        <Badge
                          color={
                            event.status === 'failed'
                              ? 'red'
                              : event.status === 'completed'
                                ? 'teal'
                                : 'indigo'
                          }
                        >
                          {event.phase}
                        </Badge>
                      </Group>
                    );
                  })}
                </Stack>
              </Paper>
            );
          })}
        </Paper>
      )}
      {summary && (
        <Paper withBorder p="lg" mt="lg">
          <Title order={4}>Initialization summary</Title>
          <SimpleGrid cols={{ base: 2, md: 5 }} mt="md">
            <Box>
              <Text c="dimmed">Documents</Text>
              <Title order={3}>{summary.documents}</Title>
            </Box>
            <Box>
              <Text c="dimmed">Entities</Text>
              <Title order={3}>{summary.entities}</Title>
            </Box>
            <Box>
              <Text c="dimmed">Facts / claims</Text>
              <Title order={3}>
                {summary.facts} / {summary.claims}
              </Title>
            </Box>
            <Box>
              <Text c="dimmed">Conflicts</Text>
              <Title order={3}>{summary.conflicts}</Title>
            </Box>
            <Box>
              <Text c="dimmed">Pending</Text>
              <Title order={3}>{summary.pendingConflicts}</Title>
            </Box>
            <Box>
              <Text c="dimmed">Prompt tokens</Text>
              <Title order={3}>{summary.promptTokens}</Title>
            </Box>
            <Box>
              <Text c="dimmed">Completion tokens</Text>
              <Title order={3}>{summary.completionTokens}</Title>
            </Box>
            <Box>
              <Text c="dimmed">Total tokens</Text>
              <Title order={3}>{summary.totalTokens}</Title>
            </Box>
            <Box>
              <Text c="dimmed">Estimated cost</Text>
              <Title order={3}>${summary.costUsd.toFixed(4)}</Title>
            </Box>
          </SimpleGrid>
        </Paper>
      )}
    </>
  );
}
