import {
  OpenAiCompatibleLlmProvider,
  OpenAiCompatiblePageIndexProvider,
} from '../src/extraction.js';

type ProviderOptions = {
  config?: { mode?: 'extraction' | 'page-index' };
};

export default class FactStoreEvaluationProvider {
  private readonly mode: 'extraction' | 'page-index';
  constructor(options: ProviderOptions = {}) {
    this.mode = options.config?.mode || 'extraction';
  }
  id() {
    return `factstore-${this.mode}`;
  }
  async callApi(prompt: string) {
    const url = process.env.FACTSTORE_LLM_URL;
    const model = process.env.FACTSTORE_LLM_MODEL;
    if (!url || !model) return { error: 'FACTSTORE_LLM_URL and FACTSTORE_LLM_MODEL are required' };
    const config = {
      url,
      model,
      apiKey: process.env.FACTSTORE_LLM_API_KEY,
      timeoutMs: Number(process.env.FACTSTORE_LLM_TIMEOUT_MS || 30000),
    };
    try {
      if (this.mode === 'page-index') {
        const provider = new OpenAiCompatiblePageIndexProvider(config);
        const result = await provider.summarize(prompt, 'evaluation');
        return {
          output: JSON.stringify(result.summary),
          metadata: { warnings: result.warnings, method: result.method },
          prompt,
          tokenUsage: result.usage
            ? {
                prompt: result.usage.promptTokens,
                completion: result.usage.completionTokens,
                total: result.usage.totalTokens,
              }
            : undefined,
        };
      }
      const provider = new OpenAiCompatibleLlmProvider(config);
      const result = await provider.extract(prompt);
      return {
        output: JSON.stringify({ facts: result.claims }),
        metadata: { warnings: result.warnings },
        prompt,
        tokenUsage: result.usage
          ? {
              prompt: result.usage.promptTokens,
              completion: result.usage.completionTokens,
              total: result.usage.totalTokens,
            }
          : undefined,
      };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }
}
