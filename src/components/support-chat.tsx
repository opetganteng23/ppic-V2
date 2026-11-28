"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export type ChatItem = { id: string; fromStaff: boolean; author: string; body: string; createdAt: string };
type Viewer = "user" | "staff";

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

export function MessageList({ items, viewer, empty }: { items: ChatItem[]; viewer: Viewer; empty?: string }) {
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [items.length]);
  if (!items.length) return <p className="p-3 text-sm text-slate-500">{empty ?? "Belum ada pesan."}</p>;
  return (
    <div className="space-y-2 p-3 text-sm">
      {items.map((m) => {
        const mine = viewer === "staff" ? m.fromStaff : !m.fromStaff;
        return (
          <div key={m.id} className={mine ? "ml-10" : "mr-10"}>
            <div className={`whitespace-pre-wrap rounded-lg p-2 ${mine ? "bg-brand-50 dark:bg-brand-950" : "bg-slate-100 dark:bg-slate-800"}`}>{m.body}</div>
            <div className={`mt-0.5 text-[11px] text-slate-500 ${mine ? "text-right" : ""}`}>{m.author} · {fmt(m.createdAt)}</div>
          </div>
        );
      })}
      <div ref={bottom} />
    </div>
  );
}

/**
 * Percakapan dengan polling ringan (tanpa websocket, cocok untuk Vercel).
 * endpoint: GET mengembalikan {items}, POST menerima {message, token?}.
 */
export function Conversation({ endpoint, viewer, token, className, empty, onReady }: { endpoint: string; viewer: Viewer; token?: string; className?: string; empty?: string; onReady?: (d: { mode?: string; name?: string; items: ChatItem[] }) => void }) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const readyRef = useRef(onReady);
  useEffect(() => { readyRef.current = onReady; });

  const load = useCallback(async () => {
    try {
      const r = await fetch(endpoint, { headers: token ? { "x-chat-token": token } : {}, cache: "no-store" });
      const d = await r.json();
      if (d.ok) {
        setItems(d.items ?? []);
        readyRef.current?.(d);
      }
    } catch {}
  }, [endpoint, token]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 6000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true);
    setErr("");
    try {
      const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, token }) });
      const d = await r.json();
      if (!d.ok) setErr(d.error ?? "Gagal mengirim");
      else { setText(""); await load(); }
    } catch {
      setErr("Koneksi gagal");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`flex min-h-0 flex-col ${className ?? ""}`}>
      <div className="min-h-0 flex-1 overflow-y-auto"><MessageList items={items} viewer={viewer} empty={empty} /></div>
      {err && <p className="px-3 text-xs text-red-600">{err}</p>}
      <form onSubmit={send} className="flex gap-2 border-t border-slate-200 p-2 dark:border-slate-700">
        <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} rows={2} maxLength={2000} placeholder="Tulis pesan… (Enter untuk kirim)" className="flex-1 resize-none rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800" />
        <button disabled={busy} className="rounded-md bg-brand-700 px-3 text-sm text-white disabled:opacity-50">Kirim</button>
      </form>
    </div>
  );
}
