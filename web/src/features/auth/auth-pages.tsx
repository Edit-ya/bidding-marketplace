import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { GavelIcon, Loader2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { FieldError, Label } from '@/components/ui/label';
import { errorMessage, isApiError } from '@/lib/api';
import { safeNext, useAuth, useLogin, useSignup } from '@/lib/auth';

const DEMO_ACCOUNTS = [
  { email: 'admin@demo.test', role: 'Admin' },
  { email: 'buyer1@demo.test', role: 'Buyer' },
  { email: 'buyer2@demo.test', role: 'Buyer' },
];
const DEMO_PASSWORD = 'password123';

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col px-4 py-10 sm:py-16">
      <div className="mb-6 flex flex-col items-center text-center">
        <span className="mb-3 flex size-11 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <GavelIcon className="size-5" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

export function LoginPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const login = useLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  if (user && !login.isPending) return <Navigate to={next} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    login.mutate(
      { email: email.trim(), password },
      {
        onSuccess: ({ user }) => {
          toast.success(`Welcome back, ${user.name.split(' ')[0]}`);
          navigate(next, { replace: true });
        },
        onError: (err) => setError(errorMessage(err, 'Could not log in')),
      },
    );
  };

  return (
    <AuthShell title="Log in to Bidly" subtitle="Bid on live auctions and check out faster.">
      <Card className="p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={!!error}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!error}
              aria-describedby={error ? 'login-error' : undefined}
            />
          </div>
          <FieldError id="login-error">{error}</FieldError>
          <Button type="submit" className="w-full" size="lg" disabled={login.isPending || !email || !password}>
            {login.isPending && <Loader2Icon className="animate-spin" />} Log in
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          New here?{' '}
          <Link to={`/signup${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </p>
      </Card>

      <div className="mt-4 rounded-xl border border-dashed bg-card/60 p-4 text-sm">
        <p className="font-medium">Demo accounts</p>
        <p className="mb-2 text-xs text-muted-foreground">
          Password for all: <code className="rounded bg-muted px-1 py-0.5 font-mono">{DEMO_PASSWORD}</code> — tap one to fill
          the form.
        </p>
        <ul className="space-y-1">
          {DEMO_ACCOUNTS.map((a) => (
            <li key={a.email}>
              <button
                type="button"
                onClick={() => {
                  setEmail(a.email);
                  setPassword(DEMO_PASSWORD);
                  setError(null);
                }}
                className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition hover:bg-accent"
              >
                <span className="font-mono text-[13px]">{a.email}</span>
                <span className="text-xs text-muted-foreground">{a.role}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </AuthShell>
  );
}

export function SignupPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const signup = useSignup();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Partial<Record<'name' | 'email' | 'password' | 'form', string>>>({});
  const { user } = useAuth();
  if (user && !signup.isPending) return <Navigate to={next} replace />;

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v: typeof errors = {};
    if (!form.name.trim()) v.name = 'Enter your name';
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) v.email = 'Enter a valid email';
    if (form.password.length < 8) v.password = 'Use at least 8 characters';
    setErrors(v);
    if (Object.keys(v).length) return;
    signup.mutate(
      { name: form.name.trim(), email: form.email.trim(), password: form.password },
      {
        onSuccess: ({ user }) => {
          toast.success(`Welcome to Bidly, ${user.name.split(' ')[0]}!`);
          navigate(next, { replace: true });
        },
        onError: (err) => {
          if (isApiError(err, 'EMAIL_TAKEN')) setErrors({ email: err.message || 'That email is already registered' });
          else if (isApiError(err) && err.details) setErrors(err.details);
          else setErrors({ form: errorMessage(err, 'Could not sign up') });
        },
      },
    );
  };

  return (
    <AuthShell title="Create your account" subtitle="It takes a few seconds. No card needed.">
      <Card className="p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="name">Name</Label>
            <Input id="name" autoComplete="name" value={form.name} onChange={set('name')} aria-invalid={!!errors.name} />
            <FieldError>{errors.name}</FieldError>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={form.email}
              onChange={set('email')}
              aria-invalid={!!errors.email}
            />
            <FieldError>{errors.email}</FieldError>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={set('password')}
              aria-invalid={!!errors.password}
            />
            <FieldError>{errors.password}</FieldError>
          </div>
          <FieldError>{errors.form}</FieldError>
          <Button type="submit" className="w-full" size="lg" disabled={signup.isPending}>
            {signup.isPending && <Loader2Icon className="animate-spin" />} Create account
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          Already have an account?{' '}
          <Link to={`/login${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`} className="font-medium text-primary hover:underline">
            Log in
          </Link>
        </p>
      </Card>
    </AuthShell>
  );
}
