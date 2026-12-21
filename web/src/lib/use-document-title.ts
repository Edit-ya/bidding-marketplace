import { useEffect } from 'react';

const BASE = 'Bidly — catalogue & live auctions';

export function useDocumentTitle(title?: string | null) {
  useEffect(() => {
    document.title = title ? `${title} · Bidly` : BASE;
    return () => {
      document.title = BASE;
    };
  }, [title]);
}
