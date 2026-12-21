import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { SearchIcon, SparklesIcon, XIcon } from 'lucide-react';
import {
  catalogueSearch,
  DEFAULT_STATE,
  parseCatalogue,
  SEARCH_MODES,
  type SearchMode,
} from '@/features/catalogue/params';
import { cn } from '@/lib/utils';

const MODE_KEY = 'bidly-search-mode';

function savedMode(): SearchMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'smart' ? 'smart' : 'keyword';
  } catch {
    return 'keyword';
  }
}

/** Header search with a ✨ toggle between keyword and natural-language ("smart") search. */
export function SearchBox({ className, id }: { className?: string; id?: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const onCatalogue = location.pathname === '/';
  const urlState = parseCatalogue(new URLSearchParams(location.search));

  const [value, setValue] = useState(onCatalogue ? urlState.q : '');
  const [mode, setMode] = useState<SearchMode>(onCatalogue && urlState.mode === 'smart' ? 'smart' : savedMode());
  const inputRef = useRef<HTMLInputElement>(null);

  // Keep the box in sync with the URL (back/forward, chip removal, suggestions).
  useEffect(() => {
    if (!onCatalogue) return;
    setValue(urlState.q);
    if (urlState.q || urlState.mode === 'smart') setMode(urlState.mode);
  }, [onCatalogue, urlState.q, urlState.mode]);

  const run = (q: string, m: SearchMode) => {
    const query = q.trim();
    if (m === 'smart') {
      // Smart search derives its own category/type/price filters from the text.
      navigate({ pathname: '/', search: catalogueSearch({ ...DEFAULT_STATE, q: query, mode: 'smart' }) });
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

  const toggleMode = () => {
    const next: SearchMode = mode === 'smart' ? 'keyword' : 'smart';
    if (!SEARCH_MODES[next].enabled) return;
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      /* ignore */
    }
    if (onCatalogue && value.trim()) run(value, next);
    inputRef.current?.focus();
  };

  const smart = mode === 'smart';

  return (
    <form role="search" onSubmit={submit} className={cn('relative w-full', className)}>
      <label htmlFor={id ?? 'site-search'} className="sr-only">
        {smart ? 'Describe what you are looking for' : 'Search products'}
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
        placeholder={smart ? 'Try “red leather sofa under 50k”' : 'Search products, brands, tags…'}
        className={cn(
          'h-10 w-full rounded-full border bg-card pr-24 pl-9 text-sm shadow-xs transition-[box-shadow,border-color] outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] [&::-webkit-search-cancel-button]:hidden',
          smart
            ? 'border-primary/50 ring-primary/15 focus-visible:border-primary focus-visible:ring-primary/25'
            : 'border-input focus-visible:border-ring focus-visible:ring-ring/40',
        )}
      />
      <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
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
        <button
          type="button"
          onClick={toggleMode}
          aria-pressed={smart}
          title={smart ? 'Smart search is on: describe what you want in plain words' : 'Turn on Smart search (AI)'}
          className={cn(
            'inline-flex h-7 items-center gap-1 rounded-full px-2 text-xs font-medium transition',
            smart
              ? 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90'
              : 'text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <SparklesIcon className="size-3.5" />
          <span className={cn(!smart && 'sr-only sm:not-sr-only')}>Smart</span>
        </button>
      </div>
    </form>
  );
}
