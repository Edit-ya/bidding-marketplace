import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangleIcon, CheckIcon, GavelIcon, Loader2Icon, PlusIcon, TagIcon, Trash2Icon } from 'lucide-react';
import { ProductImage } from '@/components/product-image';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { FieldError, Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useCategories } from '@/features/catalogue/catalogue-queries';
import { useProduct } from '@/features/product/product-queries';
import { errorMessage, isApiError } from '@/lib/api';
import { isoToLocalInput, localInputToIso } from '@/lib/format';
import { qk } from '@/lib/query-keys';
import type { ListingType, ProductDetail, ProductInput, ProductSummary } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAdminImages, useSaveProduct } from './admin-queries';

type FieldKey =
  | 'title'
  | 'description'
  | 'categoryId'
  | 'tags'
  | 'images'
  | 'price'
  | 'stock'
  | 'startingPrice'
  | 'reservePrice'
  | 'minIncrement'
  | 'buyNowPrice'
  | 'startAt'
  | 'endAt'
  | 'specs';

const FIELD_KEYS: FieldKey[] = [
  'title',
  'description',
  'categoryId',
  'tags',
  'images',
  'price',
  'stock',
  'startingPrice',
  'reservePrice',
  'minIncrement',
  'buyNowPrice',
  'startAt',
  'endAt',
  'specs',
];

interface SpecRow {
  id: number;
  key: string;
  value: string;
}

interface FormState {
  title: string;
  description: string;
  categoryId: string;
  tags: string;
  images: string[];
  listingType: ListingType;
  price: string;
  stock: string;
  startingPrice: string;
  reservePrice: string;
  minIncrement: string;
  buyNowPrice: string;
  startAt: string;
  endAt: string;
  specs: SpecRow[];
}

type Errors = Partial<Record<FieldKey | 'form', string>>;
type NumKey = 'price' | 'stock' | 'startingPrice' | 'reservePrice' | 'minIncrement' | 'buyNowPrice';

/** After a failed submit, bring the first problem into view (the form is taller than the sheet). */
function revealFirstError() {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>('[data-slot="sheet-content"] [aria-invalid="true"], [data-slot="sheet-content"] [role="alert"]');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (el && 'focus' in el && el.tagName !== 'P') el.focus({ preventScroll: true });
  });
}

let rowId = 1;
const newRow = (key = '', value = ''): SpecRow => ({ id: rowId++, key, value });

function roundedNow(addMinutes = 0) {
  const d = new Date(Date.now() + addMinutes * 60_000);
  d.setSeconds(0, 0);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5);
  return d.toISOString();
}

function emptyForm(): FormState {
  return {
    title: '',
    description: '',
    categoryId: '',
    tags: '',
    images: [],
    listingType: 'fixed',
    price: '',
    stock: '1',
    startingPrice: '',
    reservePrice: '',
    minIncrement: '100',
    buyNowPrice: '',
    startAt: isoToLocalInput(roundedNow(0)),
    endAt: isoToLocalInput(roundedNow(24 * 60)),
    specs: [newRow()],
  };
}

function formFromProduct(p: ProductDetail, row?: ProductSummary): FormState {
  const a = p.auction;
  const reserve = row?.auction?.reservePrice ?? a?.reservePrice ?? null;
  const base = emptyForm();
  return {
    ...base,
    title: p.title,
    description: p.description,
    categoryId: String(p.category.id),
    tags: p.tags.join(', '),
    images: p.images.length ? p.images : p.image ? [p.image] : [],
    listingType: p.listingType,
    price: p.price != null ? String(p.price) : '',
    stock: String(p.stock),
    startingPrice: a ? String(a.startingPrice) : '',
    reservePrice: reserve != null ? String(reserve) : '',
    minIncrement: a ? String(a.minIncrement) : base.minIncrement,
    buyNowPrice: a?.buyNowPrice != null ? String(a.buyNowPrice) : '',
    startAt: a ? isoToLocalInput(a.startAt) : base.startAt,
    endAt: a ? isoToLocalInput(a.endAt) : base.endAt,
    specs: Object.entries(p.specs ?? {}).map(([k, v]) => newRow(k, v)).concat(newRow()),
  };
}

const isInt = (s: string) => /^\d+$/.test(s.trim());

function validate(f: FormState): Errors {
  const e: Errors = {};
  if (f.title.trim().length < 3) e.title = f.title.trim() ? 'At least 3 characters' : 'Title is required';
  if (!f.categoryId) e.categoryId = 'Pick a category';
  if (f.images.length === 0) e.images = 'Pick at least one image';
  if (f.listingType === 'fixed') {
    if (!isInt(f.price) || Number(f.price) <= 0) e.price = 'Enter a price in whole rupees';
    if (!isInt(f.stock)) e.stock = 'Stock must be 0 or more';
  } else {
    const start = Number(f.startingPrice);
    if (!isInt(f.startingPrice) || start <= 0) e.startingPrice = 'Enter a starting price';
    if (!isInt(f.minIncrement) || Number(f.minIncrement) <= 0) e.minIncrement = 'Increment must be above 0';
    if (f.reservePrice.trim()) {
      if (!isInt(f.reservePrice)) e.reservePrice = 'Whole rupees only';
      else if (start > 0 && Number(f.reservePrice) < start) e.reservePrice = 'Reserve must be at least the starting price';
    }
    if (f.buyNowPrice.trim()) {
      if (!isInt(f.buyNowPrice)) e.buyNowPrice = 'Whole rupees only';
      else if (start > 0 && Number(f.buyNowPrice) <= start) e.buyNowPrice = 'Buy-Now must be above the starting price';
    }
    const s = localInputToIso(f.startAt);
    const en = localInputToIso(f.endAt);
    if (!s) e.startAt = 'Pick a start time';
    if (!en) e.endAt = 'Pick an end time';
    if (s && en && new Date(en) <= new Date(s)) e.endAt = 'End must be after the start';
  }
  const keys = f.specs.map((r) => r.key.trim()).filter(Boolean);
  if (new Set(keys).size !== keys.length) e.specs = 'Spec names must be unique';
  return e;
}

/**
 * 	imes = the exact ISO start/end to send when the admin didn't touch those fields. datetime-local has no
 * seconds, and the server treats any change of 1 s or more as new auction terms (refused once bids exist).
 */
function toInput(f: FormState, times: { startAt?: string; endAt?: string } = {}): ProductInput {
  const fixed = f.listingType === 'fixed';
  return {
    title: f.title.trim(),
    description: f.description.trim(),
    categoryId: Number(f.categoryId),
    listingType: f.listingType,
    price: fixed ? Number(f.price) : undefined,
    stock: fixed ? Number(f.stock) : 1,
    images: f.images,
    specs: Object.fromEntries(f.specs.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value.trim()])),
    tags: f.tags
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean),
    auction: fixed
      ? undefined
      : {
          startingPrice: Number(f.startingPrice),
          reservePrice: f.reservePrice.trim() ? Number(f.reservePrice) : null,
          minIncrement: Number(f.minIncrement),
          buyNowPrice: f.buyNowPrice.trim() ? Number(f.buyNowPrice) : null,
          startAt: times.startAt ?? localInputToIso(f.startAt),
          endAt: times.endAt ?? localInputToIso(f.endAt),
        },
  };
}

/** Server `details` keys may be nested ("auction.endAt"): match them to our fields by their last part. */
function mapServerErrors(details: Record<string, string>): Errors {
  const out: Errors = {};
  const unmatched: string[] = [];
  for (const [k, msg] of Object.entries(details)) {
    const last = k.split('.').pop() as FieldKey;
    if (FIELD_KEYS.includes(last)) out[last] = msg;
    else unmatched.push(msg);
  }
  if (unmatched.length) out.form = unmatched.join(' · ');
  return out;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4">
      <legend className="mb-3 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  children,
  className,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? <FieldError>{error}</FieldError> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function ImagePicker({ value, onChange, error }: { value: string[]; onChange: (v: string[]) => void; error?: string }) {
  const images = useAdminImages(true);
  const toggle = (url: string) =>
    onChange(value.includes(url) ? value.filter((v) => v !== url) : [...value, url]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between">
        <Label>Images</Label>
        <span className="text-xs text-muted-foreground">
          {value.length ? `${value.length} selected · #1 is the cover` : 'Tap to select, in order'}
        </span>
      </div>
      {images.isPending ? (
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="aspect-square rounded-lg" />
          ))}
        </div>
      ) : images.isError ? (
        <ErrorState error={images.error} onRetry={() => void images.refetch()} className="py-4" />
      ) : (
        <div className="grid max-h-64 grid-cols-4 gap-2 overflow-y-auto rounded-lg border p-2 sm:grid-cols-5">
          {images.data.map((url) => {
            const pos = value.indexOf(url);
            const selected = pos >= 0;
            return (
              <button
                key={url}
                type="button"
                aria-pressed={selected}
                aria-label={`${selected ? 'Deselect' : 'Select'} ${url.split('/').pop()}`}
                onClick={() => toggle(url)}
                className={cn(
                  'relative aspect-square overflow-hidden rounded-md border-2 bg-muted transition',
                  selected ? 'border-primary ring-2 ring-primary/20' : 'border-transparent hover:border-border',
                )}
              >
                <ProductImage src={url} alt="" />
                {selected && (
                  <span className="tabular absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground shadow">
                    {pos + 1}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      <FieldError>{error}</FieldError>
    </div>
  );
}

function ProductFormBody({
  initial,
  productId,
  bidCount,
  onDone,
}: {
  initial: FormState;
  productId: number | null;
  bidCount: number;
  onDone: () => void;
}) {
  const [f, setF] = useState<FormState>(initial);
  const [opened] = useState(initial); // `initial` follows live updates; untouched fields are judged against this
  const [errors, setErrors] = useState<Errors>({});
  const categories = useCategories();
  const save = useSaveProduct(productId);
  const qc = useQueryClient();

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined, form: undefined }));
  };
  const num = (k: NumKey) => (e: ChangeEvent<HTMLInputElement>) => set(k, e.target.value.replace(/[^\d]/g, ''));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = validate(f);
    setErrors(v);
    if (Object.keys(v).length) {
      revealFirstError();
      return;
    }
    // Untouched time fields keep the server's exact times (from the freshest copy: anti-sniping may have moved endAt).
    const latest = productId !== null ? qc.getQueryData<ProductDetail>(qk.product(productId))?.auction : undefined;
    const times = {
      startAt: latest && f.startAt === opened.startAt ? latest.startAt : undefined,
      endAt: latest && f.endAt === opened.endAt ? latest.endAt : undefined,
    };
    save.mutate(toInput(f, times), {
      onSuccess: (p) => {
        toast.success(productId === null ? 'Product created' : 'Changes saved', { description: p.title });
        onDone();
      },
      onError: (err) => {
        if (isApiError(err) && err.details) setErrors(mapServerErrors(err.details));
        else setErrors({ form: errorMessage(err, 'Could not save the product') });
        revealFirstError();
      },
    });
  };

  const setSpec = (id: number, patch: Partial<SpecRow>) =>
    set(
      'specs',
      f.specs.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="space-y-8">
        <Section title="Basics">
          <Field id="pf-title" label="Title" error={errors.title}>
            <Input id="pf-title" value={f.title} onChange={(e) => set('title', e.target.value)} aria-invalid={!!errors.title} />
          </Field>
          <Field id="pf-desc" label="Description" error={errors.description}>
            <Textarea
              id="pf-desc"
              rows={4}
              value={f.description}
              onChange={(e) => set('description', e.target.value)}
              aria-invalid={!!errors.description}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="pf-cat" label="Category" error={errors.categoryId}>
              <Select
                id="pf-cat"
                value={f.categoryId}
                onChange={(e) => set('categoryId', e.target.value)}
                aria-invalid={!!errors.categoryId}
              >
                <option value="">Choose…</option>
                {categories.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="pf-tags" label="Tags" error={errors.tags} hint="Comma-separated, e.g. vintage, oak">
              <Input id="pf-tags" value={f.tags} onChange={(e) => set('tags', e.target.value)} />
            </Field>
          </div>
          <ImagePicker value={f.images} onChange={(v) => set('images', v)} error={errors.images} />
        </Section>

        <Section title="Pricing">
          <div role="radiogroup" aria-label="Listing type" className="grid grid-cols-2 gap-2">
            {(
              [
                { v: 'fixed', label: 'Fixed price', sub: 'Buy now, with stock', icon: <TagIcon /> },
                { v: 'auction', label: 'Auction', sub: 'Timed bidding', icon: <GavelIcon /> },
              ] as const
            ).map((o) => {
              const active = f.listingType === o.v;
              return (
                <button
                  key={o.v}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set('listingType', o.v)}
                  className={cn(
                    'flex items-start gap-2.5 rounded-lg border p-3 text-left transition [&_svg]:mt-0.5 [&_svg]:size-4',
                    active ? 'border-primary bg-primary/5 ring-2 ring-primary/15' : 'hover:bg-accent',
                  )}
                >
                  <span className={cn(active ? 'text-primary' : 'text-muted-foreground')}>{o.icon}</span>
                  <span>
                    <span className="block text-sm font-medium">{o.label}</span>
                    <span className="block text-xs text-muted-foreground">{o.sub}</span>
                  </span>
                  {active && <CheckIcon className="ml-auto text-primary" />}
                </button>
              );
            })}
          </div>

          {f.listingType === 'fixed' ? (
            <div className="grid grid-cols-2 gap-4">
              <Field id="pf-price" label="Price (₹)" error={errors.price}>
                <Input id="pf-price" inputMode="numeric" className="tabular" value={f.price} onChange={num('price')} aria-invalid={!!errors.price} />
              </Field>
              <Field id="pf-stock" label="Stock" error={errors.stock}>
                <Input id="pf-stock" inputMode="numeric" className="tabular" value={f.stock} onChange={num('stock')} aria-invalid={!!errors.stock} />
              </Field>
            </div>
          ) : (
            <div className="space-y-4">
              {bidCount > 0 && (
                <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                  This auction already has {bidCount} bid{bidCount === 1 ? '' : 's'}, so its pricing can't change any more.
                </p>
              )}
              <div className="grid grid-cols-2 gap-4">
                <Field id="pf-start-price" label="Starting price (₹)" error={errors.startingPrice}>
                  <Input id="pf-start-price" inputMode="numeric" className="tabular" value={f.startingPrice} onChange={num('startingPrice')} aria-invalid={!!errors.startingPrice} />
                </Field>
                <Field id="pf-inc" label="Min increment (₹)" error={errors.minIncrement}>
                  <Input id="pf-inc" inputMode="numeric" className="tabular" value={f.minIncrement} onChange={num('minIncrement')} aria-invalid={!!errors.minIncrement} />
                </Field>
                <Field id="pf-reserve" label="Reserve (₹, optional)" error={errors.reservePrice} hint="Hidden from buyers">
                  <Input id="pf-reserve" inputMode="numeric" className="tabular" value={f.reservePrice} onChange={num('reservePrice')} aria-invalid={!!errors.reservePrice} />
                </Field>
                <Field id="pf-bn" label="Buy-Now (₹, optional)" error={errors.buyNowPrice}>
                  <Input id="pf-bn" inputMode="numeric" className="tabular" value={f.buyNowPrice} onChange={num('buyNowPrice')} aria-invalid={!!errors.buyNowPrice} />
                </Field>
                <Field id="pf-start" label="Starts" error={errors.startAt}>
                  <Input id="pf-start" type="datetime-local" value={f.startAt} onChange={(e) => set('startAt', e.target.value)} aria-invalid={!!errors.startAt} />
                </Field>
                <Field id="pf-end" label="Ends" error={errors.endAt}>
                  <Input id="pf-end" type="datetime-local" value={f.endAt} onChange={(e) => set('endAt', e.target.value)} aria-invalid={!!errors.endAt} />
                </Field>
              </div>
            </div>
          )}
        </Section>

        <Section title="Specs">
          <div className="space-y-2">
            {f.specs.map((r) => (
              <div key={r.id} className="flex gap-2">
                <Input aria-label="Spec name" placeholder="e.g. Material" value={r.key} onChange={(e) => setSpec(r.id, { key: e.target.value })} className="w-2/5" />
                <Input aria-label="Spec value" placeholder="e.g. Oak" value={r.value} onChange={(e) => setSpec(r.id, { value: e.target.value })} className="flex-1" />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove spec"
                  onClick={() => set('specs', f.specs.length > 1 ? f.specs.filter((x) => x.id !== r.id) : [newRow()])}
                >
                  <Trash2Icon />
                </Button>
              </div>
            ))}
            <FieldError>{errors.specs}</FieldError>
            <Button type="button" variant="outline" size="sm" onClick={() => set('specs', [...f.specs, newRow()])}>
              <PlusIcon /> Add spec
            </Button>
          </div>
        </Section>

        {errors.form && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
            {errors.form}
          </p>
        )}
      </SheetBody>
      <SheetFooter className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Loader2Icon className="animate-spin" />}
          {productId === null ? 'Create product' : 'Save changes'}
        </Button>
      </SheetFooter>
    </form>
  );
}

function EditLoader({ row, onDone }: { row: ProductSummary; onDone: () => void }) {
  const detail = useProduct(row.id);
  const initial = useMemo(() => (detail.data ? formFromProduct(detail.data, row) : null), [detail.data, row]);
  if (detail.isPending)
    return (
      <SheetBody className="space-y-4">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-9 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </SheetBody>
    );
  if (detail.isError || !initial)
    return (
      <SheetBody>
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      </SheetBody>
    );
  return <ProductFormBody initial={initial} productId={row.id} bidCount={row.auction?.bidCount ?? 0} onDone={onDone} />;
}

/** Create/edit in a side sheet. `editing` = the admin table row being edited, or null for a new product. */
export function ProductFormSheet({
  open,
  onOpenChange,
  editing,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  editing: ProductSummary | null;
}) {
  const [formKey, setFormKey] = useState(0);
  useEffect(() => {
    if (open) setFormKey((k) => k + 1); // fresh form state every time it opens
  }, [open, editing?.id]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{editing ? 'Edit product' : 'New product'}</SheetTitle>
          <SheetDescription>{editing ? editing.title : 'List a fixed-price item or start an auction.'}</SheetDescription>
        </SheetHeader>
        {editing ? (
          <EditLoader key={`${editing.id}-${formKey}`} row={editing} onDone={() => onOpenChange(false)} />
        ) : (
          <ProductFormBody key={`new-${formKey}`} initial={emptyForm()} productId={null} bidCount={0} onDone={() => onOpenChange(false)} />
        )}
      </SheetContent>
    </Sheet>
  );
}
