"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Conversation } from "./support-chat";

type Msg = { role: "user" | "assistant"; content: string };
const BOT_KEY = "ppic_chat_session";
const GUEST_KEY = "ppic_support_token";
const HIDDEN = ["/admin", "/finance", "/instructor", "/report", "/user/chat"];

function store(key: string, value?: string) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {}
  return null;
}

function BotTab({ onOperator }: { onOperator: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: "assistant", content: "Halo! Saya asisten otomatis SAFE AI Flight Training & Assessment System PPI Curug. Tanyakan soal program, harga, dokumen, atau cara booking. Butuh manusia? Pilih tab Chat operator." },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const sid = useRef("");
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id = store(BOT_KEY);
    if (!id) { id = crypto.randomUUID().replace(/-/g, ""); store(BOT_KEY, id); }
    sid.current = id;
  }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [msgs]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setMsgs((m) => [...m, { role: "user", content: text }]);
    setBusy(true);
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: sid.current, message: text }) });
      const d = await r.json();
      setMsgs((m) => [...m, { role: "assistant", content: d.ok ? d.reply : (d.error ?? "Terjadi kesalahan.") }]);
    } catch {
      setMsgs((m) => [...m, { role: "assistant", content: "Koneksi gagal, coba lagi." }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-sm">
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-8 rounded-lg bg-brand-50 p-2 dark:bg-brand-950" : "mr-8 whitespace-pre-wrap rounded-lg bg-slate-100 p-2 dark:bg-slate-800"}>{m.content}</div>
        ))}
        {busy && <div className="mr-8 rounded-lg bg-slate-100 p-2 text-slate-500 dark:bg-slate-800">Mengetik…</div>}
        <div ref={bottom} />
      </div>
      <form onSubmit={send} className="flex gap-2 border-t border-slate-200 p-2 dark:border-slate-700">
        <input value={input} onChange={(e) => setInput(e.target.value)} maxLength={1000} placeholder="Tulis pertanyaan…" className="flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800" />
        <button disabled={busy} className="rounded-md bg-brand-700 px-3 text-sm text-white disabled:opacity-50">Kirim</button>
      </form>
      <p className="px-3 pb-2 text-[11px] text-slate-500">
        Jawaban otomatis oleh AI, bisa keliru. <button onClick={onOperator} className="underline">Chat operator</button>
      </p>
    </>
  );
}

function OperatorTab() {
  const [token, setToken] = useState<string | undefined>(undefined);
  const [mode, setMode] = useState<string>("");
  const [form, setForm] = useState({ name: "", email: "", message: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = store(GUEST_KEY) ?? undefined;
    fetch("/api/support", { headers: t ? { "x-chat-token": t } : {} })
      .then((r) => r.json())
      .then((d) => { setMode(d.mode ?? "guest"); if (t && d.mode === "guest" && d.name) setToken(t); });
  }, []);

  if (!mode) return <p className="p-3 text-sm text-slate-500">Memuat…</p>;
  if (mode === "staff") return <p className="p-3 text-sm">Anda login sebagai staf. Buka <Link href="/admin/chat" className="underline">dashboard chat</Link>.</p>;
  if (mode === "user")
    return (
      <>
        <Conversation endpoint="/api/support" viewer="user" className="flex-1" empty="Tulis pesan Anda, operator akan membalas di sini." />
        <p className="px-3 pb-2 text-[11px] text-slate-500">Riwayat lengkap ada di menu <Link href="/user/chat" className="underline">Chat</Link>.</p>
      </>
    );
  if (token) return <Conversation endpoint="/api/support" viewer="user" token={token} className="flex-1" />;

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/support", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(form) });
      const d = await r.json();
      if (!d.ok) setErr(d.error ?? "Gagal mengirim");
      else { store(GUEST_KEY, d.token); setToken(d.token); }
    } catch {
      setErr("Koneksi gagal");
    } finally {
      setBusy(false);
    }
  }
  const cls = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800";
  return (
    <form onSubmit={start} className="flex-1 space-y-2 overflow-y-auto p-3 text-sm">
      <p className="text-slate-600 dark:text-slate-400">Kirim pesan ke operator PPI Curug. Balasan muncul di sini dan dikirim ke email Anda.</p>
      <input required minLength={2} placeholder="Nama" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={cls} />
      <input required type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={cls} />
      <textarea required rows={4} maxLength={2000} placeholder="Pesan" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className={cls} />
      {err && <p className="text-xs text-red-600">{err}</p>}
      <button disabled={busy} className="w-full rounded-md bg-brand-700 py-2 text-white disabled:opacity-50">Kirim ke operator</button>
      <p className="text-[11px] text-slate-500">Sudah punya akun? <Link href="/login" className="underline">Masuk</Link> untuk chat dengan riwayat lengkap.</p>
    </form>
  );
}

export function ChatWidget() {
  const pathname = usePathname();
  const [botEnabled, setBotEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"bot" | "operator">("bot");

  useEffect(() => {
    fetch("/api/chat").then((r) => r.json()).then((d) => setBotEnabled(Boolean(d.enabled))).catch(() => {});
  }, []);

  if (HIDDEN.some((p) => pathname === p || pathname.startsWith(p + "/"))) return null;
  const activeTab = botEnabled ? tab : "operator";

  return (
    <div className="fixed bottom-4 right-4 z-50 print:hidden">
      {open ? (
        <div className="flex h-[30rem] w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center justify-between bg-brand-700 px-4 py-2 text-white">
            <span className="text-sm font-semibold">Bantuan SAFE AI</span>
            <button onClick={() => setOpen(false)} aria-label="Tutup" className="text-lg leading-none">×</button>
          </div>
          <div className="flex border-b border-slate-200 text-sm dark:border-slate-700">
            {botEnabled && (
              <button onClick={() => setTab("bot")} className={`flex-1 py-2 ${activeTab === "bot" ? "border-b-2 border-brand-700 font-medium" : "text-slate-500"}`}>Tanya chatbot</button>
            )}
            <button onClick={() => setTab("operator")} className={`flex-1 py-2 ${activeTab === "operator" ? "border-b-2 border-brand-700 font-medium" : "text-slate-500"}`}>Chat operator</button>
          </div>
          {activeTab === "bot" ? <BotTab onOperator={() => setTab("operator")} /> : <OperatorTab />}
        </div>
      ) : (
        <button onClick={() => setOpen(true)} className="rounded-full bg-brand-700 px-4 py-3 text-sm font-medium text-white shadow-lg hover:bg-brand-800">💬 Bantuan</button>
      )}
    </div>
  );
}
