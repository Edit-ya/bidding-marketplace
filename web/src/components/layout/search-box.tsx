import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { SearchIcon, SmartphoneIcon, SparklesIcon, XIcon, type LucideIcon } from 'lucide-react';
import { catalogueSearch, DEFAULT_STATE, parseCatalogue, type SearchMode } from '@/features/catalogue/params';
import { cn } from '@/lib/utils';

const MODE_KEY = 'bidly-search-mode';

function savedMode(): SearchMode {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return m === 'smart' || m === 'device' ? m : 'keyword';
  } catch {
    return 'keyword';
  }
}

const AI_MODES: { mode: Exclude<SearchMode, 'keyword'>; label: string; Icon: LucideIcon; on: string; off: string }[] = [
  {
    mode: 'smart',
    label: 'Smart',
    Icon: SparklesIcon,
    on: 'Smart search is on: describe what you want in plain words',
    off: 'Smart search (AI on the server)',
  },
  {
    mode: 'device',
    label: 'On-device',
    Icon: SmartphoneIcon,
    on: 'On-device search is on: the AI runs in this browser',
    off: 'On-device search (AI runs in your browser)',
  },
];

/** Header search: keyword by default, with toggles for server AI ("smart") and in-browser AI ("device"). */
export function SearchBox({ className, id }: { className?: string; id?: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const onCatalogue = location.pathname === '/';
  const urlState = parseCatalogue(new URLSearchParams(location.search));

  const [value, setValue] = useState(onCatalogue ? urlState.q : '');
  const [mode, setMode] = useState<SearchMode>(onCatalogue && urlState.mode !== 'keyword' ? urlState.mode : savedMode());
  const inputRef = useRef<HTMLInputElement>(null);

  // Keep the box in sync with the URL (back/forward, chip removal).
  useEffect(() => {
    if (!onCatalogue) return;
    setValue(urlState.q);
    if (urlState.q || urlState.mode !== 'keyword') setMode(urlState.mode);
  }, [onCatalogue, urlState.q, urlState.mode]);

  const run = (q: string, m: SearchMode) => {
    const query = q.trim();
    if (m !== 'keyword') {
      // AI search derives its own category/type/price filters from the text, and its results come in
      // order of meaning, so the sort box says "Best match" (not the browsing default, "Newest").
      navigate({ pathname: '/', search: catalogueSearch({ ...DEFAULT_STATE, q: query, mode: m, sort: 'relevance' }) });
      return;
    }
    const base = onCatalogue && urlState.mode === 'keyword' ? urlState : DEFAULT_STATE;
    navigate({ pathname: '/', search: catalogueSearch({ ...base, q: query, mode: 'keyword' }) });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(value, mode);
    if (window.matchMedia('(max-width: 639px)').matches) inputRef.current?.blur();
  };

  const toggleMode = (target: SearchMode) => {
    const next: SearchMode = mode === target ? 'keyword' : target;
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* ignore */
    }
    if (onCatalogue && (value.trim() || next === 'device')) run(value, next);
    inputRef.current?.focus();
  };

  const ai = mode !== 'keyword';

  return (
    <form role="search" onSubmit={submit} className={cn('relative w-full', className)}>
      <label htmlFor={id ?? 'site-search'} className="sr-only">
        {ai ? 'Describe what you are looking for' : 'Search products'}
      </label>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={inputRef}
        id={id ?? 'site-search'}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={ai ? 'Try “red leather sofa under 50k”' : 'Search products, brands, tags…'}
        className={cn(
          'h-10 w-full rounded-full border bg-card pl-9 text-sm shadow-xs transition-[box-shadow,border-color] outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] [&::-webkit-search-cancel-button]:hidden',
          mode === 'device' ? 'pr-24 sm:pr-40' : mode === 'smart' ? 'pr-24 sm:pr-32' : 'pr-24',
          ai
            ? 'border-primary/50 ring-primary/15 focus-visible:border-primary focus-visible:ring-primary/25'
            : 'border-input focus-visible:border-ring focus-visible:ring-ring/40',
        )}
      />
      <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5">
        {value && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setValue('');
              if (onCatalogue && urlState.q) run('', mode);
              inputRef.current?.focus();
            }}
            className="rounded-full p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </button>
        )}
        {AI_MODES.map(({ mode: m, label, Icon, on, off }) => {
          const active = mode === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => toggleMode(m)}
              aria-pressed={active}
              aria-label={label}
              title={active ? on : off}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-medium transition',
                active
                  ? 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Icon className="size-3.5" />
              <span className={cn('sr-only', active && 'sm:not-sr-only')}>{label}</span>
            </button>
          );
        })}
      </div>
    </form>
  );
}
