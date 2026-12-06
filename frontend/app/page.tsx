import { RefreshButton } from './refresh-button';
import { EventsTable } from './events-table';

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
  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1);

  const backendUrl = process.env.BACKEND_URL;
  let data: EventsResponse | null = null;
  let errorMessage: string | null = null;
  try {
    const res = await fetch(
      `${backendUrl}/events?page=${page}&limit=${PAGE_SIZE}`,
    );
    if (!res.ok) throw new Error(`backend returned ${res.status}`);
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
        <EventsTable events={data.events} total={data.total} page={page} />
      ) : null}
    </main>
  );
}
