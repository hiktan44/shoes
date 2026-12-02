// Sunucu açılışında çalışır. Akıllı arama doldurma işçisini ~30 sn sonra arka planda başlatır;
// anahtar yoksa hiçbir şey yapmaz ve açılış asla embedding servisine bağımlı olmaz.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const { getShoesSemantic } = await import('./lib/semantic/shoes');
    getShoesSemantic().scheduleBackfill();
  } catch (e) {
    console.warn('[semantic] doldurma planlanamadı', (e as Error)?.message || e);
  }
}
