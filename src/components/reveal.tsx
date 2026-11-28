"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Animasi muncul saat elemen masuk layar (sekali).
 * Konten SELALU terlihat dari HTML server; hanya elemen yang masih di bawah layar saat
 * JavaScript siap yang "dipersenjatai" (disembunyikan) lalu dianimasikan ketika di-scroll.
 * Jadi konten tidak pernah menunggu JavaScript untuk tampil.
 */
export function Reveal({ children, delay = 0, className, as: Tag = "div" }: { children: ReactNode; delay?: number; className?: string; as?: "div" | "section" | "li" }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    // Sudah terlihat di layar → biarkan apa adanya (tanpa kedip).
    if (el.getBoundingClientRect().top < window.innerHeight) return;
    el.dataset.reveal = "armed";
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) {
            e.target.classList.add("is-visible");
            io.unobserve(e.target);
          }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag ref={ref as never} data-reveal="" className={className} style={{ ["--reveal-delay" as string]: `${delay}ms` }}>
      {children}
    </Tag>
  );
}
