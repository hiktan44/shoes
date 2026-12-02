import { NextResponse } from 'next/server';
import { MSG_DISABLED, SemanticHttpError } from './engine';

/** Motor hatalarını Türkçe JSON yanıta çevirir; iç ayrıntı istemciye sızdırılmaz. */
export function semanticErrorResponse(e: unknown) {
  if (e instanceof SemanticHttpError) {
    const body = e.message === MSG_DISABLED ? { error: e.message, enabled: false } : { error: e.message };
    return NextResponse.json(body, { status: e.status });
  }
  console.warn('[semantic] beklenmeyen hata', (e as Error)?.message || e);
  return NextResponse.json({ error: 'Arama sırasında bir hata oluştu, lütfen tekrar deneyin.' }, { status: 500 });
}
