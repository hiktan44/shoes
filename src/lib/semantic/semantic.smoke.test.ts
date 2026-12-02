// GERÇEK embedding çağrılı duman testi. Yalnız EMBEDDING_API_KEY tanımlıysa çalışır (CI'da atlanır).
// Çalıştırma: EMBEDDING_* değişkenleri ortamdayken `npx vitest run src/lib/semantic/semantic.smoke.test.ts`
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import sharp from 'sharp';
import { cosine, embed } from './embeddings';
import { SemanticEngine } from './engine';
import { lit } from './store';
import { createShoesAdapter, type ShoesHit } from './shoes';

const USER = '11111111-1111-4111-8111-111111111111';
const solid = async (c: string) =>
  `data:image/png;base64,${(await sharp({ create: { width: 256, height: 256, channels: 3, background: c } }).png().toBuffer()).toString('base64')}`;

describe.skipIf(!process.env.EMBEDDING_API_KEY)('gerçek Gemini Embedding 2 duman testi', { timeout: 120_000 }, () => {
  it('metin ve görsel aynı uzayda, 768 boyut, normalize', async () => {
    const [a, b, c, img] = await embed(['beyaz spor ayakkabı', 'beyaz sneaker', 'sanayi dikiş makinesi', await solid('#ffffff')]);
    expect(a).toHaveLength(768);
    expect(cosine(a, a)).toBeCloseTo(1, 3);
    expect(cosine(a, b)).toBeGreaterThan(cosine(a, c));
    expect(img).toHaveLength(768);
  });

  it('uçtan uca: doldurma + doğal dil + fotoğrafla arama (PGlite/pgvector)', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://sb.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service';
    const db = new PGlite({ extensions: { vector } });
    const exec = async (s: string) => (await db.query(s)).rows as Record<string, unknown>[];
    await exec(`create table public.generations (id uuid primary key default gen_random_uuid(), user_id uuid not null,
      result_url text not null, mode text not null default 'foto', vibe text, shoe_type text, prompt text,
      created_at timestamptz not null default now())`);
    const red = await solid('#cc0000');
    const data: [string, string, string, string][] = [
      ['redHeel', red, 'Heels', 'kırmızı rugan stiletto topuklu ayakkabı, gece davetine uygun'],
      ['whiteSneaker', await solid('#f5f5f5'), 'Sneaker', 'beyaz, kalın tabanlı, günlük kullanıma uygun rahat spor ayakkabı'],
      ['blackBoot', await solid('#111111'), 'Boots', 'siyah deri, bilek boy kışlık bot'],
    ];
    const ids: Record<string, string> = {};
    for (const [k, url, type, prompt] of data) {
      const r = await exec(`insert into public.generations (user_id, result_url, shoe_type, prompt)
        values (${lit(USER)}, ${lit(url)}, ${lit(type)}, ${lit(prompt)}) returning id::text as id`);
      ids[k] = String(r[0].id);
    }
    const engine = new SemanticEngine<ShoesHit>(createShoesAdapter(exec, () => {}));
    expect(await engine.runBackfill()).toBe(3);
    expect(engine.store.mode).toBe('pgvector');

    const t = await engine.search(USER, { query: 'günlük kullanım için rahat, beyaz, tabanı kalın spor ayakkabı' });
    console.log('metin sorgusu:', t.results.map((r) => `${r.shoe_type}:${r.score}`).join(' | '));
    expect(t.fallback).toBe(false);
    expect(t.results[0].id).toBe(ids.whiteSneaker);

    const p = await engine.search(USER, { imageBase64: red });
    console.log('foto sorgusu:', p.results.map((r) => `${r.shoe_type}:${r.score}`).join(' | '));
    expect(p.results[0].id).toBe(ids.redHeel);

    const s = await engine.similar(USER, ids.redHeel);
    expect(s.results.map((r) => r.id)).not.toContain(ids.redHeel);
  });
});
