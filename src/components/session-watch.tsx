"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Semua tab berbagi satu cookie login. Bila akun diganti atau keluar di tab lain, tab ini
 * memuat ulang saat dilihat kembali, supaya tidak menampilkan halaman akun sebelumnya.
 */
const AUTH_PAGES = /^\/(login|register|verify-email|reset-password|forgot-password)/;

export function SessionWatch() {
  const path = usePathname();
  const known = useRef<{ uid: string | null } | null>(null);
  const previous = useRef(path);

  useEffect(() => {
    // Berpindah dari halaman login/daftar = akun berubah di tab ini sendiri: catat ulang, jangan muat ulang.
    if (AUTH_PAGES.test(previous.current)) known.current = null;
    previous.current = path;
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/session", { cache: "no-store" });
        if (!res.ok || stopped) return;
        const { uid } = (await res.json()) as { uid: string | null };
        if (!known.current) known.current = { uid };
        else if (known.current.uid !== uid) window.location.reload();
      } catch {
        // offline: coba lagi saat tab difokuskan berikutnya
      }
    };
    void check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [path]);

  return null;
}
