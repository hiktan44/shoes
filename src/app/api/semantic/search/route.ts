import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { rateLimit } from '@/lib/rateLimit';
import { getShoesSemantic } from '@/lib/semantic/shoes';
import { semanticErrorResponse } from '@/lib/semantic/http';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

// Akıllı arama: kullanıcının KENDİ üretimleri içinde metinle ve/veya fotoğrafla arama.
export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Giriş yapmanız gerekiyor' }, { status: 401 });

    const rl = rateLimit(`semantic:${user.id}`, 30, 60_000);
    if (!rl.ok) {
      return NextResponse.json(
        { error: 'Çok fazla arama yaptınız, lütfen biraz bekleyin.' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) } },
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return NextResponse.json({ error: 'Geçersiz istek' }, { status: 400 });
    const result = await getShoesSemantic().search(user.id, body);
    return NextResponse.json(result);
  } catch (e) {
    return semanticErrorResponse(e);
  }
}
