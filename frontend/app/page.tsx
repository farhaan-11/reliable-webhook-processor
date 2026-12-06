// I mark this route as blocking so the page waits for the live fetch
// instead of trying to prerender it. Simpler than Suspense for one page.
export const instant = false;

type EventsResponse = {
  events: unknown[];
  total: number;
  page: number;
  limit: number;
};

export default async function Page() {
  const backendUrl = process.env.BACKEND_URL;

  // I ask for only 1 row because I just need the total count here.
  try {
    const res = await fetch(`${backendUrl}/events?page=1&limit=1`);
    if (!res.ok) {
      throw new Error(`backend returned ${res.status}`);
    }
    const data: EventsResponse = await res.json();
    return (
      <main>
        <h1>Webhook events</h1>
        <p>Total events in DB: {data.total}</p>
      </main>
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error';
    return (
      <main>
        <h1>Webhook events</h1>
        <p>Backend not reachable: {message}</p>
      </main>
    );
  }
}
