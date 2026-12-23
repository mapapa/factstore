import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { api, type Doc } from './client';
import DocumentEvaluation, { type Evaluation } from './DocumentEvaluation';
import { storyTiming } from './story-timing';
import DocumentReport from './DocumentReport';

const StoryReplay = lazy(() => import('./StoryReplay'));

export type Activity = {
  document: { id: string; name: string; domain: string; status: string };
  objective: { skill: string; attributes: string[]; recorded: boolean };
  workflowStage: string | null;
  warningCount: number;
  events: Array<{
    id: string;
    action: string;
    actor: string;
    created: string;
    step?: keyof typeof stepLabels;
    status?: 'started' | 'completed' | 'failed';
    durationMs?: number;
    parsingStartedAt?: string;
    parsingDurationMs?: number;
    count?: number;
    attemptId?: string;
    provider?: string;
    model?: string;
    promptVersion?: string;
    mode?: string;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
    decision?: 'accept' | 'reject';
    approve?: boolean;
    outcome?: 'accepted' | 'rejected';
    reason?: string;
    coverageSummary?: {
      full: number;
      partial: number;
      none: number;
      unknown: number;
      totalWindows: number | null;
      attemptedWindows: number | null;
      successfulWindows: number | null;
      ruleBased: boolean | null;
    };
    pageSummary?: { llm: number; deterministic: number; failed: number; fallback: number };
  }>;
  coverage: {
    sections: Array<{
      sectionId: string;
      location: string | null;
      totalCharacters: number;
      coveredCharacters: number;
      status: 'full' | 'partial' | 'none' | 'unknown';
    }>;
    totalWindows: number | null;
    attemptedWindows: number | null;
    successfulWindows: number | null;
    ruleBased: boolean | null;
  } | null;
  findings: Array<{
    id: string;
    kind: string;
    status: string;
    rationale: string;
    resolution: {
      claimA: FindingClaim;
      claimB: FindingClaim;
      review: { actor: string | null; note: string; status: string; recommendation: string | null };
      approval: {
        actor: string | null;
        reason: string;
        status: string;
        claimDecision: string | null;
      };
    } | null;
  }>;
  decisionHistory: {
    findings: Array<{
      findingId: string;
      actor: string;
      approved: boolean;
      reason: string;
      claimId?: string | null;
      claimDecision?: string | null;
      created: string;
    }>;
    reconsiderations: Array<{
      id: string;
      claimId: string;
      findingId: string;
      requestedBy: string;
      requestReason: string;
      requestedAt: string;
      status: string;
      decidedBy?: string;
      decisionReason?: string;
      decidedAt?: string;
    }>;
  };
  claims: Array<{
    id: string;
    entity: string;
    attribute: string;
    value: string;
    evidence: string;
    modality: string;
    location: string | null;
    effectiveDate?: string | null;
    unit?: string;
    scope?: string;
    jurisdiction?: string;
    extractionMethod?: string;
    confidence?: number;
    reviewStatus?: string;
  }>;
};

type FindingClaim = {
  documentName: string;
  sectionLocation: string;
  entity: string;
  attribute: string;
  value: string;
  evidence: string;
  reviewStatus?: string;
};

const stepLabels = {
  extract: 'Extract and enrich document',
  factExtraction: 'Extract claims from source sections',
  reuseFacts: 'Reuse existing claims',
  pageIndex: 'Prepare section index',
  entityResolution: 'Resolve entity mentions',
  persist: 'Save claims and graph links',
  retrieveCandidates: 'Find comparable claims',
  verify: 'Classify potential differences',
  project: 'Build the graph view',
};
const actionLabels: Record<string, string> = {
  'document.uploaded': 'Document uploaded and parsed',
  'workflow.started': 'Processing paused for human review',
  'workflow.review_submitted': 'Review submitted',
  'workflow.review': 'Human review recorded',
  'workflow.approval': 'Independent approval recorded',
  'workflow.approval_submitted': 'Approval submitted',
  'workflow.coverage': 'Extraction coverage recorded',
  'workflow.page_index_summary': 'Section index methods recorded',
  'document.finalized': 'Document finalized',
};

function eventDetails(event: Activity['events'][number]) {
  const coverage = event.coverageSummary;
  const page = event.pageSummary;
  return [
    event.provider && `Provider: ${event.provider}`,
    event.model && `Configured model: ${event.model}`,
    event.promptVersion && `Guidance registry ID: ${event.promptVersion}`,
    event.mode && `Mode: ${event.mode}`,
    event.usage &&
      `Reported tokens: ${event.usage.promptTokens} input, ${event.usage.completionTokens} output, ${event.usage.totalTokens} total.`,
    event.usage === null && 'Provider token usage was not reported.',
    event.decision && `Recommendation: ${event.decision}`,
    event.approve !== undefined && `Recommendation ${event.approve ? 'approved' : 'not approved'}`,
    event.outcome && `Document outcome: ${event.outcome}`,
    event.reason && `Rationale: ${event.reason}`,
    coverage &&
      `LLM coverage: ${coverage.full} full, ${coverage.partial} partial, ${coverage.none} without successful coverage, ${coverage.unknown} unknown.`,
    coverage?.totalWindows !== null &&
      coverage?.totalWindows !== undefined &&
      `Windows: ${coverage.successfulWindows} successful, ${coverage.attemptedWindows} attempted, ${coverage.totalWindows} total.`,
    page &&
      `Index results: ${page.llm} LLM, ${page.deterministic} rule-based, ${page.fallback} fallbacks, ${page.failed} failed.`,
    event.status === 'failed' &&
      'Step failed; no raw error or source text is recorded here. Check authorized server logs.',
  ]
    .filter(Boolean)
    .join(' ');
}

export default function DocumentActivity({
  initialDocumentId,
  report,
  onReview,
  userId,
  canPropose,
  canApprove,
}: {
  initialDocumentId: string | null;
  report: (error: unknown) => void;
  onReview: (documentId: string) => void;
  userId: string;
  canPropose: boolean;
  canApprove: boolean;
}) {
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [documentId, setDocumentId] = useState<string | null>(initialDocumentId);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(50);
  const [coverageLimit, setCoverageLimit] = useState(50);
  const [evaluations, setEvaluations] = useState<{
    documentId: string;
    items: Evaluation[];
  } | null>(null);
  const [replay, setReplay] = useState<{ events: Activity['events']; generation: number } | null>(
    null,
  );

  useEffect(() => {
    api<Doc[]>('/documents').then(setDocuments).catch(report);
  }, []);
  useEffect(() => {
    setActivity(null);
    setFailed(false);
    setSearch('');
    setLimit(50);
    setCoverageLimit(50);
    setReplay(null);
    setEvaluations(null);
    if (!documentId) return;
    let active = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const result = await api<Activity>(`/documents/${encodeURIComponent(documentId)}/activity`);
        if (!active) return;
        setActivity(result);
        timer = window.setTimeout(load, 5000);
      } catch (error) {
        if (active) {
          setFailed(true);
          report(error);
        }
      }
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [documentId, attempt]);

  const query = search.trim().toLowerCase();
  const replayItems = useMemo(() => {
    const attempts = new Map<string, number>();
    const perStep = new Map<string, number>();
    return (replay?.events ?? []).map((event) => {
      if (event.step && event.status === 'started' && event.attemptId) {
        const number = (perStep.get(event.step) ?? 0) + 1;
        perStep.set(event.step, number);
        attempts.set(event.attemptId, number);
      }
      return {
        id: event.id,
        title: event.created ? new Date(event.created).toLocaleString() : 'Time unavailable',
        cardTitle: event.step ? stepLabels[event.step] : actionLabels[event.action] || event.action,
        cardSubtitle: [
          event.status,
          event.count !== undefined ? `Count: ${event.count}` : undefined,
          event.durationMs !== undefined
            ? `Duration: ${(event.durationMs / 1000).toFixed(1)}s`
            : undefined,
          event.actor !== 'system' ? `Actor: ${event.actor}` : undefined,
          event.attemptId && attempts.has(event.attemptId)
            ? `Recorded attempt ${attempts.get(event.attemptId)}`
            : undefined,
        ]
          .filter(Boolean)
          .join(' · '),
        cardDetailedText: eventDetails(event) || undefined,
      };
    });
  }, [replay]);
  const claims =
    activity?.claims.filter((claim) =>
      [claim.entity, claim.attribute, claim.value, claim.evidence, claim.location || '']
        .join(' ')
        .toLowerCase()
        .includes(query),
    ) ?? [];
  const attemptNumbers = new Map<string, number>();
  const stepAttempts = new Map<string, number>();
  const durations = new Map<keyof typeof stepLabels, { durationMs: number; status?: string }>();
  const findingKinds = new Map<string, number>();
  const tokenTotals = { promptTokens: 0, completionTokens: 0, totalTokens: 0, reports: 0 };
  const verificationAttempts = { completed: 0, failed: 0 };
  for (const event of activity?.events ?? []) {
    if (event.step && event.status === 'started' && event.attemptId) {
      const number = (stepAttempts.get(event.step) ?? 0) + 1;
      stepAttempts.set(event.step, number);
      attemptNumbers.set(event.attemptId, number);
    }
    if (event.step && event.durationMs !== undefined)
      durations.set(event.step, { durationMs: event.durationMs, status: event.status });
    if (event.usage) {
      tokenTotals.promptTokens += event.usage.promptTokens;
      tokenTotals.completionTokens += event.usage.completionTokens;
      tokenTotals.totalTokens += event.usage.totalTokens;
      tokenTotals.reports++;
    }
    if (event.step === 'verify' && (event.status === 'completed' || event.status === 'failed'))
      verificationAttempts[event.status]++;
  }
  for (const finding of activity?.findings ?? [])
    findingKinds.set(finding.kind, (findingKinds.get(finding.kind) ?? 0) + 1);
  const timing = storyTiming(activity?.events ?? []);
  const durationText = (value: number | null) =>
    value === null ? 'not recorded' : `${(value / 1000).toFixed(2)}s`;

  return (
    <Stack>
      <div>
        <Text className="eyebrow">FACTSTORE KNOWLEDGE PLATFORM</Text>
        <Title order={2}>Document activity</Title>
        <Text size="sm" c="dimmed">
          Follow the recorded processing steps and inspect extracted claims against their sources.
        </Text>
      </div>
      <Select
        label="Document"
        placeholder="Choose a document"
        searchable
        value={documentId}
        onChange={setDocumentId}
        data={documents.map((doc) => ({ value: doc.id, label: doc.name }))}
      />
      {documentId && !activity && !failed && <Text c="dimmed">Loading document activity...</Text>}
      {documentId && failed && (
        <Alert color="red">
          Activity could not be refreshed.
          <Button
            size="xs"
            variant="light"
            ml="sm"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry
          </Button>
        </Alert>
      )}
      {activity && (
        <>
          <Alert color="blue" title="How to interpret this story">
            Extracted claims are not automatically verified or approved. Check the original evidence
            and context. This timeline records available events, not every internal operation.
          </Alert>
          <Group>
            <Button
              variant="light"
              disabled={failed || evaluations?.documentId !== activity.document.id}
              onClick={() => window.print()}
            >
              Print / save report as PDF
            </Button>
            {evaluations?.documentId !== activity.document.id && (
              <Text size="xs" c="dimmed">
                Evaluation records are loading or unavailable; the report requires them.
              </Text>
            )}
          </Group>
          <Paper withBorder p="lg">
            <Title order={4}>Extraction guidance</Title>
            <Text size="sm" mt="xs">
              Skill: <b>{activity.objective.skill}</b>. Example topics:{' '}
              {activity.objective.attributes
                .map((attribute) => attribute.replaceAll('_', ' '))
                .join(', ')}
              .
            </Text>
            <Text size="xs" c="dimmed" mt="xs">
              These are guidance, not a complete checklist or a guarantee that every topic was
              found. Existing facts may have been reused rather than extracted again.
              {!activity.objective.recorded &&
                ' This is the current skill configuration; the original objective was not recorded.'}
            </Text>
          </Paper>
          <Paper withBorder p="lg">
            <Title order={4}>Document processing statistics</Title>
            <Text size="sm" fw={600} mt="md">
              Evaluation and review
            </Text>
            <Text size="sm" mt="xs">
              {activity.claims.length} visible extracted claim(s) · {activity.findings.length}{' '}
              accessible comparison(s) ·{' '}
              {activity.findings.filter((finding) => finding.status !== 'resolved').length} awaiting
              resolution
            </Text>
            <Text size="sm">
              Recorded verification attempts: {verificationAttempts.completed} completed ·{' '}
              {verificationAttempts.failed} failed
            </Text>
            {findingKinds.size > 0 && (
              <Text size="sm">
                {Array.from(
                  findingKinds,
                  ([kind, count]) => `${kind.replaceAll('_', ' ')}: ${count}`,
                ).join(' · ')}
              </Text>
            )}
            <Text size="xs" c="dimmed" mt="xs">
              Comparisons include only findings whose two documents are accessible. These are
              current findings, not counts of all evaluated candidates. Per-document accuracy,
              precision and recall are unavailable without recorded ground truth.
            </Text>
            <Text size="sm" fw={600} mt="md">
              Execution times
            </Text>
            <Text size="sm" mt="xs">
              Parsing: {durationText(timing.parsing)} ·{' '}
              {timing.basis === 'parsing' ? 'Ingestion' : 'Processing'} to review:{' '}
              {durationText(timing.processing)} · Review wait: {durationText(timing.reviewWait)} ·
              Approval wait: {durationText(timing.approvalWait)} · Workflow lifecycle:{' '}
              {durationText(timing.lifecycle)}
            </Text>
            <Text size="xs" c="dimmed" mt="xs">
              Latest completed or failed attempt per step; durations may overlap and must not be
              added. They exclude unrecorded work and human waiting time. Lifecycle starts at
              recorded parsing when available, otherwise extraction, and ends at approval; file
              transfer is excluded. Human waits use recorded submission boundaries and are
              unavailable for older histories.
            </Text>
            {durations.size === 0 ? (
              <Text size="sm" mt="xs">
                No timings recorded.
              </Text>
            ) : (
              Array.from(durations, ([step, event]) => (
                <Text key={step} size="sm" mt="xs">
                  {stepLabels[step]}: {(event.durationMs / 1000).toFixed(2)}s · {event.status}
                </Text>
              ))
            )}
            <Text size="sm" fw={600} mt="md">
              Reported token usage
            </Text>
            {tokenTotals.reports ? (
              <Text size="sm" mt="xs">
                Input: {tokenTotals.promptTokens.toLocaleString()} · Output:{' '}
                {tokenTotals.completionTokens.toLocaleString()} · Total:{' '}
                {tokenTotals.totalTokens.toLocaleString()}
              </Text>
            ) : (
              <Text size="sm" mt="xs">
                No provider token usage recorded.
              </Text>
            )}
            <Text size="xs" c="dimmed" mt="xs">
              Sum of reported extraction, section-index and entity-resolution usage across recorded
              attempts, including failed attempts when available. Calls without usage data are not
              included; figures may be incomplete and are not a bill. Older documents may lack data.
            </Text>
          </Paper>
          <DocumentEvaluation
            key={activity.document.id}
            documentId={activity.document.id}
            documents={documents}
            userId={userId}
            canPropose={canPropose}
            canApprove={canApprove}
            report={report}
            onChange={(items) => setEvaluations({ documentId: activity.document.id, items })}
          />
          <Paper withBorder p="lg">
            <Group justify="space-between">
              <Title order={4}>Processing story</Title>
              <Group>
                <Badge>
                  {activity.workflowStage?.replaceAll('_', ' ') || 'No workflow recorded'}
                </Badge>
                {activity.workflowStage && (
                  <Button size="xs" variant="light" onClick={() => onReview(activity.document.id)}>
                    Open source and review
                  </Button>
                )}
              </Group>
            </Group>
            <Text size="xs" c="dimmed" mt="xs">
              {failed ? 'Updates paused.' : 'Updates every 5 seconds.'} Older documents may have
              incomplete activity history.
              {activity.warningCount > 0 &&
                ` ${activity.warningCount} processing warning(s) were recorded; see Review and approval for details.`}
            </Text>
            {activity.events.length === 0 ? (
              <Text c="dimmed" mt="md">
                No activity events were recorded for this document.
              </Text>
            ) : (
              <>
                <Group mt="md">
                  <Button
                    variant="light"
                    onClick={() =>
                      setReplay((previous) => ({
                        events: [...activity.events],
                        generation: (previous?.generation ?? 0) + 1,
                      }))
                    }
                  >
                    {replay ? 'Reset replay' : 'Replay story'}
                  </Button>
                  {replay && (
                    <Button variant="subtle" onClick={() => setReplay(null)}>
                      Close replay
                    </Button>
                  )}
                </Group>
                {replay && (
                  <>
                    <Text size="xs" c="dimmed" mt="xs">
                      {replay.events.length > 1
                        ? 'Press Play Slideshow to start; use Stop Slideshow to pause.'
                        : 'This snapshot contains one event.'}{' '}
                      Playback uses a fixed pace, not the original processing speed. Reset to
                      include newer events.
                    </Text>
                    <Suspense fallback={<Text size="sm">Loading replay...</Text>}>
                      <StoryReplay
                        key={`${activity.document.id}-${replay.generation}`}
                        items={replayItems}
                      />
                    </Suspense>
                  </>
                )}
                <Stack mt="md" gap="sm">
                  {activity.events.map((event) => (
                    <Group key={event.id} justify="space-between" align="start">
                      <div>
                        <Text size="sm">
                          {event.step
                            ? stepLabels[event.step]
                            : actionLabels[event.action] || event.action}
                          {event.count !== undefined ? ` · ${event.count}` : ''}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {event.created
                            ? new Date(event.created).toLocaleString()
                            : 'Time unavailable'}
                          {event.durationMs !== undefined
                            ? ` · ${(event.durationMs / 1000).toFixed(1)}s`
                            : ''}
                          {event.actor !== 'system' ? ` · ${event.actor}` : ''}
                        </Text>
                        {event.attemptId && attemptNumbers.has(event.attemptId) && (
                          <Text size="xs" c="dimmed">
                            Recorded attempt {attemptNumbers.get(event.attemptId)}
                          </Text>
                        )}
                        {eventDetails(event) && (
                          <Text size="xs" c={event.status === 'failed' ? 'red' : 'dimmed'}>
                            {eventDetails(event)}
                          </Text>
                        )}
                      </div>
                      {event.status && (
                        <Badge
                          color={
                            event.status === 'failed'
                              ? 'red'
                              : event.status === 'completed'
                                ? 'teal'
                                : 'blue'
                          }
                        >
                          {event.status}
                        </Badge>
                      )}
                    </Group>
                  ))}
                </Stack>
              </>
            )}
          </Paper>
          <Paper withBorder p="lg">
            <Title order={4}>Source coverage</Title>
            <Text size="xs" c="dimmed" mt="xs">
              Coverage records text sent in successful LLM requests, not proof the model understood
              it or found every claim. Blank sections are excluded. This describes the latest
              recorded coverage; a later attempt may be incomplete, and results may not have been
              saved if a later step failed.
            </Text>
            {!activity.coverage ? (
              <Text size="sm" mt="sm">
                Coverage was not recorded for this document.
              </Text>
            ) : (
              <>
                <Text size="sm" mt="sm">
                  {(['full', 'partial', 'none', 'unknown'] as const)
                    .map(
                      (status) =>
                        `${status}: ${activity.coverage!.sections.filter((section) => section.status === status).length}`,
                    )
                    .join(' · ')}
                </Text>
                <Text size="xs" c="dimmed">
                  Rule-based extraction:{' '}
                  {activity.coverage.ruleBased === null
                    ? 'unknown'
                    : activity.coverage.ruleBased
                      ? 'also applied'
                      : 'not applied'}
                  .
                  {activity.coverage.totalWindows !== null &&
                    ` LLM windows: ${activity.coverage.successfulWindows} successful / ${activity.coverage.attemptedWindows} attempted / ${activity.coverage.totalWindows} total.`}
                </Text>
                {activity.coverage.sections.slice(0, coverageLimit).map((section) => (
                  <Text key={section.sectionId} size="xs" mt="xs">
                    {section.location || 'Location unavailable'}: {section.status}
                    {section.status !== 'unknown' &&
                      ` (${section.coveredCharacters} / ${section.totalCharacters} characters sent successfully)`}
                  </Text>
                ))}
                {activity.coverage.sections.length > coverageLimit && (
                  <Button
                    variant="light"
                    size="xs"
                    mt="sm"
                    onClick={() => setCoverageLimit((value) => value + 50)}
                  >
                    Show more sections
                  </Button>
                )}
              </>
            )}
          </Paper>
          <Paper withBorder p="lg">
            <Title order={4}>Current comparisons and decisions</Title>
            <Text size="xs" c="dimmed" mt="xs">
              Only comparisons where both documents are accessible are shown. These are current
              records, not a reconstruction of their state at each timeline event.
            </Text>
            {!activity.findings.length && (
              <Text size="sm" mt="sm">
                No accessible comparisons are recorded.
              </Text>
            )}
            {activity.findings.map((finding) => (
              <Paper key={finding.id} withBorder p="sm" mt="sm">
                <Group>
                  <Badge>{finding.kind.replaceAll('_', ' ')}</Badge>
                  <Badge variant="light">{finding.status}</Badge>
                </Group>
                <Text size="sm" mt="xs">
                  {finding.rationale}
                </Text>
                {!finding.resolution ? (
                  <Text size="xs" c="dimmed">
                    Source details are unavailable.
                  </Text>
                ) : (
                  <>
                    {[finding.resolution.claimA, finding.resolution.claimB].map((claim, index) => (
                      <div key={index}>
                        <Text size="xs" fw={600} mt="xs">
                          {claim.documentName} · {claim.sectionLocation}: {claim.entity} ·{' '}
                          {claim.attribute.replaceAll('_', ' ')}: {claim.value}
                          {claim.reviewStatus ? ` (${claim.reviewStatus})` : ''}
                        </Text>
                        <Text size="sm">{claim.evidence}</Text>
                      </div>
                    ))}
                    <Text size="xs" mt="xs">
                      Review: {finding.resolution.review.status}
                      {finding.resolution.review.actor && ` by ${finding.resolution.review.actor}`}
                      {finding.resolution.review.recommendation &&
                        ` · ${finding.resolution.review.recommendation}`}
                      {finding.resolution.review.note && ` · ${finding.resolution.review.note}`}
                    </Text>
                    <Text size="xs">
                      Approval: {finding.resolution.approval.status}
                      {finding.resolution.approval.actor &&
                        ` by ${finding.resolution.approval.actor}`}
                      {finding.resolution.approval.claimDecision &&
                        ` · claim ${finding.resolution.approval.claimDecision}`}
                      {finding.resolution.approval.reason &&
                        ` · ${finding.resolution.approval.reason}`}
                    </Text>
                  </>
                )}
              </Paper>
            ))}
          </Paper>
          <Paper withBorder p="lg">
            <Title order={4}>Decision and reconsideration history</Title>
            <Text size="xs" c="dimmed" mt="xs">
              Document review and approval appear in the processing story. Claim decisions and
              reconsiderations are shown only when both documents are accessible.
            </Text>
            {activity.decisionHistory.findings.map((decision, index) => (
              <Text key={`${decision.findingId}-${index}`} size="sm" mt="xs">
                Comparison {decision.findingId}: {decision.approved ? 'approved' : 'returned'}
                {decision.claimDecision && ` · claim ${decision.claimDecision}`} · {decision.actor}{' '}
                · {decision.created || 'time unavailable'} · {decision.reason}
              </Text>
            ))}
            {activity.decisionHistory.reconsiderations.map((request) => (
              <Text key={request.id} size="sm" mt="xs">
                Reconsideration {request.id}: {request.status} · requested by {request.requestedBy}{' '}
                · {request.requestedAt} · {request.requestReason}
                {request.decidedBy &&
                  ` · decided by ${request.decidedBy} on ${request.decidedAt}: ${request.decisionReason}`}
              </Text>
            ))}
            {!activity.decisionHistory.findings.length &&
              !activity.decisionHistory.reconsiderations.length && (
                <Text size="sm" mt="xs">
                  No accessible claim decisions or reconsiderations recorded.
                </Text>
              )}
          </Paper>
          <Paper withBorder p="lg">
            <Title order={4}>Extracted claims and source evidence</Title>
            <Text size="xs" c="dimmed" mt="xs">
              Claims rejected during extraction or later declined are not shown here. An extracted
              claim is not necessarily human-approved.
            </Text>
            <TextInput
              mt="md"
              label="Filter claims"
              placeholder="Entity, topic, value or evidence"
              value={search}
              onChange={(event) => {
                setSearch(event.currentTarget.value);
                setLimit(50);
              }}
            />
            <Text size="xs" c="dimmed" mt="sm">
              {claims.length} matching claim(s)
            </Text>
            {claims.slice(0, limit).map((claim) => (
              <Paper key={claim.id} withBorder p="sm" mt="sm">
                <Group justify="space-between">
                  <Text fw={600} size="sm">
                    {claim.entity} · {claim.attribute.replaceAll('_', ' ')}: {claim.value}
                  </Text>
                  <Badge variant="light">
                    {claim.reviewStatus === 'accepted' ? 'Claim accepted' : 'Extracted'}
                  </Badge>
                </Group>
                <Text size="xs" c="dimmed" mt="xs">
                  Source: {claim.location || 'location unavailable'} · Modality: {claim.modality}
                  {claim.extractionMethod ? ` · Method: ${claim.extractionMethod}` : ''}
                  {claim.confidence !== undefined
                    ? ` · Reported confidence: ${(claim.confidence * 100).toFixed(0)}%`
                    : ''}
                </Text>
                {(claim.effectiveDate || claim.scope || claim.jurisdiction || claim.unit) && (
                  <Text size="xs" c="dimmed">
                    {[
                      claim.effectiveDate && `Date: ${claim.effectiveDate}`,
                      claim.scope && `Scope: ${claim.scope}`,
                      claim.jurisdiction && `Jurisdiction: ${claim.jurisdiction}`,
                      claim.unit && `Unit: ${claim.unit}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                )}
                <Text size="sm" mt="xs">
                  {claim.evidence}
                </Text>
              </Paper>
            ))}
            {claims.length > limit && (
              <Button variant="light" mt="md" onClick={() => setLimit((value) => value + 50)}>
                Show more claims
              </Button>
            )}
          </Paper>
          {evaluations?.documentId === activity.document.id && (
            <DocumentReport activity={activity} evaluations={evaluations.items} />
          )}
        </>
      )}
    </Stack>
  );
}
