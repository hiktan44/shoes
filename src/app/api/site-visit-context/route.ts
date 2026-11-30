// The product sees the existing session locally. The counter receives no credentials.
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' };
  const names = (request.headers.get('cookie') || '').split(';').map(pair => (pair.split('=', 1)[0] ?? '').trim());
  const signedIn = names.some(name => /^(?:sb-.+-auth-token(?:\.\d+)?|supabase-auth-token(?:\.\d+)?)$/.test(name));
  const guest = request.headers.get('host') === 'shoes.fasheone.com' &&
    request.headers.get('sec-fetch-site') === 'same-origin' &&
    !request.headers.has('authorization') && !signedIn;
  return new Response(null, { status: guest ? 204 : 403, headers });
}
