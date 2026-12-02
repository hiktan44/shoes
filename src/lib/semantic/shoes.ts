/**
 * ShoesFasheone için anlamsal arama adaptörü.
 *
 * Uygulamada ürün kataloğu yok: kullanıcılar kendi ayakkabı fotoğraflarını yükleyip üretim yapar
 * ve sonuçlar `public.generations` tablosunda kullanıcıya özel saklanır. Bu yüzden arama alanı,
 * kullanıcının KENDİ üretimleridir (owner_id = user_id; başka kullanıcının kaydı asla dönmez).
 *
 * Veritabanı erişimi mevcut admin kanalıyla aynıdır: Supabase `/pg/query` + servis rolü.
 */
import { semanticModel } from './embeddings';
import { SemanticEngine, type SemanticAdapter, type SemanticDoc, type SemanticFilters } from './engine';
import { type Exec, lit } from './store';

export type ShoesHit = {
  id: string;
  result_url: string;
  mode: string;
  vibe: string | null;
  shoe_type: string | null;
  created_at: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = new Set(['foto', 'tasarim', 'rotush']);

const MODE_LABEL: Record<string, string> = {
  foto: 'Stüdyo / ürün fotoğrafı',
  tasarim: 'Sıfırdan ayakkabı tasarımı',
  rotush: 'Hedefli rötuş',
};
const VIBE_LABEL: Record<string, string> = {
  Stüdyo: 'Marketplace stüdyo, saf beyaz fon',
  Albüm: 'Albüm / editoryal kolaj',
  Sokak: 'Sokak stili, ıslak asfalt, neon',
  Oturma: 'Oturan model, ayaklar yerde',
  Ayakta: 'Ayakta model, belden aşağı',
  Lüks: 'Premium lüks, mermer zemin, yumuşak ışık',
  Rötuş: 'Rötuş',
};
const SHOE_LABEL: Record<string, string> = {
  'Genel Ayakkabı': 'Ayakkabı',
  Sneaker: 'Spor ayakkabı (sneaker)',
  Boots: 'Bot / çizme (boots)',
  Heels: 'Topuklu ayakkabı (heels)',
  Loafers: 'Loafer / makosen',
  Sandals: 'Sandalet',
  'Kids Shoes': 'Çocuk ayakkabısı',
};

type GenRow = {
  id: string;
  owner: string;
  result_url: string | null;
  mode: string | null;
  vibe: string | null;
  shoe_type: string | null;
  prompt: string | null;
};

export function shoesDocText(g: Omit<GenRow, 'id' | 'owner' | 'result_url'>): string {
  const parts = ['Ayakkabı görseli (Fasheone Shoes üretimi).'];
  if (g.mode) parts.push(`Üretim türü: ${MODE_LABEL[g.mode] || g.mode}.`);
  if (g.vibe) parts.push(`Sahne / poz: ${VIBE_LABEL[g.vibe] || g.vibe}.`);
  if (g.shoe_type) parts.push(`Ayakkabı tipi: ${SHOE_LABEL[g.shoe_type] || g.shoe_type}.`);
  if (g.prompt) parts.push(`Açıklama: ${g.prompt.replace(/\s+/g, ' ').trim().slice(0, 1500)}`);
  return parts.join(' ');
}

function toDoc(r: GenRow): SemanticDoc {
  return {
    id: String(r.id),
    ownerId: String(r.owner),
    imageUrl: r.result_url || null,
    text: shoesDocText(r),
    meta: { mode: r.mode, vibe: r.vibe, shoe_type: r.shoe_type },
  };
}

function uuidList(ids: string[]): string {
  return ids.filter((x) => UUID_RE.test(x)).map((x) => `${lit(x)}::uuid`).join(', ');
}

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function filterSql(filters: SemanticFilters): string {
  return filters.mode && MODES.has(filters.mode) ? ` and mode = ${lit(filters.mode)}` : '';
}

const GEN_COLS = `id::text as id, user_id::text as owner, result_url, mode, vibe, shoe_type, prompt`;
const HIT_COLS = `id::text as id, result_url, mode, vibe, shoe_type, created_at`;

export function allowedImageHosts(): string[] {
  const hosts = [
    'kieai.redpandaai.co',
    '*.redpandaai.co',
    '*.kie.ai',
    '*.aiquickdraw.com',
    '*.amazonaws.com',
    'images.unsplash.com',
  ];
  try {
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) hosts.push(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname);
  } catch {
    /* geçersiz URL: yok say */
  }
  for (const h of (process.env.SEMANTIC_IMAGE_HOSTS || '').split(',')) if (h.trim()) hosts.push(h.trim());
  return hosts;
}

export function createShoesAdapter(exec: Exec, log?: (m: string, e?: unknown) => void): SemanticAdapter<ShoesHit> {
  return {
    exec,
    entityType: 'generation',
    log,
    extraEnabled: () => Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.NEXT_PUBLIC_SUPABASE_URL),
    allowedImageHosts,
    async loadDocs(ids) {
      const list = uuidList(ids);
      if (!list) return [];
      const rows = (await exec(`select ${GEN_COLS} from public.generations where id in (${list})`)) as GenRow[];
      return rows.map(toDoc);
    },
    async pendingDocs(limit) {
      const rows = (await exec(`select g.id::text as id, g.user_id::text as owner, g.result_url,
          g.mode, g.vibe, g.shoe_type, g.prompt
        from public.generations g
        where not exists (
          select 1 from semantic_embeddings s
          where s.entity_type = 'generation' and s.entity_id = g.id::text
            and s.modality = 'text' and s.model = ${lit(semanticModel())}
        )
        order by g.created_at desc
        limit ${Math.max(1, Math.min(64, Math.trunc(limit)))}`)) as GenRow[];
      return rows.map(toDoc);
    },
    async totalCount() {
      const rows = await exec(`select count(*)::int as n from public.generations`);
      return Number(rows[0]?.n || 0);
    },
    async display(ownerId, ids, filters) {
      const list = uuidList(ids);
      if (!list || !UUID_RE.test(ownerId)) return [];
      return (await exec(`select ${HIT_COLS} from public.generations
        where user_id = ${lit(ownerId)}::uuid and id in (${list})${filterSql(filters)}`)) as ShoesHit[];
    },
    async classicSearch(ownerId, q, filters, limit) {
      if (!UUID_RE.test(ownerId)) return [];
      const words = q.split(/\s+/).map((w) => w.trim()).filter((w) => w.length >= 2).slice(0, 8);
      if (!words.length) return [];
      const hay = `concat_ws(' ', prompt, vibe, shoe_type, mode,
        case mode when 'foto' then 'stüdyo fotoğraf' when 'tasarim' then 'tasarım' when 'rotush' then 'rötuş' end)`;
      const conds = words.map((w) => `${hay} ilike ${lit(`%${likeEscape(w)}%`)} escape '\\'`).join(' and ');
      return (await exec(`select ${HIT_COLS} from public.generations
        where user_id = ${lit(ownerId)}::uuid and (${conds})${filterSql(filters)}
        order by created_at desc limit ${Math.max(1, Math.min(60, Math.trunc(limit)))}`)) as ShoesHit[];
    },
    async findOwnIdByUrl(ownerId, url) {
      if (!UUID_RE.test(ownerId) || !url || url.length > 4096) return null;
      const rows = await exec(`select id::text as id from public.generations
        where user_id = ${lit(ownerId)}::uuid and result_url = ${lit(url)}
        order by created_at desc limit 1`);
      return rows[0]?.id ? String(rows[0].id) : null;
    },
    existsSql: (e) => `select 1 from public.generations g where g.id::text = ${e}`,
  };
}

/** Supabase /pg/query kanalı (admin paneliyle aynı). */
async function pgExec(sql: string) {
  const { pgQuery } = await import('@/lib/admin');
  return pgQuery<Record<string, unknown>[]>(sql);
}

type G = typeof globalThis & { __shoesSemantic?: SemanticEngine<ShoesHit> };

/** Süreç başına tek motor (rota paketleri ve instrumentation aynı örneği paylaşır). */
export function getShoesSemantic(): SemanticEngine<ShoesHit> {
  const g = globalThis as G;
  if (!g.__shoesSemantic) {
    g.__shoesSemantic = new SemanticEngine<ShoesHit>(
      createShoesAdapter(pgExec, (m, e) => console.warn(`[semantic] ${m}`, e ?? '')),
    );
  }
  return g.__shoesSemantic;
}

export { UUID_RE };
