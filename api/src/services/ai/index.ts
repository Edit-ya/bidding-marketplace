import { config } from '../../config.js';
import { GeminiChat, GeminiEmbeddings } from './gemini.js';
import { LocalEmbeddings } from './local-embeddings.js';
import { OpenAICompatibleChat } from './openai-compatible.js';
import type { ChatProvider, EmbeddingProvider } from './provider.js';

let chat: ChatProvider | undefined;
let embedder: EmbeddingProvider | undefined;

/** The chat model chosen by AI_PROVIDER. */
export function getChat(): ChatProvider {
  chat ??=
    config.ai.provider === 'gemini'
      ? new GeminiChat(config.ai.geminiApiKey, config.ai.geminiModel)
      : new OpenAICompatibleChat(config.ai.llmBaseUrl, config.ai.llmModel, config.ai.llmApiKey);
  return chat;
}

/** The embedding model chosen by EMBEDDINGS_PROVIDER. */
export function getEmbedder(): EmbeddingProvider {
  embedder ??=
    config.ai.embeddingsProvider === 'gemini'
      ? new GeminiEmbeddings(config.ai.geminiApiKey, config.ai.geminiEmbedModel)
      : new LocalEmbeddings(config.ai.embeddingsModel, config.ai.modelsDir);
  return embedder;
}

/** Tests (and the benchmark) swap providers through these. */
export function setProviders(p: { chat?: ChatProvider; embedder?: EmbeddingProvider }): void {
  if (p.chat) chat = p.chat;
  if (p.embedder) embedder = p.embedder;
}

export async function aiStatus() {
  const c = getChat();
  const e = getEmbedder();
  const [chatOk, embedOk] = await Promise.all([
    c.health(AbortSignal.timeout(3000)),
    e.health(AbortSignal.timeout(10000)),
  ]);
  return {
    chat: { provider: c.name, model: c.model, ok: chatOk },
    embeddings: { provider: e.name, model: e.model, ok: embedOk },
  };
}
