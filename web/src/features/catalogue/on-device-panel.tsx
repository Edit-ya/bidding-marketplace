import { useEffect } from 'react';
import { CpuIcon, DownloadIcon, Loader2Icon, SmartphoneIcon, ZapIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ON_DEVICE_LLM_LABEL } from '@/lib/on-device/constants';
import type { OnDeviceResult } from '@/lib/on-device/search';
import { setUseLlm, startEmbedder, startLlm, useOnDeviceState, type ModelStatus } from '@/lib/on-device/state';
import { cn } from '@/lib/utils';

function StatusPill({ status, progress }: { status: ModelStatus; progress?: number }) {
  if (status === 'ready') return <Badge tone="green">Ready</Badge>;
  if (status === 'loading')
    return (
      <Badge tone="blue">
        <Loader2Icon className="animate-spin" /> {progress ? `${progress}%` : 'Loading'}
      </Badge>
    );
  if (status === 'error') return <Badge tone="red">Failed</Badge>;
  return <Badge tone="zinc">Not loaded</Badge>;
}

const ms = (n: number) => (n < 10 ? `${n.toFixed(1)} ms` : n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`);

/**
 * On-device search: both models run in this browser tab. The server only supplies data
 * (the product vectors and cards), so this keeps working with the AI services stopped.
 */
export function OnDevicePanel({ result }: { result?: OnDeviceResult }) {
  const s = useOnDeviceState();

  useEffect(() => {
    void startEmbedder().catch(() => {});
  }, []);

  return (
    <section
      aria-label="On-device AI"
      className="rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/[0.06] to-transparent p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <SmartphoneIcon className="size-4 text-primary" />
        <h2 className="text-sm font-semibold">On-device AI</h2>
        <span className="text-xs text-muted-foreground">Runs in your browser. No AI server is used for this search.</span>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <CpuIcon className="size-4 text-muted-foreground" /> Meaning search
            </p>
            <StatusPill status={s.embedder} progress={s.embedder === 'loading' ? s.embedderProgress : undefined} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            all-MiniLM-L6-v2, 23 MB, WebAssembly. The same file the server indexed the catalogue with, so the vectors match.
          </p>
        </div>

        <div className="rounded-xl border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <ZapIcon className="size-4 text-muted-foreground" /> Query understanding
            </p>
            {s.webgpu === null ? (
              <Badge tone="zinc">Checking GPU</Badge>
            ) : s.webgpu ? (
              <StatusPill status={s.llm} />
            ) : (
              <Badge tone="amber">No WebGPU</Badge>
            )}
          </div>
          {s.webgpu === null ? null : !s.webgpu ? (
            <p className="mt-1 text-xs text-muted-foreground">
              This browser has no WebGPU, so filters aren't extracted on-device. Meaning search still works.
            </p>
          ) : s.llm === 'ready' ? (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs">
              <input type="checkbox" checked={s.useLlm} onChange={(e) => setUseLlm(e.target.checked)} className="accent-[var(--primary)]" />
              Read price, category and type from my words with {ON_DEVICE_LLM_LABEL} on the GPU
            </label>
          ) : s.llm === 'loading' ? (
            <div className="mt-2 space-y-1">
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(s.llmProgress * 100)}%` }} />
              </div>
              <p className="truncate text-[11px] text-muted-foreground" title={s.llmText}>
                {s.llmText}
              </p>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={startLlm}>
                <DownloadIcon /> Load {ON_DEVICE_LLM_LABEL}
              </Button>
              <span className="text-[11px] text-muted-foreground">
                {s.llm === 'error' ? `Couldn't start: ${s.llmError}` : 'WebGPU. Downloads once, then cached by the browser.'}
              </span>
            </div>
          )}
        </div>
      </div>

      {result && (
        <p className={cn('tabular mt-3 text-xs text-muted-foreground')}>
          {result.timings.llmMs != null && <>Understood on your GPU in {ms(result.timings.llmMs)} · </>}
          Query embedded in {ms(result.timings.embedMs)} · ranked in {ms(result.timings.rankMs)} · AI server calls: 0
        </p>
      )}
    </section>
  );
}
