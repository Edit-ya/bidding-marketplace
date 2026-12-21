import type { ChatProvider } from './provider.js';

/**
 * Any server that speaks the OpenAI chat API: llama.cpp's llama-server (default, local),
 * Ollama, LM Studio, vLLM, or a hosted OpenAI-style endpoint. Only the base URL and model change.
 */
export class OpenAICompatibleChat implements ChatProvider {
  readonly name = 'local';

  constructor(
    private baseUrl: string,
    readonly model: string,
    private apiKey = '',
  ) {}

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
    };
  }

  async completeJson(req: { system: string; user: string; jsonSchema: object; signal: AbortSignal }) {
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      signal: req.signal,
      body: JSON.stringify({
        model: this.model,
        temperature: 0,
        max_tokens: 400,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        // llama-server compiles this schema into a grammar: tokens that would break it are never sampled
        response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema: req.jsonSchema } },
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = body.choices?.[0]?.message?.content ?? '';
    return JSON.parse(content);
  }

  async health(signal: AbortSignal): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/models`, { headers: this.headers(), signal });
      return res.ok;
    } catch {
      return false;
    }
  }
}
