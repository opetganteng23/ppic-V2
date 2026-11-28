import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Alert } from "@/components/ui";
import { ActionForm, SubmitButton, Textarea } from "@/components/forms";
import { DEFAULT_FAQ } from "@/lib/faq";
import { env } from "@/lib/env";
import { fmtDateTime } from "@/lib/time";
import { saveFaqAction } from "../actions";

export const metadata = { title: "FAQ chatbot" };

export default async function FaqPage() {
  await requireRole("ADMIN");
  const [s, recent] = await Promise.all([
    prisma.appSetting.findUnique({ where: { key: "faq" } }),
    prisma.chatMessage.findMany({ where: { role: "user" }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const content = (s?.value as { content?: string } | null)?.content ?? DEFAULT_FAQ;
  return (
    <>
      <PageHeader title="FAQ chatbot" subtitle="Chatbot hanya menjawab berdasarkan teks ini + data katalog & harga terkini. Tulis dalam bentuk tanya-jawab." />
      {!env.anthropicKey && <div className="mb-4"><Alert tone="amber">ANTHROPIC_API_KEY belum diset, jadi chatbot di situs belum aktif. FAQ tetap bisa disiapkan.</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <ActionForm action={saveFaqAction}>
            <Textarea name="content" label="Isi FAQ" defaultValue={content} rows={24} />
            <SubmitButton>Simpan FAQ</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Pertanyaan terbaru pengunjung">
          <ul className="space-y-2 text-sm">
            {recent.map((m) => <li key={m.id}><span className="text-xs text-slate-500">{fmtDateTime(m.createdAt)}</span><br />{m.content}</li>)}
            {recent.length === 0 && <li className="text-slate-500">Belum ada.</li>}
          </ul>
          <p className="mt-3 text-xs text-slate-500">Pakai daftar ini untuk menambah jawaban yang belum ada di FAQ.</p>
        </Card>
      </div>
    </>
  );
}
