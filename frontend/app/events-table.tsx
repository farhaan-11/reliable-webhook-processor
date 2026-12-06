'use client';

import { Fragment, useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

type EventRow = {
  eventId: string;
  type: string;
  state: 'pending' | 'processing' | 'succeeded' | 'permanently_failed';
  attemptCount: number;
  maxAttempts: number;
  lastError: string | null;
  createdAt: string;
};

type Attempt = {
  attemptNumber: number;
  workerId: string;
  startedAt: string;
  finishedAt: string | null;
  result: 'success' | 'failure' | null;
  error: string | null;
};

type AttemptsState = Attempt[] | 'loading' | 'error';

const PAGE_SIZE = 20;

export function EventsTable({
  events,
  total,
  page,
}: {
  events: EventRow[];
  total: number;
  page: number;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [attemptsMap, setAttemptsMap] = useState<Record<string, AttemptsState>>(
    {},
  );
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();

  // Steps: mark retrying, POST retry, refresh table inside the transition.
  // The transition keeps isPending=true through the server re-render so
  // the button stays "Retrying..." right until the new state paints.
  function handleRetry(eventId: string) {
    setRetrying((prev) => new Set(prev).add(eventId));
    startTransition(async () => {
      try {
        const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/retry`, {
          method: 'POST',
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as
            | { message?: string }
            | null;
          alert(`Retry failed: ${body?.message ?? `status ${res.status}`}`);
          return;
        }
        router.refresh();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error';
        alert(`Retry failed: ${msg}`);
      }
    });
  }

  // I clear the retrying marker once the transition completes so the
  // button stops showing "Retrying..." only after the row has repainted.
  useEffect(() => {
    if (!isPending && retrying.size > 0) {
      setRetrying(new Set());
    }
  }, [isPending, retrying]);

  async function loadAttempts(eventId: string) {
    try {
      const res = await fetch(
        `/api/events/${encodeURIComponent(eventId)}/attempts`,
      );
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data: Attempt[] = await res.json();
      setAttemptsMap((prev) => ({ ...prev, [eventId]: data }));
    } catch {
      setAttemptsMap((prev) => ({ ...prev, [eventId]: 'error' }));
    }
  }

  // When the table gets fresh rows (Refresh, Retry), I reload every open
  // attempts panel too, so it never shows older history than its row.
  useEffect(() => {
    for (const e of events) {
      if (expanded.has(e.eventId)) loadAttempts(e.eventId);
    }
  }, [events]);

  // Steps: open -> fetch; close -> just collapse.
  function toggle(eventId: string) {
    const isOpen = expanded.has(eventId);
    if (isOpen) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(eventId);
        return next;
      });
      return;
    }

    setExpanded((prev) => new Set(prev).add(eventId));
    setAttemptsMap((prev) => ({ ...prev, [eventId]: 'loading' }));
    loadAttempts(eventId);
  }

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
          {events.map((e) => {
            const isOpen = expanded.has(e.eventId);
            return (
              <Fragment key={e.eventId}>
                <tr>
                  <td>
                    <button
                      className="chevron"
                      aria-label={isOpen ? 'Collapse' : 'Expand'}
                      onClick={() => toggle(e.eventId)}
                    >
                      {isOpen ? '▼' : '▶'}
                    </button>
                    {e.eventId}
                  </td>
                  <td className="type-cell">{e.type}</td>
                  <td>
                    <span className={`badge badge-${e.state}`}>{e.state}</span>
                  </td>
                  <td>
                    {e.attemptCount} / {e.maxAttempts}
                  </td>
                  <td className="last-error">
                    {truncate(e.lastError, 60)}
                  </td>
                  <td>{formatTime(e.createdAt)}</td>
                  <td>
                    <button
                      disabled={
                        e.state !== 'permanently_failed' ||
                        retrying.has(e.eventId)
                      }
                      className="retry-btn"
                      onClick={() => handleRetry(e.eventId)}
                    >
                      {retrying.has(e.eventId) ? 'Retrying…' : 'Retry'}
                    </button>
                  </td>
                </tr>
                {isOpen && (
                  <tr className="attempts-row">
                    <td colSpan={7}>
                      <AttemptsPanel state={attemptsMap[e.eventId]} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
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

function AttemptsPanel({ state }: { state: AttemptsState | undefined }) {
  if (state === 'loading' || state === undefined) {
    return <p className="attempts-status">Loading attempts…</p>;
  }
  if (state === 'error') {
    return <p className="attempts-status error">Failed to load attempts.</p>;
  }
  if (state.length === 0) {
    return <p className="attempts-status">No attempts yet.</p>;
  }
  return (
    <div className="attempts-scroll">
      <table className="attempts">
        <thead>
          <tr>
            <th>#</th>
            <th>Worker</th>
            <th>Started</th>
            <th>Duration</th>
            <th>Result</th>
            <th>Error</th>
          </tr>
        </thead>
        <tbody>
          {state.map((a) => (
            <tr key={a.attemptNumber}>
              <td>{a.attemptNumber}</td>
              <td>{a.workerId}</td>
              <td>{formatTime(a.startedAt)}</td>
              <td>{formatDuration(a.startedAt, a.finishedAt)}</td>
              <td>
                {a.result ? (
                  <span className={`badge badge-${a.result}`}>{a.result}</span>
                ) : (
                  '—'
                )}
              </td>
              <td className="attempt-error">{a.error ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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

function formatDuration(
  startedAt: string,
  finishedAt: string | null,
): string {
  if (!finishedAt) return '—';
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime();
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
