import { api } from './client';
import {
  eventReceived,
  runHydrated,
  runStopped,
  type BootstrapEvent,
  type BootstrapRun,
} from './bootstrapSlice';
import { store } from './bootstrapStore';

let source: EventSource | null = null;
let sourceRunId: string | null = null;
const activeRunKey = 'factstore.activeBootstrapRunId';
const activeSelectionKey = 'factstore.activeBootstrapSelection';
const activeApiInstanceKey = 'factstore.activeApiInstanceId';
const activeApiStartedAtKey = 'factstore.activeApiStartedAt';

export function persistBootstrapRun(runId: string) {
  localStorage.setItem(activeRunKey, runId);
}

export function persistBootstrapSelection(fileNames: string[]) {
  localStorage.setItem(activeSelectionKey, JSON.stringify(fileNames));
}

export function clearPersistedBootstrapRun() {
  localStorage.removeItem(activeRunKey);
  localStorage.removeItem(activeSelectionKey);
  localStorage.removeItem(activeApiInstanceKey);
  localStorage.removeItem(activeApiStartedAtKey);
}

export function stopBootstrapStream() {
  source?.close();
  source = null;
  sourceRunId = null;
}

export function subscribeToBootstrap(runId: string) {
  if (source && sourceRunId === runId) return;
  source?.close();
  sourceRunId = runId;
  source = new EventSource(`/api/bootstrap/${runId}/events`);
  const currentSource = source;
  currentSource.onmessage = (message) => {
    let event: BootstrapEvent;
    try {
      event = JSON.parse(message.data) as BootstrapEvent;
    } catch (error) {
      console.error('Unable to parse bootstrap event', error);
      return;
    }

    store.dispatch(eventReceived({ event, now: Date.now() }));
    if (event.phase === 'completed' || event.phase === 'failed') {
      currentSource.close();
      if (source === currentSource) {
        source = null;
        sourceRunId = null;
      }
    }
  };
}

export async function restoreBootstrapRun() {
  const runId = localStorage.getItem(activeRunKey);
  if (!runId) return;
  let health: { status: string; instanceId?: string; startedAt?: string };
  let response: { run: BootstrapRun; events: BootstrapEvent[] };
  try {
    health = await api<{ status: string; instanceId?: string; startedAt?: string }>('/health');
    response = await api<{ run: BootstrapRun; events: BootstrapEvent[] }>(`/bootstrap/${runId}`);
  } catch (error) {
    stopBootstrapStream();
    clearPersistedBootstrapRun();
    store.dispatch(runStopped());
    throw error;
  }
  const storedInstanceId = localStorage.getItem(activeApiInstanceKey);
  const storedStartedAt = localStorage.getItem(activeApiStartedAtKey);
  const runStartedAt = Date.parse(response.run.startedAt);
  const apiStartedAt = health.startedAt ? Date.parse(health.startedAt) : NaN;
  const apiChanged =
    (storedInstanceId !== null &&
      health.instanceId !== undefined &&
      storedInstanceId !== health.instanceId) ||
    (storedStartedAt !== null &&
      health.startedAt !== undefined &&
      storedStartedAt !== health.startedAt) ||
    (storedInstanceId === null &&
      health.startedAt !== undefined &&
      Number.isFinite(runStartedAt) &&
      Number.isFinite(apiStartedAt) &&
      runStartedAt < apiStartedAt);
  if (apiChanged) {
    stopBootstrapStream();
    clearPersistedBootstrapRun();
    store.dispatch(runStopped());
    return;
  }
  if (health.instanceId) localStorage.setItem(activeApiInstanceKey, health.instanceId);
  if (health.startedAt) localStorage.setItem(activeApiStartedAtKey, health.startedAt);
  let selectedFileNames: string[] | undefined;
  try {
    const stored = localStorage.getItem(activeSelectionKey);
    const parsed: unknown = stored ? JSON.parse(stored) : undefined;
    selectedFileNames =
      Array.isArray(parsed) && parsed.every((file) => typeof file === 'string')
        ? parsed
        : undefined;
  } catch (error) {
    console.error('Unable to restore selected bootstrap files', error);
  }
  store.dispatch(
    runHydrated({
      run: response.run,
      events: response.events,
      now: Date.now(),
      selectedFileNames,
    }),
  );
  if (response.run.phase !== 'completed' && response.run.phase !== 'failed') {
    subscribeToBootstrap(runId);
  }
}
