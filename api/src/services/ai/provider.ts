import type { z } from 'zod';

/**
 * The only things the app needs from a language model. Features depend on these interfaces,
 * never on a vendor SDK, so swapping models is a .env change (AI_PROVIDER / EMBEDDINGS_PROVIDER).
 */
export interface ChatProvider {
  readonly name: string;
  readonly model: string;
  /**
   * Asks for JSON matching `jsonSchema`. Providers that support it constrain generation to the
   * schema (llama.cpp turns it into a grammar; Gemini has structured output). The result is then
   * checked with `schema` (zod) by the caller via generateValidated().
   */
  completeJson(req: { system: string; user: string; jsonSchema: object; signal: AbortSignal }): Promise<unknown>;
  health(signal: AbortSignal): Promise<boolean>;
}

export type EmbedKind = 'query' | 'document';

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  embed(texts: string[], kind: EmbedKind, signal?: AbortSignal): Promise<number[][]>;
  health(signal: AbortSignal): Promise<boolean>;
}

export class AiUnavailableError extends Error {
  constructor(message: string, public cause?: unknown) {
    super(message);
  }
}

/** Runs one schema-constrained call, validates it with zod, retries once with the error, else throws. */
export async function generateValidated<T>(
  chat: ChatProvider,
  req: { system: string; user: string; jsonSchema: object; schema: z.ZodType<T>; timeoutMs: number },
): Promise<T> {
  let user = req.user;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await chat.completeJson({
        system: req.system,
        user,
        jsonSchema: req.jsonSchema,
        signal: AbortSignal.timeout(req.timeoutMs),
      });
      const parsed = req.schema.safeParse(raw);
      if (parsed.success) return parsed.data;
      lastError = parsed.error;
      user = `${req.user}\n\nYour previous answer was invalid: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}. Answer again with valid JSON only.`;
    } catch (err) {
      // timeouts and connection errors are not worth a retry: fall back straight away
      throw new AiUnavailableError(`${chat.name} failed: ${(err as Error).message}`, err);
    }
  }
  throw new AiUnavailableError(`${chat.name} returned invalid output twice`, lastError);
}
