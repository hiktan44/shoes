"use client";
// Akıllı Arama paneli: kullanıcının kendi üretimleri içinde doğal dille / fotoğrafla arama ve
// "Benzerleri". Sunucuda özellik kapalıysa (anahtar yok) hiçbir şey çizmez.
import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';

type Hit = { id: string; result_url: string; mode: string; vibe: string | null; shoe_type: string | null; score: number | null };
type SearchResponse = { results?: Hit[]; fallback?: boolean; message?: string; error?: string };

const ALLOWED = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_BYTES = 8 * 1024 * 1024;

/** Tarayıcıda uzun kenarı 1024 px'e küçültüp JPEG data URI döner (yükleme hızı ve maliyet). */
async function toQueryImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Tiles({ items, onOpen, onSimilar, t }: {
  items: Hit[];
  onOpen: (url: string) => void;
  onSimilar?: (h: Hit) => void;
  t: ReturnType<typeof useT>['t'];
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map(h => (
        <div key={h.id} className="relative group aspect-square rounded-md overflow-hidden border border-zinc-800 bg-zinc-950">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={h.result_url}
            alt={h.shoe_type || h.vibe || 'Üretim'}
            loading="lazy"
            className="w-full h-full object-cover cursor-pointer hover:opacity-80 transition"
            onClick={() => onOpen(h.result_url)}
            title={t('semantic.open')}
          />
          {onSimilar && (
            <button
              type="button"
              onClick={() => onSimilar(h)}
              className="absolute bottom-1 left-1 right-1 py-0.5 rounded bg-black/70 text-[10px] text-indigo-200 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition hover:bg-indigo-600/80 hover:text-white"
            >
              {t('semantic.similar')}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export default function SemanticSearchPanel({ currentResultUrl, onOpen }: {
  currentResultUrl: string | null;
  onOpen: (url: string) => void;
}) {
  const { t } = useT();
  const [enabled, setEnabled] = useState(false);
  const [query, setQuery] = useState('');
  const [photo, setPhoto] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [results, setResults] = useState<Hit[] | null>(null);
  const [similarOf, setSimilarOf] = useState<Hit | null>(null);
  const [dragOver, setDragOver] = useState(false);
  // Mevcut sonuç için benzerler: hangi URL için yüklendiği ile birlikte tutulur (URL değişince gizlenir).
  const [current, setCurrent] = useState<{ url: string; loading: boolean; items: Hit[] | null; error: string | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/semantic/status')
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive) setEnabled(Boolean(d?.enabled)); })
      .catch(() => { if (alive) setEnabled(false); });
    return () => { alive = false; };
  }, []);

  if (!enabled) return null;

  const call = async (body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: SearchResponse }> => {
    const r = await fetch('/api/semantic/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await r.json().catch(() => ({}))) as SearchResponse;
    return { ok: r.ok, status: r.status, data };
  };

  const runSearch = async (q: string, img: string | null) => {
    if (!q.trim() && !img) return;
    setLoading(true); setError(null); setNotice(null); setSimilarOf(null);
    try {
      const { ok, data } = await call({ query: q.trim() || undefined, imageBase64: img || undefined, limit: 24 });
      if (!ok) throw new Error(data.error || t('semantic.error'));
      setResults(data.results || []);
      if (data.fallback) setNotice(data.message || t('semantic.fallback'));
    } catch (e) {
      setResults(null);
      setError((e as Error).message || t('semantic.error'));
    } finally {
      setLoading(false);
    }
  };

  const runSimilar = async (h: Hit) => {
    setLoading(true); setError(null); setNotice(null); setSimilarOf(h);
    try {
      const r = await fetch(`/api/semantic/similar/${encodeURIComponent(h.id)}?limit=12`);
      const data = (await r.json().catch(() => ({}))) as SearchResponse;
      if (!r.ok) throw new Error(data.error || t('semantic.error'));
      setResults(data.results || []);
    } catch (e) {
      setResults(null);
      setError((e as Error).message || t('semantic.error'));
    } finally {
      setLoading(false);
    }
  };

  const runCurrent = async (url: string) => {
    setCurrent({ url, loading: true, items: null, error: null });
    try {
      const { ok, status, data } = await call({ imageUrl: url, limit: 9 });
      if (!ok) throw new Error(status === 400 ? t('semantic.notSavedYet') : data.error || t('semantic.error'));
      setCurrent({ url, loading: false, items: data.results || [], error: null });
    } catch (e) {
      setCurrent({ url, loading: false, items: null, error: (e as Error).message || t('semantic.error') });
    }
  };

  const pickFile = async (file: File | undefined | null) => {
    if (!file) return;
    if (!ALLOWED.includes(file.type) || file.size > MAX_BYTES) { setError(t('semantic.badFile')); return; }
    try {
      const img = await toQueryImage(file);
      setPhoto(img);
      await runSearch(query, img);
    } catch {
      setError(t('semantic.badFile'));
    }
  };

  const showCurrent = currentResultUrl && /^https?:\/\//.test(currentResultUrl);
  const cur = current && current.url === currentResultUrl ? current : null;

  return (
    <div
      className={`bg-zinc-900/50 border rounded-2xl p-4 transition ${dragOver ? 'border-indigo-500/70 bg-indigo-500/5' : 'border-zinc-800/80'}`}
      onDragOver={e => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={e => { e.preventDefault(); setDragOver(false); void pickFile(e.dataTransfer.files?.[0]); }}
    >
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-medium text-zinc-300 flex items-center gap-2">
          <svg className="w-4 h-4 text-indigo-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-5.2-5.2M10.5 18a7.5 7.5 0 100-15 7.5 7.5 0 000 15z" /></svg>
          {t('semantic.title')}
        </h3>
        {results && !loading && <span className="text-xs text-zinc-500">{t('semantic.results', { n: results.length })}</span>}
      </div>
      <p className="text-[11px] text-zinc-500 mb-3">{t('semantic.hint')}</p>

      <form
        onSubmit={e => { e.preventDefault(); void runSearch(query, photo); }}
        className="flex items-center gap-1.5"
      >
        <input
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={t('semantic.placeholder')}
          maxLength={300}
          className="flex-1 min-w-0 bg-zinc-800/50 border border-zinc-700 text-sm text-zinc-200 placeholder:text-zinc-500 rounded-lg px-3 py-2 outline-none focus:border-indigo-500 transition"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="shrink-0 w-9 h-9 rounded-lg border border-zinc-700 bg-zinc-800/50 text-zinc-300 hover:text-white hover:border-indigo-500 flex items-center justify-center transition"
          title={t('semantic.photo')}
          aria-label={t('semantic.photo')}
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.66-.9l.82-1.2A2 2 0 0110.07 4h3.86a2 2 0 011.66.9l.82 1.2a2 2 0 001.66.9H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
        </button>
        <button
          type="submit"
          disabled={loading || (!query.trim() && !photo)}
          className="shrink-0 px-3 h-9 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-800 disabled:text-zinc-600 text-white text-xs font-semibold transition"
        >
          {t('semantic.search')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={e => { void pickFile(e.target.files?.[0]); e.target.value = ''; }}
        />
      </form>

      {photo ? (
        <div className="mt-2 flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo} alt={t('semantic.photo')} className="w-10 h-10 rounded-md object-cover border border-zinc-700" />
          <button type="button" onClick={() => setPhoto(null)} className="text-[11px] text-zinc-400 hover:text-white">
            × {t('semantic.clearPhoto')}
          </button>
        </div>
      ) : (
        <p className="mt-2 text-[10px] text-zinc-600 hidden sm:block">{t('semantic.dropHint')}</p>
      )}

      {(loading || results || error) && (
        <div className="mt-3 pt-3 border-t border-zinc-800/80">
          {similarOf && !loading && (
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-zinc-400">{t('semantic.similarTitle')}</span>
              <button type="button" onClick={() => { setSimilarOf(null); void runSearch(query, photo); }} className="text-[11px] text-indigo-300 hover:text-white">
                ← {t('semantic.back')}
              </button>
            </div>
          )}
          {loading && (
            <div className="grid grid-cols-3 gap-2" aria-live="polite" aria-label={t('semantic.loading')}>
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="aspect-square rounded-md bg-zinc-800/60 animate-pulse" />
              ))}
            </div>
          )}
          {!loading && error && <div className="text-xs text-red-400">{error}</div>}
          {!loading && notice && <div className="text-[11px] text-amber-300/90 mb-2">{notice}</div>}
          {!loading && results && results.length === 0 && !error && (
            <div className="text-xs text-zinc-500 py-2">{t('semantic.empty')}</div>
          )}
          {!loading && results && results.length > 0 && (
            <div className="max-h-72 overflow-y-auto custom-scrollbar pr-1">
              <Tiles items={results} onOpen={onOpen} onSimilar={runSimilar} t={t} />
            </div>
          )}
        </div>
      )}

      {showCurrent && (
        <div className="mt-3 pt-3 border-t border-zinc-800/80">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs text-zinc-400">{t('semantic.currentTitle')}</span>
            {!cur?.loading && (
              <button
                type="button"
                onClick={() => void runCurrent(currentResultUrl as string)}
                className="shrink-0 px-2.5 py-1 rounded-md bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 hover:bg-indigo-500/25 text-[11px] font-medium transition"
              >
                {t('semantic.showSimilar')}
              </button>
            )}
          </div>
          {cur?.loading && (
            <div className="grid grid-cols-3 gap-2">
              {Array.from({ length: 3 }).map((_, i) => <div key={i} className="aspect-square rounded-md bg-zinc-800/60 animate-pulse" />)}
            </div>
          )}
          {cur?.error && <div className="text-xs text-red-400">{cur.error}</div>}
          {cur?.items && cur.items.length === 0 && <div className="text-xs text-zinc-500">{t('semantic.empty')}</div>}
          {cur?.items && cur.items.length > 0 && <Tiles items={cur.items} onOpen={onOpen} onSimilar={runSimilar} t={t} />}
        </div>
      )}
    </div>
  );
}
