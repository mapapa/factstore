type StoryEvent = {
  action: string;
  created?: string;
  step?: string;
  status?: string;
  parsingStartedAt?: string;
  parsingDurationMs?: number;
};

export function storyTiming(events: StoryEvent[]) {
  let readyIndex = -1;
  for (let index = events.length - 1; index >= 0; index--) {
    if (events[index].action === 'workflow.started') {
      readyIndex = index;
      break;
    }
  }
  const ready = readyIndex >= 0 ? events[readyIndex] : undefined;
  const extractionStart =
    readyIndex >= 0
      ? events
          .slice(0, readyIndex)
          .reverse()
          .find((event) => event.step === 'extract' && event.status === 'started')
      : undefined;
  const upload =
    readyIndex >= 0
      ? events
          .slice(0, readyIndex)
          .reverse()
          .find((event) => event.action === 'document.uploaded' && event.parsingStartedAt)
      : undefined;
  const parsingTime = upload?.parsingStartedAt ? Date.parse(upload.parsingStartedAt) : NaN;
  const extractionTime = extractionStart?.created ? Date.parse(extractionStart.created) : NaN;
  const hasParsing =
    Number.isFinite(parsingTime) &&
    Number.isFinite(extractionTime) &&
    parsingTime <= extractionTime;
  const start = hasParsing
    ? { action: 'parsing', created: upload?.parsingStartedAt }
    : extractionStart;
  const after = readyIndex >= 0 ? events.slice(readyIndex + 1) : [];
  const reviewSubmitted = after.find((event) => event.action === 'workflow.review_submitted');
  const reviewIndex = after.findIndex((event) => event.action === 'workflow.review');
  const review = reviewIndex >= 0 ? after[reviewIndex] : undefined;
  const afterReview = reviewIndex >= 0 ? after.slice(reviewIndex + 1) : [];
  const approvalSubmitted = afterReview.find(
    (event) => event.action === 'workflow.approval_submitted',
  );
  const approval = afterReview.find((event) => event.action === 'workflow.approval');
  const elapsed = (first?: StoryEvent, last?: StoryEvent) => {
    if (!first?.created || !last?.created) return null;
    const difference = Date.parse(last.created) - Date.parse(first.created);
    return Number.isFinite(difference) && difference >= 0 ? difference : null;
  };
  return {
    processing: elapsed(start, ready),
    reviewWait: elapsed(ready, reviewSubmitted),
    approvalWait: elapsed(review, approvalSubmitted),
    lifecycle: elapsed(start, approval),
    basis: hasParsing ? 'parsing' : extractionStart ? 'extraction' : null,
    parsing:
      hasParsing &&
      typeof upload?.parsingDurationMs === 'number' &&
      Number.isFinite(upload.parsingDurationMs) &&
      upload.parsingDurationMs >= 0
        ? upload.parsingDurationMs
        : null,
  };
}
