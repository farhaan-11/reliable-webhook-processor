import Link from 'next/link';
import { RefreshButton } from './refresh-button';

// I block this route so the table waits for live data on every request.
export const instant = false;

type EventRow = {
  eventId: string;
  type: string;
  state: 'pending' | 'processing' | 'succeeded' | 'permanently_failed';
  attemptCount: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
};

type EventsResponse = {
  events: EventRow[];
  total: number;
  page: number;
  limit: number;
};

const PAGE_SIZE = 20;

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  // I read the page from the URL so pagination state lives in the URL.
  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1);

  // Steps: fetch events for this page, compute paging, render table.
  const backendUrl = process.env.BACKEND_URL;
  let data: EventsResponse | null = null;
  let errorMessage: string | null = null;
  try {
    const res = await fetch(
      `${backendUrl}/events?page=${page}&limit=${PAGE_SIZE}`,
    );
    if (!res.ok) {
      throw new Error(`backend returned ${res.status}`);
    }
    data = await res.json();
  } catch (err) {
    errorMessage = err instanceof Error ? err.message : 'unknown error';
  }

  return (
    <main>
      <div className="page-header">
        <h1>Webhook events</h1>
        <RefreshButton />
      </div>
      {errorMessage ? (
        <p className="error">Backend not reachable: {errorMessage}</p>
      ) : data ? (
        <EventsTable data={data} page={page} />
      ) : null}
    </main>
  );
}

function EventsTable({ data, page }: { data: EventsResponse; page: number }) {
  const { events, total } = data;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);

  if (events.length === 0) {
    return <p className="empty">No events on this page.</p>;
  }

  return (
    <>
      <table className="events">
        <thead>
          <tr>
            <th>Event ID</th>
            <th>Type</th>
            <th>State</th>
            <th>Attempts</th>
            <th>Last error</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.eventId}>
              <td>{e.eventId}</td>
              <td className="type-cell">{e.type}</td>
              <td>
                <span className={`badge badge-${e.state}`}>{e.state}</span>
              </td>
              <td>
                {e.attemptCount} / {e.maxAttempts}
              </td>
              <td className="last-error">{truncate(e.lastError, 60)}</td>
              <td>{formatTime(e.createdAt)}</td>
              <td>
                <button
                  disabled={e.state !== 'permanently_failed'}
                  className="retry-btn"
                >
                  Retry
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pagination">
        <span className="page-label">
          Showing {from}–{to} of {total}
        </span>
        <span className="page-controls">
          <PageLink page={page - 1} disabled={page <= 1}>
            Prev
          </PageLink>
          <span className="page-of">
            Page {page} of {totalPages}
          </span>
          <PageLink page={page + 1} disabled={page >= totalPages}>
            Next
          </PageLink>
        </span>
      </div>
    </>
  );
}

function PageLink({
  page,
  disabled,
  children,
}: {
  page: number;
  disabled: boolean;
  children: React.ReactNode;
}) {
  if (disabled) {
    return <span className="page-nav disabled">{children}</span>;
  }
  return (
    <Link href={`?page=${page}`} className="page-nav">
      {children}
    </Link>
  );
}

function truncate(text: string | null, max: number): string {
  if (!text) return '—';
  if (text.length <= max) return text;
  return text.slice(0, max) + '…';
}

function formatTime(iso: string): string {
  return iso.slice(0, 19).replace('T', ' ');
}
