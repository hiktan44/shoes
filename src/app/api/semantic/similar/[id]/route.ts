import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { rateLimit } from '@/lib/rateLimit';
import { getShoesSemantic, UUID_RE } from '@/lib/semantic/shoes';
import { semanticErrorResponse } from '@/lib/semantic/http';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

// "Benzerlerini göster": bir üretime görsel/anlamca en yakın diğer üretimler (yalnız sahibinin).
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Giriş yapmanız gerekiyor' }, { status: 401 });

    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Kayıt bulunamadı' }, { status: 404 });

    const rl = rateLimit(`semantic:${user.id}`, 30, 60_000);
    if (!rl.ok) return NextResponse.json({ error: 'Çok fazla arama yaptınız, lütfen biraz bekleyin.' }, { status: 429 });

    const url = new URL(request.url);
    const result = await getShoesSemantic().similar(user.id, id, {
      limit: url.searchParams.get('limit') ?? undefined,
      filters: { mode: url.searchParams.get('mode') ?? undefined },
    });
    return NextResponse.json(result);
  } catch (e) {
    return semanticErrorResponse(e);
  }
}
