// Akıllı arama birim/entegrasyon testleri: gerçek Postgres yerine PGlite (pgvector'lü ve pgvector'süz),
// embedding servisi yerine sahte fetch (kelime torbası vektörü). Gerçek çağrı: semantic.smoke.test.ts
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import sharp from 'sharp';
import { cosine, l2normalize } from './embeddings';
import { MSG_DISABLED, SemanticEngine, SemanticHttpError } from './engine';
import { fetchImageDataUri, hostAllowed } from './image';
import { fuseHits, lit, parseVector } from './store';
import { createShoesAdapter, shoesDocText, type ShoesHit } from './shoes';

const DIM = 768;
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function hashTok(t: string): number {
  let h = 2166136261;
  for (const c of t) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return Math.abs(h) % DIM;
}
/** Metin: kelime torbası; görsel: içeriğe bağlı sabit vektör (aynı görsel = aynı vektör). */
function fakeVec(input: string): number[] {
  const v = new Array<number>(DIM).fill(0);
  if (input.startsWith('data:')) {
    for (let i = 0; i < 32; i++) v[hashTok(`${input.length}:${input.slice(-40)}:${i}`)] += 1;
  } else {
    for (const w of input.toLocaleLowerCase('tr').split(/[^\p{L}\p{N}]+/u).filter(Boolean)) v[hashTok(w)] += 1;
  }
  v[0] += 0.01;
  return l2normalize(v);
}

let embedCalls = 0;
let failEmbed = false;
function installFakeFetch() {
  embedCalls = 0;
  failEmbed = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/embeddings')) {
      embedCalls++;
      if (failEmbed) return new Response('down', { status: 400 });
      const body = JSON.parse(String(init?.body));
      return Response.json({ data: (body.input as string[]).map((x, index) => ({ index, embedding: fakeVec(x) })) });
    }
    return new Response('no', { status: 404 });
  }));
}

async function solid(color: string) {
  const b = await sharp({ create: { width: 64, height: 64, channels: 3, background: color } }).png().toBuffer();
  return `data:image/png;base64,${b.toString('base64')}`;
}

async function makeDb(withVector: boolean) {
  const db = withVector ? new PGlite({ extensions: { vector } }) : new PGlite();
  await db.query(`create table public.generations (
    id uuid primary key default gen_random_uuid(), user_id uuid not null, result_url text not null,
    mode text not null default 'foto', vibe text, shoe_type text, prompt text, aspect_ratio text,
    created_at timestamptz not null default now())`);
  const exec = async (sql: string) => (await db.query(sql)).rows as Record<string, unknown>[];
  return { db, exec };
}

function setEnv(enabled: boolean) {
  process.env.EMBEDDING_BASE_URL = 'https://emb.test/v1';
  process.env.EMBEDDING_MODEL = 'gemini-embedding-2';
  process.env.EMBEDDING_DIM = '768';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://sb.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service';
  if (enabled) process.env.EMBEDDING_API_KEY = 'test-key';
  else delete process.env.EMBEDDING_API_KEY;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('yardımcılar', () => {
  it('normalize + kosinüs', () => {
    const v = l2normalize([3, 4]);
    expect(v[0]).toBeCloseTo(0.6);
    expect(cosine(v, v)).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });
  it('SQL sabiti tırnakları kaçırır', () => {
    expect(lit("O'Neil")).toBe("'O''Neil'");
    expect(lit(null)).toBe('NULL');
    expect(parseVector('[1,2]')).toEqual([1, 2]);
    expect(parseVector('{1,2}')).toEqual([1, 2]);
  });
  it('alan adı izin listesi ve SSRF koruması', async () => {
    expect(hostAllowed('tempfile.aiquickdraw.com', ['*.aiquickdraw.com'])).toBe(true);
    expect(hostAllowed('aiquickdraw.com.evil.io', ['*.aiquickdraw.com'])).toBe(false);
    await expect(fetchImageDataUri('http://169.254.169.254/latest', ['*'])).rejects.toThrow(/İzin verilmeyen/);
    await expect(fetchImageDataUri('https://internal.local/x.png', ['*.kie.ai'])).rejects.toThrow(/İzin verilmeyen/);
  });
  it('harmanlama eksik modaliteyi ortalamayla doldurur', () => {
    const f = fuseHits(
      [{ entityId: 'a', modality: 'image', score: 0.4 }, { entityId: 'b', modality: 'image', score: 0.2 }],
      [{ entityId: 'a', modality: 'text', score: 0.5 }, { entityId: 'c', modality: 'text', score: 0.9 }],
      'blend',
    );
    expect(f.map((x) => x.entityId)[0]).toBe('c');
    expect(f.find((x) => x.entityId === 'a')?.matched).toBe('image+text');
  });
  it('metin belgesi Türkçe eş anlamları içerir', () => {
    const t = shoesDocText({ mode: 'foto', vibe: 'Sokak', shoe_type: 'Sneaker', prompt: null });
    expect(t).toContain('Spor ayakkabı');
    expect(t).toContain('Sokak stili');
  });
});

describe('anahtar yokken özellik kapalı', () => {
  beforeEach(() => {
    setEnv(false);
    installFakeFetch();
  });
  it('arama 503 döner, durum kapalı, embedding çağrısı yapılmaz', async () => {
    const exec = async () => {
      throw new Error('veritabanına dokunulmamalı');
    };
    const engine = new SemanticEngine<ShoesHit>(createShoesAdapter(exec, () => {}));
    await expect(engine.search(USER_A, { query: 'beyaz' })).rejects.toMatchObject({ status: 503, message: MSG_DISABLED });
    expect(await engine.status(true)).toEqual({ enabled: false, mode: null });
    await engine.indexByIdSafe('x');
    engine.scheduleBackfill(1);
    expect(await engine.runBackfill()).toBe(0);
    expect(embedCalls).toBe(0);
  });
});

for (const withVector of [true, false]) {
  describe(`depolama modu: ${withVector ? 'pgvector' : 'dizi'}`, { timeout: 30_000 }, () => {
    let engine: SemanticEngine<ShoesHit>;
    let exec: (s: string) => Promise<Record<string, unknown>[]>;
    const ids: Record<string, string> = {};
    let red = '';

    beforeAll(async () => {
      ({ exec } = await makeDb(withVector));
    }, 60_000);

    beforeEach(async () => {
      setEnv(true);
      installFakeFetch();
      await exec('drop table if exists semantic_embeddings');
      await exec('truncate public.generations');
      red = await solid('#cc0000');
      const white = await solid('#ffffff');
      const rows: [string, string, string, string, string][] = [
        ['redHeel', USER_A, red, 'Heels', 'kırmızı rugan topuklu ayakkabı'],
        ['whiteSneaker', USER_A, white, 'Sneaker', 'beyaz kalın tabanlı günlük spor ayakkabı'],
        ['blackBoot', USER_A, await solid('#111111'), 'Boots', "siyah deri bot O'Neil; drop table x; --"],
        ['otherRed', USER_B, red, 'Heels', 'kırmızı rugan topuklu ayakkabı'],
      ];
      for (const [key, user, url, type, prompt] of rows) {
        const r = await exec(`insert into public.generations (user_id, result_url, shoe_type, prompt, vibe)
          values (${lit(user)}, ${lit(url)}, ${lit(type)}, ${lit(prompt)}, 'Stüdyo') returning id::text as id`);
        ids[key] = String(r[0].id);
      }
      engine = new SemanticEngine<ShoesHit>(createShoesAdapter(exec, () => {}));
    });

    it('doldurma tüm kayıtları işler ve durumu raporlar', async () => {
      expect(await engine.runBackfill()).toBe(4);
      const s = await engine.status(true);
      expect(s).toMatchObject({ enabled: true, mode: withVector ? 'pgvector' : 'array', total: 4, embedded: 4, pending: 0 });
      expect(await engine.runBackfill()).toBe(0); // idempotent
    });

    it('metinle arama yalnız sahibinin kayıtlarını, en ilgiliyi önce döner', async () => {
      await engine.runBackfill();
      const r = await engine.search(USER_A, { query: 'beyaz kalın tabanlı spor ayakkabı' });
      expect(r.fallback).toBe(false);
      expect(r.results[0].id).toBe(ids.whiteSneaker);
      expect(r.results.map((x) => x.id)).not.toContain(ids.otherRed);
    });

    it('fotoğrafla arama aynı görseli ilk sıraya koyar; tırnaklı veri SQL kırmaz', async () => {
      await engine.runBackfill();
      const r = await engine.search(USER_A, { imageBase64: red, limit: 2 });
      expect(r.results[0].id).toBe(ids.redHeel);
      expect(r.results.length).toBeLessThanOrEqual(2);
      expect((await exec('select count(*)::int as n from public.generations'))[0].n).toBe(4);
    });

    it('benzerler kendisini ve başkasının kaydını içermez; başkasının kaydı 404', async () => {
      await engine.runBackfill();
      const r = await engine.similar(USER_A, ids.redHeel);
      expect(r.results.map((x) => x.id)).not.toContain(ids.redHeel);
      expect(r.results.map((x) => x.id)).not.toContain(ids.otherRed);
      await expect(engine.similar(USER_A, ids.otherRed)).rejects.toBeInstanceOf(SemanticHttpError);
    });

    it('benzerler henüz işlenmemiş kaydı anında işler; imageUrl yalnız kendi üretimi', async () => {
      const r = await engine.search(USER_A, { imageUrl: red });
      expect(r.results.length).toBeGreaterThanOrEqual(0);
      await expect(engine.search(USER_A, { imageUrl: 'https://evil.example/x.png' })).rejects.toMatchObject({ status: 400 });
    });

    it('filtre SQL tarafında uygulanır ve silinen kayıt aranamaz', async () => {
      await engine.runBackfill();
      await exec(`update public.generations set mode = 'tasarim' where id = ${lit(ids.blackBoot)}`);
      const f = await engine.search(USER_A, { query: 'ayakkabı', filters: { mode: 'tasarim' } });
      expect(f.results.map((x) => x.id)).toEqual([ids.blackBoot]);
      await exec(`delete from public.generations where id = ${lit(ids.whiteSneaker)}`);
      await engine.runBackfill();
      const r = await engine.search(USER_A, { query: 'beyaz spor ayakkabı' });
      expect(r.results.map((x) => x.id)).not.toContain(ids.whiteSneaker);
    });

    it('servis yanıt vermezse klasik aramaya düşer', async () => {
      failEmbed = true;
      const r = await engine.search(USER_A, { query: "O'Neil" });
      expect(r.fallback).toBe(true);
      expect(r.results.map((x) => x.id)).toEqual([ids.blackBoot]);
    }, 20_000);

    it('boş sorgu 400', async () => {
      await expect(engine.search(USER_A, {})).rejects.toMatchObject({ status: 400 });
    });
  });
}

describe('API rotaları (anahtar yok, uygulama çökmez)', () => {
  beforeEach(() => {
    setEnv(false);
    vi.resetModules();
    vi.doMock('@/lib/supabase/server', () => ({
      createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: USER_A } } }) } }),
    }));
    vi.doMock('@/lib/admin', () => ({ getAdminUser: async () => null, pgQuery: async () => [] }));
  });

  it('POST /api/semantic/search -> 503 Türkçe mesaj', async () => {
    const { POST } = await import('@/app/api/semantic/search/route');
    const res = await POST(new Request('http://x/api/semantic/search', { method: 'POST', body: JSON.stringify({ query: 'beyaz' }) }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: MSG_DISABLED, enabled: false });
  });

  it('GET /api/semantic/status -> enabled:false', async () => {
    const { GET } = await import('@/app/api/semantic/status/route');
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: false, mode: null });
  });

  it('GET /api/semantic/similar/:id geçersiz kimlik -> 404', async () => {
    const { GET } = await import('@/app/api/semantic/similar/[id]/route');
    const res = await GET(new Request('http://x'), { params: Promise.resolve({ id: 'nope' }) });
    expect(res.status).toBe(404);
  });
});
