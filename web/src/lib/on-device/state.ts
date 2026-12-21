// Status of the two on-device models, shared by the search panel and the search hook.
import { useSyncExternalStore } from 'react';
import { probeWebGpu } from './constants';
// The model code (Transformers.js, WebLLM) is imported lazily below, so it is only downloaded
// when someone actually switches to on-device search.

export type ModelStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface OnDeviceState {
  embedder: ModelStatus;
  embedderProgress: number; // 0-100
  llm: ModelStatus;
  llmProgress: number; // 0-1
  llmText: string;
  llmError?: string;
  useLlm: boolean;
  /** null while the GPU adapter is being checked. */
  webgpu: boolean | null;
}

let state: OnDeviceState = {
  embedder: 'idle',
  embedderProgress: 0,
  llm: 'idle',
  llmProgress: 0,
  llmText: '',
  useLlm: false,
  webgpu: null,
};
const listeners = new Set<() => void>();
let probed = false;

function set(patch: Partial<OnDeviceState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useOnDeviceState(): OnDeviceState {
  if (!probed) {
    probed = true;
    void probeWebGpu().then((gpu) => set({ webgpu: gpu !== 'none' }));
  }
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function getOnDeviceState(): OnDeviceState {
  return state;
}

/** Loads the 23 MB embedding model (once); safe to call repeatedly. */
export function startEmbedder(): Promise<unknown> {
  if (state.embedder === 'idle' || state.embedder === 'error') set({ embedder: 'loading' });
  return import('./embedder').then(({ loadEmbedder }) => loadEmbedder((p) => {
    if (p.status === 'progress' && p.file?.endsWith('.onnx') && typeof p.progress === 'number') {
      set({ embedderProgress: Math.round(p.progress) });
    }
  })).then(
    (x) => {
      set({ embedder: 'ready', embedderProgress: 100 });
      return x;
    },
    (err) => {
      set({ embedder: 'error' });
      throw err;
    },
  );
}

/** Downloads (first time) and starts the WebGPU language model. */
export function startLlm(): void {
  if (state.llm === 'loading' || state.llm === 'ready') return;
  set({ llm: 'loading', llmError: undefined, llmProgress: 0, llmText: 'Starting…' });
  import('./llm')
    .then(({ loadLlm }) => loadLlm((fraction, text) => set({ llmProgress: fraction, llmText: text })))
    .then(() => {
      set({ llmProgress: 1, llmText: 'Preparing the JSON grammar (once per visit)…' });
      // A failed warm-up isn't fatal: the first search will simply take longer.
      return import('./search').then(({ warmUpLlm }) => warmUpLlm()).catch(() => {});
    })
    .then(
      () => set({ llm: 'ready', useLlm: true }),
      (err: Error) => set({ llm: 'error', llmError: err.message }),
    );
}

export function setUseLlm(useLlm: boolean) {
  set({ useLlm });
}
