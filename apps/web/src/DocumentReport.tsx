import type { Activity } from './DocumentActivity';
import type { Evaluation } from './DocumentEvaluation';
import { storyTiming } from './story-timing';
import './document-report.css';

const duration = (value: number | null) =>
  value === null ? 'not recorded' : `${(value / 1000).toFixed(2)}s`;
const percentage = (value: number | null) =>
  value === null ? 'not defined' : `${(value * 100).toFixed(1)}%`;

export default function DocumentReport({
  activity,
  evaluations,
}: {
  activity: Activity;
  evaluations: Evaluation[];
}) {
  const timing = storyTiming(activity.events);
  const usage = activity.events.reduce(
    (sum, event) => {
      if (event.usage) {
        sum.input += event.usage.promptTokens;
        sum.output += event.usage.completionTokens;
        sum.total += event.usage.totalTokens;
        sum.reports++;
      }
      return sum;
    },
    { input: 0, output: 0, total: 0, reports: 0 },
  );
  return (
    <article className="document-print-report">
      <h1>FactStore document activity report</h1>
      <p>
        <strong>{activity.document.name}</strong> · {activity.document.id} ·{' '}
        {activity.document.status}
      </p>
      <p>
        Generated {new Date().toLocaleString()}. This report includes only accessible comparisons
        and is a snapshot, not an assurance of completeness.
      </p>
      <h2>Guidance and statistics</h2>
      <p>
        Domain: {activity.document.domain}. Guidance: {activity.objective.skill}; topics:{' '}
        {activity.objective.attributes.join(', ')}.
        {!activity.objective.recorded && ' Original guidance was not recorded.'}
      </p>
      <p>
        Parsing: {duration(timing.parsing)};{' '}
        {timing.basis === 'parsing' ? 'ingestion' : 'processing'} to review:{' '}
        {duration(timing.processing)}; review wait: {duration(timing.reviewWait)}; approval wait:{' '}
        {duration(timing.approvalWait)}; recorded workflow lifecycle: {duration(timing.lifecycle)}.
        Lifecycle starts at parsing when recorded, otherwise extraction; file transfer is excluded.
        Missing historical boundaries are not inferred.
      </p>
      <p>
        {usage.reports
          ? `Reported tokens: ${usage.input} input, ${usage.output} output, ${usage.total} total.`
          : 'Token usage not recorded.'}{' '}
        Usage may be incomplete and is not a bill.
      </p>
      <p>
        {activity.claims.length} visible claims; {activity.findings.length} accessible current
        comparisons; {activity.warningCount} recorded processing warnings.
      </p>
      <h2>Coverage</h2>
      {activity.coverage ? (
        <>
          <p>
            Successful LLM requests sent the following text; this does not prove model comprehension
            or completeness. A later step may have failed before persistence.
          </p>
          {activity.coverage.sections.map((section) => (
            <p key={section.sectionId}>
              {section.location || section.sectionId}: {section.status}
              {section.status !== 'unknown' &&
                ` (${section.coveredCharacters}/${section.totalCharacters} characters)`}
            </p>
          ))}
        </>
      ) : (
        <p>Coverage was not recorded.</p>
      )}
      <h2>Recorded activity</h2>
      {activity.events.length ? (
        activity.events.map((event) => (
          <div className="report-entry" key={event.id}>
            <strong>
              {event.created || 'Time unavailable'} · {event.step || event.action}{' '}
              {event.status || ''}
            </strong>
            <div>
              {event.actor}
              {event.durationMs !== undefined && ` · ${event.durationMs} ms`}
              {event.provider && ` · provider ${event.provider}`}
              {event.model && ` · model ${event.model}`}
              {event.promptVersion && ` · guidance ${event.promptVersion}`}
            </div>
            {event.usage && (
              <div>
                Reported tokens: {event.usage.promptTokens} input / {event.usage.completionTokens}{' '}
                output / {event.usage.totalTokens} total
              </div>
            )}
            {event.decision && <div>Recommendation: {event.decision}</div>}
            {event.approve !== undefined && (
              <div>Recommendation {event.approve ? 'approved' : 'not approved'}</div>
            )}
            {event.reason && <div>Rationale: {event.reason}</div>}
            {event.outcome && <div>Document outcome: {event.outcome}</div>}
          </div>
        ))
      ) : (
        <p>No events recorded.</p>
      )}
      <h2>Current comparisons</h2>
      {activity.findings.length ? (
        activity.findings.map((finding) => (
          <div className="report-entry" key={finding.id}>
            <strong>
              {finding.kind} · {finding.status}
            </strong>
            <p>{finding.rationale}</p>
            {finding.resolution ? (
              <>
                {[finding.resolution.claimA, finding.resolution.claimB].map((claim, index) => (
                  <p key={index}>
                    {claim.documentName} · {claim.sectionLocation}: {claim.entity} ·{' '}
                    {claim.attribute}: {claim.value}
                    <br />
                    {claim.evidence}
                  </p>
                ))}
                <p>
                  Review: {finding.resolution.review.status} · {finding.resolution.review.actor} ·{' '}
                  {finding.resolution.review.note}
                </p>
                <p>
                  Approval: {finding.resolution.approval.status} ·{' '}
                  {finding.resolution.approval.actor} · {finding.resolution.approval.reason}
                </p>
              </>
            ) : (
              <p>Source details unavailable.</p>
            )}
          </div>
        ))
      ) : (
        <p>No accessible comparisons recorded.</p>
      )}
      <h2>Decision and reconsideration history</h2>
      {activity.decisionHistory.findings.map((decision, index) => (
        <p key={`${decision.findingId}-${index}`}>
          Finding {decision.findingId}: {decision.approved ? 'approved' : 'returned'}
          {decision.claimDecision && ` · claim ${decision.claimDecision}`} · {decision.actor} ·{' '}
          {decision.created} · {decision.reason}
        </p>
      ))}
      {activity.decisionHistory.reconsiderations.map((request) => (
        <p key={request.id}>
          Reconsideration {request.id}: {request.status} · requested by {request.requestedBy} on{' '}
          {request.requestedAt} · {request.requestReason}
          {request.decidedBy &&
            ` · decided by ${request.decidedBy} on ${request.decidedAt}: ${request.decisionReason}`}
        </p>
      ))}
      {!activity.decisionHistory.findings.length &&
        !activity.decisionHistory.reconsiderations.length && (
          <p>No accessible decision history recorded.</p>
        )}
      <h2>Human-labelled evaluations</h2>
      {evaluations.length ? (
        evaluations.map((item) => (
          <div className="report-entry" key={item.id}>
            <strong>
              {item.status} · proposed by {item.proposedBy} · {item.created}
            </strong>
            <p>{item.decidedBy && `Decided by ${item.decidedBy}: ${item.reason}`}</p>
            <p>
              Claim precision {percentage(item.metrics.extraction.precision)}; recall{' '}
              {percentage(item.metrics.extraction.recall)}. Matched{' '}
              {item.metrics.extraction.truePositive}; extra {item.metrics.extraction.falsePositive};
              missed {item.metrics.extraction.falseNegative}.
            </p>
            <p>
              Comparison accuracy {percentage(item.metrics.comparisons.accuracy)}; contradiction
              precision {percentage(item.metrics.comparisons.precision)}; recall{' '}
              {percentage(item.metrics.comparisons.recall)}; scored{' '}
              {item.metrics.comparisons.scored}; ambiguous {item.metrics.comparisons.ambiguous}.
            </p>
            <p>
              Labels and scores describe the snapshot taken at proposal. Pending and rejected labels
              are not approved ground truth.
            </p>
            <pre>{JSON.stringify(item.input, null, 2)}</pre>
            <pre>{JSON.stringify(item.snapshot, null, 2)}</pre>
          </div>
        ))
      ) : (
        <p>No accessible evaluations recorded.</p>
      )}
      <h2>Extracted claims and source evidence</h2>
      <p>
        Claims are not automatically approved. Declined claims and rejected extraction candidates
        are not listed.
      </p>
      {activity.claims.map((claim) => (
        <div className="report-entry" key={claim.id}>
          <strong>
            {claim.entity} · {claim.attribute}: {claim.value}
          </strong>
          <div>
            Source: {claim.location || 'unavailable'} · modality: {claim.modality}
            {claim.extractionMethod && ` · method: ${claim.extractionMethod}`}
            {claim.reviewStatus && ` · ${claim.reviewStatus}`}
          </div>
          <div>{claim.evidence}</div>
        </div>
      ))}
    </article>
  );
}
