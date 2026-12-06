// Proxy POST to the backend's retry endpoint. The browser can't
// reach backend-api:3000 directly, so this Next.js route forwards.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const backendUrl = process.env.BACKEND_URL;

  const res = await fetch(`${backendUrl}/events/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
  });
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') ?? 'application/json',
    },
  });
}
