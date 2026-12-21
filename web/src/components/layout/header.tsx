import { Link, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import {
  GavelIcon,
  LayoutDashboardIcon,
  LogInIcon,
  LogOutIcon,
  MoonIcon,
  ShoppingCartIcon,
  SunIcon,
  UserIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { setCartOpen, useCartCount } from '@/features/cart/cart-hooks';
import { errorMessage } from '@/lib/api';
import { loginHref, useAuth, useLogout } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import { SearchBox } from './search-box';

export function Logo() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
      <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
        <GavelIcon className="size-4.5" />
      </span>
      <span className="text-lg font-bold tracking-tight">Bidly</span>
    </Link>
  );
}

function ThemeToggle() {
  const { resolved, toggle } = useTheme();
  const dark = resolved === 'dark';
  return (
    <Button variant="ghost" size="icon" onClick={toggle} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}>
      {dark ? <SunIcon /> : <MoonIcon />}
    </Button>
  );
}

function CartButton() {
  const count = useCartCount();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="relative"
      onClick={() => setCartOpen(true)}
      aria-label={count > 0 ? `Open cart, ${count} items` : 'Open cart'}
    >
      <ShoppingCartIcon />
      {count > 0 && (
        <span
          key={count}
          className="tabular absolute -top-0.5 -right-0.5 flex h-4.5 min-w-4.5 animate-in items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground zoom-in-50 ring-2 ring-card"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Button>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

function UserMenu() {
  const { user, isAdmin, isLoading } = useAuth();
  const logout = useLogout();
  const navigate = useNavigate();
  const location = useLocation();

  if (isLoading) return <div className="size-9 rounded-full bg-muted" aria-hidden />;

  if (!user) {
    return (
      <Button asChild size="sm" variant="outline" className="h-9">
        <Link to={loginHref(location.pathname + location.search)}>
          <LogInIcon /> <span>Log in</span>
        </Link>
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={`Account menu for ${user.name}`}
          className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary ring-offset-2 ring-offset-background outline-none transition hover:bg-primary/15 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {initials(user.name) || <UserIcon className="size-4" />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="flex flex-col gap-1">
          <span className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold">{user.name}</span>
            <Badge tone={isAdmin ? 'indigo' : 'zinc'} className="capitalize">
              {user.role}
            </Badge>
          </span>
          <span className="truncate text-xs font-normal text-muted-foreground">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/account')}>
          <UserIcon /> My account
        </DropdownMenuItem>
        {isAdmin && (
          <DropdownMenuItem onSelect={() => navigate('/admin')}>
            <LayoutDashboardIcon /> Admin
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() =>
            logout.mutate(undefined, {
              onSuccess: () => toast.success('Logged out'),
              onError: (e) => toast.error(errorMessage(e)),
            })
          }
        >
          <LogOutIcon /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Header() {
  return (
    <header className="sticky top-0 z-40 border-b bg-card/85 backdrop-blur supports-[backdrop-filter]:bg-card/75">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-3 sm:h-16 sm:gap-6 sm:px-6">
        <Logo />
        <div className="hidden flex-1 justify-center sm:flex">
          <SearchBox id="site-search" className="max-w-xl" />
        </div>
        <div className="ml-auto flex items-center gap-0.5 sm:ml-0 sm:gap-1">
          <CartButton />
          <ThemeToggle />
          <div className="ml-1">
            <UserMenu />
          </div>
        </div>
      </div>
      {/* Phones: the search gets its own full-width row. */}
      <div className="px-3 pb-2.5 sm:hidden">
        <SearchBox id="site-search-mobile" />
      </div>
    </header>
  );
}
