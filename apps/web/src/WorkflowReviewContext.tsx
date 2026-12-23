import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Paper,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import type { ReviewClaim, ReviewContext } from './client';
import SearchSuggestions from './SearchSuggestions';

export function ClaimEvidence({
  entity,
  attribute,
  value,
  modality,
  effectiveDate,
  unit,
  jurisdiction,
  scope,
  extractionMethod,
  confidence,
  version,
  entityType,
  entityResolutionMethod,
  entityConfidence,
  evidence,
  sectionLocation,
  sectionText,
  reviewStatus,
}: ReviewClaim | ReviewContext['facts'][number]) {
  return (
    <Stack gap={4}>
      <Text size="sm" fw={700}>
        {entity} · {attribute}: {value}
      </Text>
      {reviewStatus && (
        <Badge color={reviewStatus === 'accepted' ? 'teal' : 'red'}>{reviewStatus}</Badge>
      )}
      <Text size="xs" c="dimmed">
        {sectionLocation || 'Source location unavailable'} · Modality: {modality || 'unknown'}
        {' · '}Date: {effectiveDate || 'unknown'}
        {unit && ` · Unit: ${unit}`}
        {scope && ` · Scope: ${scope}`}
        {jurisdiction && ` · Jurisdiction: ${jurisdiction}`}
        {extractionMethod && ` · Extraction: ${extractionMethod}`}
        {confidence != null && ` · Confidence: ${confidence}`}
        {version && ` · Version: ${version}`}
        {entityType && ` · Entity type: ${entityType}`}
        {entityResolutionMethod && ` · Entity resolution: ${entityResolutionMethod}`}
        {entityConfidence != null && ` · Entity confidence: ${entityConfidence}`}
      </Text>
      <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        <b>Evidence:</b> {evidence || 'Unavailable'}
      </Text>
      {sectionText ? (
        <details>
          <summary>Full source section</summary>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {sectionText}
          </Text>
        </details>
      ) : (
        <Text size="xs" c="dimmed">
          Full source section unavailable.
        </Text>
      )}
    </Stack>
  );
}

export default function WorkflowReviewContext({
  context,
  onOpenFinding,
}: {
  context: ReviewContext;
  onOpenFinding: (id: string) => void;
}) {
  const { document, sections, facts, findings, warnings } = context;
  const [sectionQuery, setSectionQuery] = useState('');
  const [sectionPage, setSectionPage] = useState(0);
  const sectionLocations = useMemo(
    () => new Map(sections.map((section) => [section.id, section.location])),
    [sections],
  );
  const filteredSections = useMemo(() => {
    const query = sectionQuery.trim().toLowerCase();
    return query
      ? sections.filter((section) =>
          `${section.location} ${section.text}`.toLowerCase().includes(query),
        )
      : sections;
  }, [sections, sectionQuery]);
  const pages = Math.ceil(filteredSections.length / 20);
  return (
    <Stack mt="lg">
      <Paper withBorder p="lg">
        <Group justify="space-between">
          <Title order={4}>What to review</Title>
          <Badge variant="light">{document.status}</Badge>
        </Group>
        <Text size="sm" mt="sm" fw={700}>
          {document.name}
        </Text>
        <Text size="sm" c="dimmed">
          {document.department} · {document.classification} · {document.domain} · Uploaded by{' '}
          {document.uploader}
          {document.created && ` · ${document.created}`}
        </Text>
        <Text size="xs" c="dimmed" mt="xs">
          Document ID: {document.id}
          {document.sha256 && ` · SHA-256: ${document.sha256}`}
        </Text>
        <Text size="sm" mt="sm">
          Check the extracted facts against their source sections, then inspect each difference and
          its rationale. Evidence matching does not by itself verify the interpretation or establish
          that extraction is complete.
        </Text>
      </Paper>
      <Paper withBorder p="lg">
        <Title order={4}>Source sections ({sections.length})</Title>
        <Text size="sm" c="dimmed" mt="xs">
          Browse the parsed source text, including sections without extracted facts. Original
          uploaded file bytes are not retained; consult your original file when needed.
        </Text>
        <TextInput
          label="Search source sections"
          placeholder="Search text or source location"
          value={sectionQuery}
          mt="sm"
          onChange={(event) => {
            setSectionQuery(event.currentTarget.value);
            setSectionPage(0);
          }}
        />
        <SearchSuggestions
          path="/search-suggestions"
          body={{ kind: 'source-sections', documentId: document.id }}
          heading="Ollama: suggested business topics"
          emptyMessage="No informative fact-based topics were selected for the source sections."
          scopeHint="Selecting a topic filters this document's source sections."
          onSelect={(suggestion) => {
            setSectionQuery(suggestion);
            setSectionPage(0);
          }}
        />
        {filteredSections.length ? (
          <>
            <Stack gap="xs" mt="sm">
              {filteredSections.slice(sectionPage * 20, (sectionPage + 1) * 20).map((section) => (
                <Paper key={section.id} withBorder p="sm">
                  <details>
                    <summary>{section.location}</summary>
                    <Text
                      size="sm"
                      mt="xs"
                      style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                    >
                      {section.text}
                    </Text>
                  </details>
                </Paper>
              ))}
            </Stack>
            <Group mt="sm">
              <Button
                size="xs"
                variant="light"
                disabled={sectionPage === 0}
                onClick={() => setSectionPage((page) => page - 1)}
              >
                Previous
              </Button>
              <Text size="xs">
                Page {sectionPage + 1} of {pages} · {filteredSections.length} matching sections
              </Text>
              <Button
                size="xs"
                variant="light"
                disabled={sectionPage + 1 >= pages}
                onClick={() => setSectionPage((page) => page + 1)}
              >
                Next
              </Button>
            </Group>
          </>
        ) : (
          <Text size="sm" c="dimmed" mt="sm">
            {sectionQuery.trim()
              ? 'No matching source sections.'
              : 'No parsed source sections are available.'}
          </Text>
        )}
      </Paper>
      <Paper withBorder p="lg">
        <Title order={4}>Extracted facts ({facts.length})</Title>
        {facts.length ? (
          <ScrollArea.Autosize mah={540} mt="sm">
            <Stack gap="sm">
              {facts.map((fact) => (
                <Paper key={fact.id} withBorder p="sm">
                  <ClaimEvidence {...fact} />
                </Paper>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        ) : (
          <Alert color="orange" mt="sm">
            No saved facts were extracted for this document. This does not mean the source is empty
            or contains no facts; review the source and processing warnings before deciding.
          </Alert>
        )}
      </Paper>
      <Paper withBorder p="lg">
        <Title order={4}>Related findings ({findings.length})</Title>
        {context.acceptanceBlocked && (
          <Alert color="orange" mt="sm">
            Unresolved findings block acceptance. Resolve them before approving acceptance; some
            related findings may not be visible under your access scope.
          </Alert>
        )}
        {findings.length ? (
          <ScrollArea.Autosize mah={680} mt="sm">
            <Stack gap="sm">
              {findings.map((finding) => (
                <Paper key={finding.id} withBorder p="sm">
                  <Group justify="space-between">
                    <Text fw={700} size="sm">
                      {finding.kind.replaceAll('_', ' ')}
                    </Text>
                    <Badge variant="light">{finding.status}</Badge>
                  </Group>
                  <Text size="sm" mt="xs">
                    {finding.rationale || 'Classification rationale unavailable.'}
                  </Text>
                  {finding.resolution ? (
                    <>
                      <SimpleGrid cols={{ base: 1, md: 2 }} mt="sm">
                        {[finding.resolution.claimA, finding.resolution.claimB].map(
                          (claim, index) => (
                            <Paper key={index} withBorder p="sm">
                              <Text size="xs" fw={700} mb="xs">
                                {claim.documentName}
                              </Text>
                              <ClaimEvidence {...claim} />
                            </Paper>
                          ),
                        )}
                      </SimpleGrid>
                      <Text size="xs" c="dimmed" mt="sm">
                        Finding review: {finding.resolution.review.actor || 'unassigned'} ·{' '}
                        {finding.resolution.review.note || 'No recommendation rationale'}
                        {' · '}Approval: {finding.resolution.approval.status}
                        {finding.resolution.approval.actor &&
                          ` by ${finding.resolution.approval.actor}`}
                        {finding.resolution.approval.reason &&
                          ` · ${finding.resolution.approval.reason}`}
                      </Text>
                    </>
                  ) : (
                    <Alert color="orange" mt="sm">
                      Claim details are unavailable for this finding.
                    </Alert>
                  )}
                  <Button
                    size="xs"
                    variant="light"
                    mt="sm"
                    onClick={() => onOpenFinding(finding.id)}
                  >
                    Open finding resolution
                  </Button>
                </Paper>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        ) : (
          <Text size="sm" c="dimmed" mt="sm">
            No related findings are visible. This does not establish that extraction was complete.
          </Text>
        )}
      </Paper>
      <Paper withBorder p="lg">
        <Title order={4}>Processing warnings</Title>
        <Text size="sm" c="dimmed" mt="xs">
          Warning history may be incomplete, especially for older documents. No recorded warning
          does not guarantee complete extraction.
        </Text>
        {warnings.length ? (
          <ScrollArea.Autosize mah={300} mt="sm">
            <Stack gap="xs">
              {warnings.map((warning, index) => (
                <Box key={index}>
                  <Text size="sm" fw={700}>
                    {warning.kind === 'extraction' ? 'Extraction' : 'PageIndex'}
                    {warning.sectionId &&
                      ` · ${sectionLocations.get(warning.sectionId) || `section ${warning.sectionId}`}`}
                  </Text>
                  {warning.warnings.map((message, messageIndex) => (
                    <Text key={messageIndex} size="sm">
                      {message}
                    </Text>
                  ))}
                </Box>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        ) : (
          <Text size="sm" mt="sm">
            No saved warnings are available for this document.
          </Text>
        )}
      </Paper>
    </Stack>
  );
}
