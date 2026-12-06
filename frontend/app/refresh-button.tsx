'use client';

import { useRouter } from 'next/navigation';

// Client wedge: router.refresh() re-renders the server component
// with fresh data, no full page reload.
export function RefreshButton() {
  const router = useRouter();
  return (
    <button className="refresh-btn" onClick={() => router.refresh()}>
      Refresh
    </button>
  );
}
