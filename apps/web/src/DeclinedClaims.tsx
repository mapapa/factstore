import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Grid,
  Group,
  NavLink,
  Paper,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { api, type DeclinedClaim } from './client';
import { ClaimEvidence } from './WorkflowReviewContext';

export default function DeclinedClaims({
  revision,
  report,
  refresh,
  permitted,
  userId,
  onOpenFinding,
}: {
  revision: number;
  report: (error: unknown) => void;
  refresh: () => void;
  permitted: (action: string) => boolean;
  userId: string;
  onOpenFinding: (id: string) => void;
}) {
  const [claims, setClaims] = useState<DeclinedClaim[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    api<DeclinedClaim[]>('/declined-claims')
      .then((rows) => {
        if (!active) return;
        setClaims(rows);
        setSelectedId((id) => (rows.some((claim) => claim.id === id) ? id : (rows[0]?.id ?? null)));
      })
      .catch((error) => {
        if (active) {
          setLoadFailed(true);
          report(error);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [revision]);

  const claim = claims.find((item) => item.id === selectedId);
  const pending = claim?.reconsiderations.find((request) => request.status === 'pending');
  async function submit(action: 'request' | 'approve' | 'reject') {
    if (!claim || submitting || reason.trim().length < 5) return;
    if (action === 'request' && !claim.decline) return;
    if (action !== 'request' && !pending) return;
    setSubmitting(true);
    try {
      await api(
        action === 'request'
          ? `/claims/${encodeURIComponent(claim.id)}/reconsider`
          : `/claim-reconsiderations/${encodeURIComponent(pending!.id)}/decide`,
        {
          method: 'POST',
          body: JSON.stringify(
            action === 'request'
              ? { findingId: claim.decline!.findingId, reason: reason.trim() }
              : { approve: action === 'approve', reason: reason.trim() },
          ),
        },
      );
      setReason('');
      refresh();
    } catch (error) {
      report(error);
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <>
      <Title order={2}>Declined claims</Title>
      <Text size="sm" c="dimmed" mt="xs" mb="xl">
        Review currently and previously declined claims and their retained evidence. A different
        approver must confirm restoration before a claim returns to normal search and graphs.
        Restoration does not automatically check for differences with newer claims.
      </Text>
      {loading ? (
        <Text>Loading declined claims...</Text>
      ) : loadFailed ? (
        <Alert color="red">Declined claims could not be loaded.</Alert>
      ) : claims.length === 0 ? (
        <Paper withBorder p="xl">
          <Text c="dimmed">No declined claims in your document scope.</Text>
        </Paper>
      ) : (
        <Grid>
          <Grid.Col span={{ base: 12, md: 4 }}>
            <Paper withBorder p="sm">
              {claims.map((item) => (
                <NavLink
                  key={item.id}
                  active={selectedId === item.id}
                  disabled={submitting}
                  label={`${item.entity} · ${item.attribute}: ${item.value}`}
                  description={item.documentName}
                  onClick={() => {
                    setSelectedId(item.id);
                    setReason('');
                  }}
                />
              ))}
            </Paper>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 8 }}>
            {claim && (
              <Stack>
                <Paper withBorder p="lg">
                  <Group justify="space-between">
                    <Title order={4}>{claim.documentName}</Title>
                    <Badge color={claim.reviewStatus === 'accepted' ? 'teal' : 'red'}>
                      {claim.reviewStatus === 'accepted' ? 'Restored' : 'Declined'}
                    </Badge>
                  </Group>
                  <ClaimEvidence {...claim} />
                  {claim.decline ? (
                    <>
                      <Text size="sm" mt="md">
                        Previous decline confirmed by {claim.decline.actor}: {claim.decline.reason}
                      </Text>
                      <Button
                        variant="light"
                        mt="sm"
                        onClick={() => onOpenFinding(claim.decline!.findingId)}
                      >
                        View original discrepancy and chart
                      </Button>
                    </>
                  ) : (
                    <Alert color="orange" mt="md">
                      The original decision is unavailable in your document scope. Reconsideration
                      requires access to both documents in the original discrepancy.
                    </Alert>
                  )}
                </Paper>
                <Paper withBorder p="lg">
                  <Title order={4}>Reconsideration</Title>
                  {claim.reviewStatus === 'accepted' ? (
                    <Alert color="teal" mt="md">
                      This claim is currently accepted and available to normal search and graphs.
                    </Alert>
                  ) : pending ? (
                    <Alert color="blue" mt="md" title="Awaiting independent approval">
                      {pending.requestedBy} requested restoration: {pending.requestReason}
                    </Alert>
                  ) : claim.reconsiderationPending ? (
                    <Alert color="blue" mt="md">
                      A reconsideration is already pending. Its details are outside your document
                      scope.
                    </Alert>
                  ) : (
                    <Text size="sm" mt="sm">
                      The claim stays declined unless a restoration request is independently
                      approved.
                    </Text>
                  )}
                  {pending?.requestedBy === userId && (
                    <Alert color="orange" mt="sm">
                      You requested this change; a different approver must decide it.
                    </Alert>
                  )}
                  {claim.reviewStatus === 'declined' &&
                    ((!claim.reconsiderationPending && claim.decline && permitted('propose')) ||
                      (pending && permitted('approve') && pending.requestedBy !== userId)) && (
                      <>
                        <Textarea
                          mt="md"
                          label="Rationale"
                          description={
                            reason.trim().length < 5
                              ? `Enter at least ${5 - reason.trim().length} more character(s).`
                              : 'Explain your decision using the evidence.'
                          }
                          value={reason}
                          onChange={(event) => setReason(event.currentTarget.value)}
                          maxLength={2000}
                          minRows={3}
                          disabled={submitting}
                          withAsterisk
                        />
                        <Group mt="md">
                          {!claim.reconsiderationPending ? (
                            <Button
                              disabled={reason.trim().length < 5}
                              loading={submitting}
                              onClick={() => submit('request')}
                            >
                              Request restoration
                            </Button>
                          ) : (
                            <>
                              <Button
                                color="teal"
                                disabled={reason.trim().length < 5}
                                loading={submitting}
                                onClick={() => submit('approve')}
                              >
                                Approve restoration
                              </Button>
                              <Button
                                color="red"
                                variant="light"
                                disabled={reason.trim().length < 5}
                                loading={submitting}
                                onClick={() => submit('reject')}
                              >
                                Keep claim declined
                              </Button>
                            </>
                          )}
                        </Group>
                      </>
                    )}
                  {claim.reconsiderations.length > 0 && (
                    <Stack gap="xs" mt="lg">
                      <Text fw={700} size="sm">
                        Request history
                      </Text>
                      {claim.reconsiderations.map((request) => (
                        <Paper key={request.id} withBorder p="sm">
                          <Text size="sm">
                            {request.status} · requested by {request.requestedBy}:{' '}
                            {request.requestReason}
                          </Text>
                          {request.decidedBy && (
                            <Text size="sm">
                              Decided by {request.decidedBy}: {request.decisionReason}
                            </Text>
                          )}
                        </Paper>
                      ))}
                    </Stack>
                  )}
                </Paper>
              </Stack>
            )}
          </Grid.Col>
        </Grid>
      )}
    </>
  );
}
