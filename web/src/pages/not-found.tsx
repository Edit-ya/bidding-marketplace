import { Link } from 'react-router';
import { SearchXIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function NotFoundPage({ title = 'Page not found', message }: { title?: string; message?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 py-20 text-center">
      <div className="mb-4 flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <SearchXIcon className="size-7" />
      </div>
      <p className="tabular text-sm font-semibold text-primary">404</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {message ?? "The page you're looking for doesn't exist or has moved."}
      </p>
      <Button asChild className="mt-6">
        <Link to="/">Back to the catalogue</Link>
      </Button>
    </div>
  );
}
