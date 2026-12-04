'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';

const YT_ORIGIN = 'https://www.youtube-nocookie.com';
export const SHOES_TOUR_ID = 'dDquoRC9vkw';

export type TourChapter = { sn: number; saat: string; tr: string; en: string };

// Bölüm zaman damgaları ve başlıkları out/y-bolumler.json ile birebir senkronize edilir.
export const TOUR_CHAPTERS: TourChapter[] = [
  { sn: 0, saat: '0:00', tr: 'Giriş', en: 'Introduction' },
  { sn: 23, saat: '0:23', tr: 'Ana sayfa ve özellikler', en: 'Landing page & features' },
  { sn: 51, saat: '0:51', tr: 'Fiyatlandırma ve krediler', en: 'Pricing & credits' },
  { sn: 78, saat: '1:18', tr: 'Kayıt ve stüdyoya giriş', en: 'Sign up & studio entry' },
  { sn: 95, saat: '1:35', tr: 'Fotoğraf stüdyosu ve çoklu poz', en: 'Photo studio & multi-pose' },
  { sn: 126, saat: '2:06', tr: 'Yapay zeka tasarımı ve rötuş', en: 'AI design & retouch' },
  { sn: 154, saat: '2:34', tr: 'Toplu üretim ekranı', en: 'Batch generation' },
  { sn: 170, saat: '2:50', tr: 'Ürün analizi', en: 'Product analysis' },
  { sn: 188, saat: '3:08', tr: 'Yönetici paneli', en: 'Admin panel' },
  { sn: 217, saat: '3:37', tr: 'Mobil görünüm', en: 'Mobile view' },
  { sn: 245, saat: '4:05', tr: 'Yasal sayfalar ve iletişim', en: 'Legal pages & contact' },
  { sn: 259, saat: '4:19', tr: 'Kapanış', en: 'Closing' },
];

export const TOUR_TOTAL_DURATION = '4:30';

export default function OzellikTuru() {
  const { lang } = useT();
  const isEn = lang === 'en';

  const tvRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const readyRef = useRef(false);
  const playingRef = useRef(false);
  const currentTimeRef = useRef(-1);
  const playerStateRef = useRef(-1);
  const clickSeqRef = useRef(0);

  const [activeSn, setActiveSn] = useState<number | null>(null);
  const [embedSrc, setEmbedSrc] = useState(
    `${YT_ORIGIN}/embed/${SHOES_TOUR_ID}?rel=0&playsinline=1&enablejsapi=1`
  );
  const [iframeKey, setIframeKey] = useState(0);

  const sendCommand = (payload: Record<string, unknown>) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(JSON.stringify(payload), YT_ORIGIN);
    } catch {
      /* cross-origin frame henuz yuklenmemis olabilir */
    }
  };

  const listenHandshake = () => {
    sendCommand({ event: 'listening', id: 1, channel: 'widget' });
  };

  const rebuildFromSecond = (sn: number) => {
    readyRef.current = false;
    currentTimeRef.current = -1;
    playerStateRef.current = -1;
    setEmbedSrc(
      `${YT_ORIGIN}/embed/${SHOES_TOUR_ID}?rel=0&playsinline=1&enablejsapi=1&autoplay=1&start=${sn}`
    );
    setIframeKey((k) => k + 1);
  };

  const highlightForTime = (sec: number) => {
    let matched: number | null = null;
    for (const ch of TOUR_CHAPTERS) {
      if (ch.sn <= sec) matched = ch.sn;
    }
    if (matched === null) return;
    setActiveSn(matched);
    const listEl = listRef.current;
    const btnEl = listEl?.querySelector(`[data-sn="${matched}"]`) as HTMLElement | null;
    if (btnEl && listEl && listEl.scrollHeight > listEl.clientHeight) {
      const top = btnEl.offsetTop;
      const bottom = top + btnEl.offsetHeight;
      if (top < listEl.scrollTop || bottom > listEl.scrollTop + listEl.clientHeight) {
        listEl.scrollTop = Math.max(0, top - listEl.clientHeight / 3);
      }
    }
  };

  useEffect(() => {
    let attempts = 0;
    const timer = setInterval(() => {
      if (readyRef.current || ++attempts > 30) {
        clearInterval(timer);
      } else {
        listenHandshake();
      }
    }, 1000);

    const onMessage = (e: MessageEvent) => {
      if (e.origin !== YT_ORIGIN || e.source !== iframeRef.current?.contentWindow) return;
      let data: { event?: string; info?: { playerState?: number; currentTime?: number } } | null = null;
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (!data || !data.event) return;
      if (data.event === 'onReady') readyRef.current = true;
      const info = data.info;
      if (!info) return;
      if (typeof info.playerState === 'number') {
        playerStateRef.current = info.playerState;
        if (info.playerState === 1) playingRef.current = true;
      }
      if (typeof info.currentTime === 'number') {
        readyRef.current = true;
        currentTimeRef.current = info.currentTime;
        if (playingRef.current) highlightForTime(Math.floor(info.currentTime));
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      clearInterval(timer);
      window.removeEventListener('message', onMessage);
    };
  }, []);

  const handleChapterClick = (sn: number) => {
    const seq = ++clickSeqRef.current;
    playingRef.current = true;
    highlightForTime(sn);
    tvRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    if (!readyRef.current) {
      rebuildFromSecond(sn);
      return;
    }

    sendCommand({ event: 'command', func: 'seekTo', args: [sn, true] });
    sendCommand({ event: 'command', func: 'playVideo', args: [] });
    setTimeout(() => {
      if (seq !== clickSeqRef.current) return;
      const t = currentTimeRef.current;
      const st = playerStateRef.current;
      const ok = t >= sn - 1 && t < sn + 30 && (st === 1 || st === 3);
      if (!ok) rebuildFromSecond(sn);
    }, 2000);
  };

  return (
    <section id="ozellik-turu" className="max-w-6xl mx-auto px-5 py-16" aria-labelledby="ozellik-turu-baslik">
      <div className="max-w-3xl mb-9">
        <div className="text-xs font-bold tracking-widest uppercase text-indigo-600">
          {isEn ? 'Feature tour' : 'Özellik turu'}
        </div>
        <h2 id="ozellik-turu-baslik" className="mt-2.5 text-3xl md:text-4xl font-black tracking-tight text-zinc-900">
          {isEn ? 'All of Fasheone Shoes, step by step' : "Fasheone Shoes'un tamamı, adım adım"}
        </h2>
        <p className="mt-3 text-zinc-600 text-base md:text-lg leading-relaxed">
          {isEn
            ? 'Studio shoot, 8 ready model poses, AI shoe design, targeted brush retouch, batch catalog, product analysis and admin panel in real workflow order. Pick a chapter to jump directly.'
            : 'Stüdyo çekimi, çoklu poz kataloğu, yapay zeka ayakkabı tasarımı, fırçalı rötuş, toplu üretim, ürün analizi ve yönetici paneli tek tek gösteriliyor. Bir bölüm seçip doğrudan o konuya geçebilirsiniz.'}
        </p>
      </div>

      <div className="otv" data-otv="" data-id={SHOES_TOUR_ID}>
        <div className="otv-tv" ref={tvRef}>
          <div className="otv-tv-ust">
            <span className="otv-rozet">{isEn ? 'TOUR' : 'TANITIM'}</span>
            <span>{isEn ? 'Fasheone Shoes feature tour · all screens' : 'Fasheone Shoes özellik turu · tüm özellikler'}</span>
          </div>
          <div className="otv-ekran">
            <iframe
              key={iframeKey}
              ref={iframeRef}
              src={embedSrc}
              title={isEn ? 'Fasheone Shoes feature tour video (YouTube)' : 'Fasheone Shoes özellik turu videosu (YouTube)'}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              loading="lazy"
              onLoad={listenHandshake}
            />
          </div>
          <div className="otv-tv-alt">
            <span>{isEn ? 'Plays on YouTube · Turkish narration' : "Video YouTube'da oynar · Türkçe anlatım"}</span>
            <a
              className="otv-yt"
              href={`https://youtu.be/${SHOES_TOUR_ID}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {isEn ? 'Watch on YouTube' : "YouTube'da izle"} <span aria-hidden="true">↗</span>
            </a>
          </div>
        </div>

        <div className="otv-bolum">
          <h3 id="ozellik-turu-bolumler">
            {isEn ? 'Chapters' : 'Bölümler'}
            <small>
              {TOUR_CHAPTERS.length} {isEn ? 'chapters' : 'bölüm'} · {TOUR_TOTAL_DURATION}
            </small>
          </h3>
          <div className="otv-bolum-liste">
            <ol ref={listRef} aria-labelledby="ozellik-turu-bolumler">
              {TOUR_CHAPTERS.map((ch) => (
                <li key={ch.sn}>
                  <button
                    type="button"
                    data-sn={ch.sn}
                    aria-current={activeSn === ch.sn ? 'true' : undefined}
                    onClick={() => handleChapterClick(ch.sn)}
                  >
                    <span className="t">{ch.saat}</span>
                    <span>{isEn ? ch.en : ch.tr}</span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
