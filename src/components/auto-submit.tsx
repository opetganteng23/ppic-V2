"use client";

import { useEffect, useRef } from "react";

/** Taruh di dalam <form> GET: dropdown, tanggal, dan checkbox langsung menyaring tanpa klik tombol. */
export function AutoSubmit() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement;
      if (t.tagName === "SELECT" || t.type === "date" || t.type === "checkbox") form.requestSubmit();
    };
    form.addEventListener("change", onChange);
    return () => form.removeEventListener("change", onChange);
  }, []);
  return <span ref={ref} hidden />;
}
