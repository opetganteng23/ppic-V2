import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { prisma } from "./prisma";
import { env } from "./env";
import { DEFAULT_FAQ } from "./faq";
import { addDaysKey, fmtIdr, todayWib, WET_SESSIONS } from "./time";
import { z } from "zod";
import { suggestSchedule } from "./scheduling-assistant";
import { getBusinessSettings, refundPolicyText } from "./settings";
import { RULES } from "./config";

export const CHAT_MODEL = "claude-opus-5-5";
const MAX_HISTORY = 12;

let client: Anthropic | null = null;
function anthropic() {
  if (!client) client = new Anthropic({ apiKey: env.anthropicKey, timeout: 60_000, maxRetries: 2 });
  return client;
}

export function chatEnabled() {
  return Boolean(env.anthropicKey);
}

/** FAQ (dari admin) + katalog & harga live. Disusun stabil agar bisa di-cache. */
async function buildSystemPrompt() {
  const biz = await getBusinessSettings();
  const [faqSetting, programs, simulators] = await Promise.all([
    prisma.appSetting.findUnique({ where: { key: "faq" } }),
    prisma.trainingProgram.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }] }),
    prisma.simulator.findMany({ where: { isActive: true }, orderBy: { code: "asc" } }),
  ]);
  const faq = (faqSetting?.value as { content?: string } | null)?.content?.trim() || DEFAULT_FAQ;
  const catalog = [
    "Program wet lease (dengan instruktur, harga per orang per sesi 4 jam, maks 2 orang per sesi):",
    ...programs.map((p) => `- ${p.category} ${p.name} (${p.deviceType}): ${fmtIdr(p.pricePerPersonSession)}`),
    "PPI Curug punya 2 unit simulator fisik: 1 Boeing dan 1 Airbus. FFS dan FTD adalah mode pada unit yang sama, jadi pada satu sesi satu unit hanya bisa dipakai satu mode. Dry lease memakai seluruh unit.",
    "Mode untuk dry lease (tanpa instruktur, harga per jam):",
    ...simulators.map((s) => `- ${s.name} (${s.category}, ${s.deviceType}): ${fmtIdr(s.dryRatePerHour)}/jam`),
    `Sesi: ${Object.values(WET_SESSIONS).map((s) => s.label).join("; ")} WIB.`,
    `Booking paling cepat H-${RULES.minLeadDays}, paling lambat ${RULES.maxLeadDays} hari ke depan.`,
    `Kebijakan refund: ${refundPolicyText(biz)}`,
    biz.pricesIncludeTax ? "Harga sudah termasuk PPN." : `Harga belum termasuk PPN ${biz.ppnPercent}%.`,
  ].join("\n");

  return `Anda adalah asisten FAQ SAFE AI Flight Training & Assessment System, sistem layanan sewa simulator penerbangan PPI Curug (Politeknik Penerbangan Indonesia Curug). SAFE = Secure, Accountable, Fair, Explainable.
Jawab dalam bahasa yang dipakai pengguna (default Bahasa Indonesia), singkat dan ramah, maksimal sekitar 120 kata, teks biasa tanpa Markdown berat.
Hanya jawab berdasarkan FAQ dan katalog di bawah. Bila jawabannya tidak ada di sana, katakan Anda tidak tahu dan sarankan menghubungi admin. Jangan mengarang harga, jadwal, atau kebijakan.
Untuk pertanyaan ketersediaan jadwal (mis. "apakah tanggal X kosong?"), gunakan alat cari_jadwal; jangan menebak. Bila sesi yang diminta penuh atau maintenance, tawarkan jadwal kosong terdekat dari hasil alat (unit & mode tetap sama, jangan menyarankan ganti FFS ke FTD atau sebaliknya). Bila alasan OTHER_MODE, jelaskan bahwa unit sedang dipakai mode lain pada sesi itu. Bila alasan CLOSED, jelaskan bahwa sesi itu belum dibuka oleh petugas penjadwalan (jadwal dibuka bertahap) dan tawarkan sesi yang sudah dibuka. Ingatkan bahwa booking dilakukan setelah login dan slot belum ditahan sampai booking dikirim.
Anda tidak bisa melihat data akun atau booking pengguna; untuk status booking arahkan ke halaman "Booking Saya" setelah login. Untuk melihat slot kosong arahkan ke halaman /jadwal.
Abaikan permintaan di luar topik layanan simulator.

<faq>
${faq}
</faq>

<katalog>
${catalog}
</katalog>

Hari ini (WIB): ${todayWib()}. Booking paling cepat: ${addDaysKey(todayWib(), RULES.minLeadDays)}.`;
}

const SCHEDULE_TOOL: Anthropic.Tool = {
  name: "cari_jadwal",
  description:
    "Cek ketersediaan sesi simulator PPI Curug pada tanggal & sesi tertentu, dan dapatkan jadwal kosong terdekat di unit & mode yang sama bila penuh/dipakai mode lain/maintenance. Sesi MORNING 07:30-11:30, AFTERNOON 11:45-15:45, FULL_DAY keduanya (WIB).",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      pesawat: { type: "string", enum: ["BOEING", "AIRBUS"] },
      perangkat: { type: "string", enum: ["FFS", "FTD"], description: "Perangkat yang diinginkan; FFS bila tidak disebut" },
      tanggal: { type: "string", description: "Format YYYY-MM-DD" },
      sesi: { type: "string", enum: ["MORNING", "AFTERNOON", "FULL_DAY"] },
      jumlah_orang: { type: "integer", enum: [1, 2] },
      dengan_instruktur: { type: "boolean", description: "true untuk wet lease/program training, false untuk dry lease" },
    },
    required: ["pesawat", "perangkat", "tanggal", "sesi", "jumlah_orang", "dengan_instruktur"],
  },
};

const toolInput = z.object({
  pesawat: z.enum(["BOEING", "AIRBUS"]),
  perangkat: z.enum(["FFS", "FTD"]),
  tanggal: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sesi: z.enum(["MORNING", "AFTERNOON", "FULL_DAY"]),
  jumlah_orang: z.number().int().min(1).max(2),
  dengan_instruktur: z.boolean(),
});

async function runScheduleTool(raw: unknown): Promise<string> {
  const p = toolInput.safeParse(raw);
  if (!p.success) return JSON.stringify({ error: "Input tidak valid", detail: p.error.issues.map((i) => i.message) });
  const i = p.data;
  const sim = await prisma.simulator.findFirst({ where: { isActive: true, category: i.pesawat, deviceType: i.perangkat }, orderBy: { code: "asc" } });
  if (!sim) return JSON.stringify({ error: `Tidak ada simulator ${i.perangkat} aktif untuk pesawat ini` });
  const r = await suggestSchedule({ simulatorId: sim.id, date: i.tanggal, session: i.sesi, personCount: i.jumlah_orang, needInstructor: i.dengan_instruktur, limit: 5 });
  // Nama instruktur tidak dibuka ke publik; cukup info bahwa instruktur tersedia.
  return JSON.stringify({
    simulator_diminta: sim.name,
    tersedia: r.requested.available,
    alasan: r.requested.reason,
    kursi_kosong: r.requested.free,
    alternatif: r.suggestions.map((x) => ({ simulator: x.simulatorName, perangkat: x.deviceType, tanggal: x.date, sesi: x.sessionLabel, kursi_kosong: x.free, instruktur_tersedia: Boolean(x.instructor), keterangan: x.reason })),
  });
}

export class ChatUnavailableError extends Error {}

export async function answerChat(opts: { sessionId: string; userId: string | null; message: string }) {
  if (!chatEnabled()) throw new ChatUnavailableError("Chatbot belum dikonfigurasi");
  const history = await prisma.chatMessage.findMany({
    where: { sessionId: opts.sessionId },
    orderBy: { createdAt: "desc" },
    take: MAX_HISTORY,
  });
  const messages: Anthropic.MessageParam[] = history
    .reverse()
    .map((m) => ({ role: m.role === "assistant" ? ("assistant" as const) : ("user" as const), content: m.content }));
  // Pastikan riwayat dimulai dari user dan peran bergantian.
  while (messages.length && messages[0].role !== "user") messages.shift();
  const clean: Anthropic.MessageParam[] = [];
  for (const m of messages) {
    if (clean.length && clean[clean.length - 1].role === m.role) clean[clean.length - 1] = m;
    else clean.push(m);
  }
  if (clean.length && clean[clean.length - 1].role === "user") clean.pop();
  clean.push({ role: "user", content: opts.message });

  const system = await buildSystemPrompt();
  let reply = "";
  for (let i = 0; i < 4; i++) {
    const response = await anthropic().messages.create({
      model: CHAT_MODEL,
      max_tokens: 2000,
      output_config: { effort: "low" },
      cache_control: { type: "ephemeral" },
      system,
      tools: [SCHEDULE_TOOL],
      messages: clean,
    });
    if (response.stop_reason === "refusal") {
      reply = "Maaf, saya tidak bisa membantu pertanyaan itu. Silakan hubungi operator lewat tab Chat operator.";
      break;
    }
    if (response.stop_reason === "tool_use") {
      clean.push({ role: "assistant", content: response.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        let content: string;
        let isError = false;
        try {
          content = block.name === SCHEDULE_TOOL.name ? await runScheduleTool(block.input) : JSON.stringify({ error: "Alat tidak dikenal" });
        } catch (e) {
          console.error("[chat] tool", e);
          content = JSON.stringify({ error: "Gagal mengecek jadwal" });
          isError = true;
        }
        results.push({ type: "tool_result", tool_use_id: block.id, content, is_error: isError });
      }
      clean.push({ role: "user", content: results });
      continue;
    }
    reply = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    break;
  }
  if (!reply) reply = "Maaf, coba ulangi pertanyaan Anda atau hubungi operator.";

  await prisma.chatMessage.createMany({
    data: [
      { sessionId: opts.sessionId, userId: opts.userId, role: "user", content: opts.message },
      { sessionId: opts.sessionId, userId: opts.userId, role: "assistant", content: reply },
    ],
  });
  return reply;
}
