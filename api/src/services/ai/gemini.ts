import type { ChatProvider, EmbedKind, EmbeddingProvider } from './provider.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/** Hosted option: Google Gemini with structured (schema-constrained) JSON output. */
export class GeminiChat implements ChatProvider {
  readonly name = 'gemini';
  constructor(
    private apiKey: string,
    readonly model: string,
  ) {}

  async completeJson(req: { system: string; user: string; jsonSchema: object; signal: AbortSignal }) {
    if (!this.apiKey) throw new Error('GEMINI_API_KEY is not set');
    const res = await fetch(`${BASE}/${this.model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      signal: req.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.user }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseJsonSchema: req.jsonSchema,
          // no thinkingConfig: Flash-Lite doesn't think by default, and Gemini 3.x rejects thinkingBudget (HTTP 400)
        },
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    return JSON.parse(text);
  }

  async health(signal: AbortSignal): Promise<boolean> {
    if (!this.apiKey) return false;
    try {
      const res = await fetch(`${BASE}/${this.model}`, { headers: { 'x-goog-api-key': this.apiKey }, signal });
      return res.ok;
    } catch {
      return false;
    }
  }
}

export class GeminiEmbeddings implements EmbeddingProvider {
  readonly name = 'gemini';
  constructor(
    private apiKey: string,
    readonly model: string,
    private dims = 768,
  ) {}

  async embed(texts: string[], kind: EmbedKind, signal?: AbortSignal): Promise<number[][]> {
    if (!this.apiKey) throw new Error('GEMINI_API_KEY is not set');
    const res = await fetch(`${BASE}/${this.model}:batchEmbedContents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      signal,
      body: JSON.stringify({
        requests: texts.map((text) => ({
          model: `models/${this.model}`,
          content: { parts: [{ text }] },
          taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
          outputDimensionality: this.dims,
        })),
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { embeddings: { values: number[] }[] };
    return body.embeddings.map((e) => normalize(e.values));
  }

  async health(signal: AbortSignal): Promise<boolean> {
    try {
      await this.embed(['ping'], 'query', signal);
      return true;
    } catch {
      return false;
    }
  }
}

function normalize(v: number[]): number[] {
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}
