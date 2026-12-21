import type { EmbedKind, EmbeddingProvider } from './provider.js';

type Extractor = (texts: string[], opts: { pooling: 'mean'; normalize: boolean }) => Promise<{ tolist(): number[][] }>;

/**
 * Sentence embeddings computed inside the API process with Transformers.js (ONNX Runtime).
 * all-MiniLM-L6-v2 quantized is a 23 MB file and embeds a short text in milliseconds on a CPU.
 * The web app can load the very same file in the browser (WebGPU/WASM), so on-device search
 * produces vectors that match this index.
 */
export class LocalEmbeddings implements EmbeddingProvider {
  readonly name = 'local';
  private extractor?: Promise<Extractor>;

  constructor(
    readonly model: string,
    private cacheDir: string,
  ) {}

  private load(): Promise<Extractor> {
    this.extractor ??= (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = this.cacheDir; // downloaded once, then works offline
      const extractor = await pipeline('feature-extraction', this.model, { dtype: 'q8' });
      return extractor as unknown as Extractor;
    })().catch((err) => {
      this.extractor = undefined; // allow a retry later (e.g. once the network is back)
      throw err;
    });
    return this.extractor;
  }

  async embed(texts: string[], _kind: EmbedKind): Promise<number[][]> {
    const extractor = await this.load();
    const out = await extractor(texts, { pooling: 'mean', normalize: true });
    return out.tolist();
  }

  async health(): Promise<boolean> {
    try {
      await this.embed(['ping'], 'query');
      return true;
    } catch {
      return false;
    }
  }
}
