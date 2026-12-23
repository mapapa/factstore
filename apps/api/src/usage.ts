import * as z from 'zod';

export interface UsageTotals {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

const reportedUsage = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});

export function tokenUsage(value: unknown): UsageTotals | undefined {
  const parsed = reportedUsage.safeParse(value);
  return parsed.success
    ? {
        promptTokens: parsed.data.prompt_tokens,
        completionTokens: parsed.data.completion_tokens,
        totalTokens: parsed.data.total_tokens,
      }
    : undefined;
}
