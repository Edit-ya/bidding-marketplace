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
  // One deadline for the whole call, both attempts included. The race below enforces it even if a
  // provider ignores the abort signal, so a request can never hang on a model.
  const deadline = Date.now() + req.timeoutMs;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    try {
      const raw = await Promise.race([
        chat.completeJson({ system: req.system, user, jsonSchema: req.jsonSchema, signal: controller.signal }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new Error(`timed out after ${req.timeoutMs} ms`));
          }, remaining);
        }),
      ]);
      const parsed = req.schema.safeParse(raw);
      if (parsed.success) return parsed.data;
      lastError = parsed.error;
      user = `${req.user}\n\nYour previous answer was invalid: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}. Answer again with valid JSON only.`;
    } catch (err) {
      if (err instanceof SyntaxError) {
        // the reply was not JSON at all: worth one more try
        lastError = err;
        user = `${req.user}\n\nYour previous answer was not valid JSON. Answer again with JSON only.`;
        continue;
      }
      // timeouts and connection errors are not worth a retry: fall back straight away
      throw new AiUnavailableError(`${chat.name} failed: ${(err as Error).message}`, err);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new AiUnavailableError(`${chat.name} returned invalid output twice`, lastError);
}
