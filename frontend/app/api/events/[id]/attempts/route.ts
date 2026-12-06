// Proxy route: the browser can't reach backend-api:3000 directly,
// so I forward the request from this Next.js server to the backend.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const backendUrl = process.env.BACKEND_URL;

  const res = await fetch(
    `${backendUrl}/events/${encodeURIComponent(id)}/attempts`,
  );
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') ?? 'application/json',
    },
  });
}
