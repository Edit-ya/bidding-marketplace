// Kept separate from the model code so importing these never pulls the ML libraries into the main bundle.

/**
 * Same family as the server's model, small enough for a phone. The f16 build needs the GPU's
 * `shader-f16` feature (about 945 MB of GPU memory); GPUs without it get the f32 build (about 1060 MB).
 */
export const ON_DEVICE_LLM = {
  f16: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
  f32: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC',
} as const;
export const ON_DEVICE_LLM_LABEL = 'Qwen2.5 0.5B';

/** 'none' when there is no usable GPU adapter (e.g. no WebGPU, or a headless browser). */
export type GpuSupport = 'none' | 'f16' | 'f32';

interface MinimalGpu {
  requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null>;
}

export async function probeWebGpu(): Promise<GpuSupport> {
  const gpu = (globalThis.navigator as Navigator & { gpu?: MinimalGpu } | undefined)?.gpu;
  if (!gpu) return 'none';
  try {
    const adapter = await gpu.requestAdapter();
    if (!adapter) return 'none';
    return adapter.features.has('shader-f16') ? 'f16' : 'f32';
  } catch {
    return 'none';
  }
}
