import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type BootstrapSummary = {
  documents: number;
  entities: number;
  facts: number;
  claims: number;
  conflicts: number;
  pendingConflicts: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
};

export type BootstrapResult = {
  runId?: string;
  requested: number;
  supported: number;
  ingested: number;
  failed: number;
  files: Array<{
    file: string;
    status: 'ingested' | 'failed';
    documentId?: string;
    error?: string;
  }>;
};

export type BootstrapEvent = {
  id?: string;
  documentId?: string;
  phase: string;
  status: string;
  message: string;
  file?: string;
  details?: Record<string, unknown>;
  createdAt?: string;
};

export type BootstrapRun = {
  id: string;
  phase: string;
  requested: number;
  supported: number;
  ingested: number;
  failed: number;
  startedAt: string;
  documents?: number;
  entities?: number;
  facts?: number;
  claims?: number;
  conflicts?: number;
  pendingConflicts?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  costUsd?: number;
};

type BootstrapState = {
  busy: boolean;
  running: boolean;
  status: 'idle' | 'running' | 'completed' | 'failed' | 'stopped';
  result: BootstrapResult | null;
  events: BootstrapEvent[];
  summary: BootstrapSummary | null;
  startedAt: number | null;
  elapsedSeconds: number;
  selectedFileNames: string[];
  department: string;
  classification: string;
  concurrency: number;
  reset: boolean;
  confirm: string;
};

const initialState: BootstrapState = {
  busy: false,
  running: false,
  status: 'idle',
  result: null,
  events: [],
  summary: null,
  startedAt: null,
  elapsedSeconds: 0,
  selectedFileNames: [],
  department: 'operations',
  classification: 'internal',
  concurrency: 4,
  reset: false,
  confirm: '',
};

const bootstrapSlice = createSlice({
  name: 'bootstrap',
  initialState,
  reducers: {
    requestStarted(state) {
      state.busy = true;
    },
    requestFinished(state) {
      state.busy = false;
    },
    runStarted(
      state,
      action: PayloadAction<{ result: BootstrapResult; selectedFileNames: string[]; now: number }>,
    ) {
      state.busy = false;
      state.running = true;
      state.status = 'running';
      state.result = action.payload.result;
      state.events = [];
      state.summary = null;
      state.startedAt = action.payload.now;
      state.elapsedSeconds = 0;
      state.selectedFileNames = action.payload.selectedFileNames;
    },
    runFailed(state) {
      state.busy = false;
      state.running = false;
      state.status = 'failed';
    },
    runStopped(state) {
      state.busy = false;
      state.running = false;
      state.status = 'stopped';
      state.result = null;
      state.events = [];
      state.summary = null;
      state.startedAt = null;
      state.elapsedSeconds = 0;
      state.selectedFileNames = [];
    },
    runHydrated(
      state,
      action: PayloadAction<{
        run: BootstrapRun;
        events: BootstrapEvent[];
        now: number;
        selectedFileNames?: string[];
      }>,
    ) {
      const { run, events, now } = action.payload;
      const eventFileNames = [
        ...new Set(
          events
            .map(
              (event) =>
                event.file ||
                (typeof event.details?.file === 'string' ? event.details.file : undefined),
            )
            .filter((file): file is string => Boolean(file)),
        ),
      ];
      const persistedFileNames = action.payload.selectedFileNames;
      const selectedFileNames =
        persistedFileNames && persistedFileNames.length > 0 ? persistedFileNames : eventFileNames;
      state.running = run.phase !== 'completed' && run.phase !== 'failed';
      state.status =
        run.phase === 'completed' ? 'completed' : run.phase === 'failed' ? 'failed' : 'running';
      state.result = {
        runId: run.id,
        requested: run.requested,
        supported: run.supported,
        ingested: run.ingested,
        failed: run.failed,
        files: [],
      };
      state.events = events;
      state.selectedFileNames = selectedFileNames;
      const startedAt = Date.parse(run.startedAt);
      state.startedAt = Number.isFinite(startedAt) ? startedAt : null;
      state.elapsedSeconds =
        state.startedAt !== null ? Math.max(0, Math.floor((now - state.startedAt) / 1000)) : 0;
      state.summary =
        run.documents === undefined
          ? null
          : {
              documents: run.documents,
              entities: run.entities ?? 0,
              facts: run.facts ?? 0,
              claims: run.claims ?? 0,
              conflicts: run.conflicts ?? 0,
              pendingConflicts: run.pendingConflicts ?? 0,
              promptTokens: run.promptTokens ?? 0,
              completionTokens: run.completionTokens ?? 0,
              totalTokens: run.totalTokens ?? 0,
              costUsd: run.costUsd ?? 0,
            };
    },
    eventReceived(state, action: PayloadAction<{ event: BootstrapEvent; now: number }>) {
      const { event, now } = action.payload;
      if (!event.id || !state.events.some((existing) => existing.id === event.id)) {
        state.events.push(event);
      }
      if (event.details?.summary) {
        state.summary = event.details.summary as BootstrapSummary;
      }
      if (
        (event.phase === 'completed' || event.phase === 'failed') &&
        event.details &&
        typeof event.details.requested === 'number'
      ) {
        state.running = false;
        state.status = event.phase === 'failed' ? 'failed' : 'completed';
        if (state.result) {
          state.result.requested = event.details.requested as number;
          state.result.supported = event.details.supported as number;
          state.result.ingested = event.details.ingested as number;
          state.result.failed = event.details.failed as number;
        }
      }
      if (state.startedAt !== null) {
        state.elapsedSeconds = Math.max(0, Math.floor((now - state.startedAt) / 1000));
      }
    },
    tick(state, action: PayloadAction<number>) {
      if (state.startedAt !== null) {
        state.elapsedSeconds = Math.max(0, Math.floor((action.payload - state.startedAt) / 1000));
      }
    },
    setDepartment(state, action: PayloadAction<string>) {
      state.department = action.payload;
    },
    setClassification(state, action: PayloadAction<string>) {
      state.classification = action.payload;
    },
    setConcurrency(state, action: PayloadAction<number>) {
      state.concurrency = action.payload;
    },
    setReset(state, action: PayloadAction<boolean>) {
      state.reset = action.payload;
    },
    setConfirm(state, action: PayloadAction<string>) {
      state.confirm = action.payload;
    },
  },
});

export const {
  requestStarted,
  requestFinished,
  runStarted,
  runFailed,
  runStopped,
  runHydrated,
  eventReceived,
  tick,
  setDepartment,
  setClassification,
  setConcurrency,
  setReset,
  setConfirm,
} = bootstrapSlice.actions;
export default bootstrapSlice.reducer;
