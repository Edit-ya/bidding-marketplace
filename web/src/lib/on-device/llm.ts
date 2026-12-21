// On-device LLM: a small Qwen2.5 model running on the GPU through WebGPU (WebLLM), in a Web Worker
// so the page stays responsive. It reads the shopper's query into filters with the exact prompt and
// JSON schema the server uses (GET /api/search/spec); WebLLM constrains generation to that schema.
import { CreateWebWorkerMLCEngine, type MLCEngineInterface } from '@mlc-ai/web-llm';
import { ON_DEVICE_LLM, probeWebGpu } from './constants';

let engine: Promise<MLCEngineInterface> | null = null;
let ready = false;

export function llmReady(): boolean {
  return ready;
}

export function loadLlm(onProgress?: (fraction: number, text: string) => void): Promise<MLCEngineInterface> {
  if (engine) return engine;
  engine = probeWebGpu()
    .then((gpu) => {
      if (gpu === 'none') throw new Error('WebGPU is not available in this browser');
      return CreateWebWorkerMLCEngine(
        new Worker(new URL('./llm.worker.ts', import.meta.url), { type: 'module' }),
        ON_DEVICE_LLM[gpu],
        { initProgressCallback: (r) => onProgress?.(r.progress, r.text) },
      );
    })
    .then((e) => {
      ready = true;
      return e;
    })
    .catch((err) => {
      engine = null;
      throw err;
    });
  return engine;
}

export async function completeJson(system: string, user: string, jsonSchema: object): Promise<unknown> {
  const e = await loadLlm();
  const res = await e.chat.completions.create({
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0,
    max_tokens: 160,
    response_format: { type: 'json_object', schema: JSON.stringify(jsonSchema) },
  });
  if (import.meta.env.DEV) console.debug('[webllm usage]', JSON.stringify(res.usage));
  return JSON.parse(res.choices[0]?.message?.content ?? '{}');
}
