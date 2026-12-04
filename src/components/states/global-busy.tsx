"use client";

import { useEffect, useRef, useState } from "react";
import { GlobeOverlay } from "./globe-loader";

/**
 * Umpan balik saat aplikasi bekerja akibat aksi pengguna (overlay globe untuk aksi, garis progres untuk navigasi):
 * - server action (simpan/setujui/upload/bayar/logout) = request ber-header `Next-Action`
 * - navigasi RSC (pindah halaman, filter/pencarian) yang dipicu klik/submit pengguna
 * - unduh file laporan/invoice (link ke /api/reports, /api/invoices, /api/company-invoices)
 * Refresh otomatis di latar (polling) dan prefetch tidak memicu overlay.
 * Overlay baru muncul setelah 250 ms supaya aksi yang cepat tidak berkedip.
 */
const DOWNLOAD_RE = /^\/api\/(reports|invoices|company-invoices)\b/;

function headerOf(init: RequestInit | undefined, input: RequestInfo | URL, name: string) {
  const h = init?.headers ?? (input instanceof Request ? input.headers : undefined);
  if (!h) return null;
  if (h instanceof Headers) return h.get(name);
  if (Array.isArray(h)) return h.find(([k]) => k.toLowerCase() === name)?.[1] ?? null;
  const rec = h as Record<string, string>;
  const k = Object.keys(rec).find((x) => x.toLowerCase() === name);
  return k ? rec[k] : null;
}

export function GlobalBusy() {
  const [busy, setBusy] = useState<null | { label: string; sub?: string }>(null);
  const [loadingNav, setLoadingNav] = useState(0);
  const inflight = useRef(0);
  const lastInteraction = useRef(0);
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const downloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const schedule = (label: string, sub?: string) => {
      if (showTimer.current) return;
      showTimer.current = setTimeout(() => setBusy({ label, sub }), 400);
    };
    const settle = () => {
      if (inflight.current > 0) return;
      if (showTimer.current) clearTimeout(showTimer.current);
      showTimer.current = null;
      setBusy(null);
    };

    const mark = () => (lastInteraction.current = Date.now());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") mark();
    };
    const onClick = (e: MouseEvent) => {
      mark();
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const url = new URL(a.href, location.href);
      if (url.origin === location.origin && DOWNLOAD_RE.test(url.pathname)) {
        // Selesainya unduhan tidak bisa dipantau; tampilkan sebentar lalu tutup sendiri.
        setBusy({ label: "Menyiapkan file…", sub: "Unduhan akan dimulai otomatis" });
        if (downloadTimer.current) clearTimeout(downloadTimer.current);
        downloadTimer.current = setTimeout(() => setBusy(null), 4000);
      }
    };
    window.addEventListener("pointerdown", mark, true);
    window.addEventListener("submit", mark, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("click", onClick);

    const origFetch = window.fetch;
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const isAction = !!headerOf(init, input, "next-action");
      const isNav = !!headerOf(init, input, "rsc") && !headerOf(init, input, "next-router-prefetch") && Date.now() - lastInteraction.current < 1500;
      if (!isAction && !isNav) return origFetch(input, init);
      if (!isAction) {
        // Pindah halaman / filter: hanya garis progres, halaman tetap bisa diklik.
        setLoadingNav((n) => n + 1);
        try {
          return await origFetch(input, init);
        } finally {
          setLoadingNav((n) => n - 1);
        }
      }
      inflight.current++;
      schedule("Memproses…", "Mohon tunggu, jangan tutup halaman");
      try {
        return await origFetch(input, init);
      } finally {
        inflight.current--;
        settle();
      }
    };

    return () => {
      window.fetch = origFetch;
      window.removeEventListener("pointerdown", mark, true);
      window.removeEventListener("submit", mark, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("click", onClick);
      if (showTimer.current) clearTimeout(showTimer.current);
      if (downloadTimer.current) clearTimeout(downloadTimer.current);
    };
  }, []);

  return (
    <>
      {loadingNav > 0 && <div role="progressbar" aria-label="Memuat" className="nav-progress" />}
      {busy && <GlobeOverlay label={busy.label} sub={busy.sub} />}
    </>
  );
}
