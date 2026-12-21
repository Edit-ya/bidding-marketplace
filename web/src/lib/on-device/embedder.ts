// On-device embeddings: the same all-MiniLM-L6-v2 file the server indexes with, run in this tab.
// Files come from this app's own origin (/models, /ort), never a CDN, so it also works offline.
import { env, pipeline } from '@huggingface/transformers';

export const EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2';

type Extractor = (text: string, opts: { pooling: 'mean'; normalize: boolean }) => Promise<{ data: Float32Array }>;

let extractor: Promise<Extractor> | null = null;

export interface LoadProgress {
  file?: string;
  progress?: number; // 0-100
  status: string;
}

export function loadEmbedder(onProgress?: (p: LoadProgress) => void): Promise<Extractor> {
  if (extractor) return extractor;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = '/models/';
  const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
  if (onnx.wasm) {
    onnx.wasm.wasmPaths = {
      mjs: '/ort/ort-wasm-simd-threaded.asyncify.mjs',
      wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm',
    };
  }
  extractor = (async () => {
    // q8 on WebAssembly: the exact weights and precision the server used, so vectors match its index.
    const pipe = await pipeline('feature-extraction', EMBEDDING_MODEL, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p: { status: string; file?: string; progress?: number }) =>
        onProgress?.({ status: p.status, file: p.file, progress: p.progress }),
    });
    return pipe as unknown as Extractor;
  })().catch((err) => {
    extractor = null;
    throw err;
  });
  return extractor;
}

export async function embed(text: string): Promise<Float32Array> {
  const run = await loadEmbedder();
  const out = await run(text, { pooling: 'mean', normalize: true });
  return out.data;
}
