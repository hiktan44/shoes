import { NextResponse } from 'next/server';
import { getAdminUser } from '@/lib/admin';
import { getShoesSemantic } from '@/lib/semantic/shoes';

export const maxDuration = 26;
export const dynamic = 'force-dynamic';

// Herkese yalnız {enabled, mode}; yöneticiye doldurma ilerlemesi. Gizli bilgi döndürmez.
export async function GET() {
  const engine = getShoesSemantic();
  let admin = false;
  try {
    admin = Boolean(await getAdminUser());
  } catch {
    admin = false;
  }
  try {
    return NextResponse.json(await engine.status(admin), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ enabled: engine.enabled(), mode: null }, { headers: { 'Cache-Control': 'no-store' } });
  }
}
