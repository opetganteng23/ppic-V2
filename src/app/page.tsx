import Image from "next/image";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { WET_SESSIONS } from "@/lib/time";
import { PublicHeader } from "@/components/public-header";
import { PublicFooter } from "@/components/public-footer";
import { getAircraftLogos } from "@/lib/aircraft-logos";
import { AircraftLogo } from "@/components/aircraft-logo";
import { Reveal } from "@/components/reveal";
import { Icon } from "@/components/icons";
import { BookingSteps } from "@/components/booking-steps";
import { PublicCalendar } from "./jadwal/calendar";
import { publicUnits } from "@/lib/availability";
import { APP_TAGLINE } from "@/lib/brand";

export const dynamic = "force-dynamic";
export const metadata = { alternates: { canonical: "/" } };

/** Isi tiap pilar merujuk fitur yang memang ada di sistem. */
const SAFE_PILLARS: [string, string, string][] = [
  ["S", "Secure", "Sesi login bertanda tangan digital dan berbatas waktu, kode OTP lewat email, serta pembatasan percobaan masuk."],
  ["A", "Accountable", "Setiap tindakan penting petugas tercatat di log audit lengkap dengan pelaku dan waktunya."],
  ["F", "Fair", "Aturan booking yang sama untuk semua pengguna, tanpa booking ganda, dan slot yang dilepas ditawarkan ke antrean tunggu."],
  ["E", "Explainable", "Asisten jadwal menyebutkan alasan saat sesi tidak tersedia dan menyarankan sesi kosong terdekat."],
];

const DEVICE_LABEL: Record<string, string> = { FFS: "Full Flight Simulator", FTD: "Flight Training Device" };
const DEVICE_INFO: Record<string, string> = {
  FFS: "Kokpit replika penuh dengan sistem gerak (motion) dan visual. Cocok untuk type rating, recurrent, dan proficiency check.",
  FTD: "Kokpit prosedur tanpa sistem gerak. Cocok untuk latihan prosedur, flow, checklist, dan MCC dengan biaya lebih hemat.",
};

/** Popup detail saat item katalog di-hover / difokus (tanpa JS, aman untuk server component). */
function DetailPopover({ title, badge, rows, note }: { title: string; badge: string; rows: [string, string][]; note?: string }) {
  return (
    <div role="tooltip" className="pointer-events-none invisible absolute left-0 right-0 top-full z-30 -mt-1 translate-y-1 pt-3 text-left opacity-0 transition duration-200 group-hover/item:pointer-events-auto group-hover/item:visible group-hover/item:translate-y-0 group-hover/item:opacity-100 group-focus-within/item:pointer-events-auto group-focus-within/item:visible group-focus-within/item:translate-y-0 group-focus-within/item:opacity-100 sm:min-w-72">
     <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl shadow-brand-900/10">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-semibold text-navy-900">{title}</div>
        <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">{badge}</span>
      </div>
      {note && <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{note}</p>}
      <dl className="mt-3 space-y-1.5 border-t border-slate-100 pt-3 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-slate-500">{k}</dt>
            <dd className="text-right font-medium text-slate-800">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
        <Link href="/login?next=/user/booking/new" className="rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-800">Masuk untuk lihat harga & booking</Link>
        <Link href="/register" className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Daftar</Link>
      </div>
     </div>
    </div>
  );
}

export default async function Home() {
  const [logos, programs, simulators] = await Promise.all([
    getAircraftLogos(),
    prisma.trainingProgram.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }] }),
    prisma.simulator.findMany({ where: { isActive: true, unit: { isActive: true } }, orderBy: [{ category: "desc" }, { deviceType: "asc" }, { code: "asc" }], include: { unit: true } }),
  ]);
  const categories = Array.from(new Set([...simulators.map((s) => s.category), ...programs.map((p) => p.category)])).sort((a, b) => (a === "BOEING" ? -1 : b === "BOEING" ? 1 : a.localeCompare(b)));
  const calUnits = await publicUnits();
  const session = (k: keyof typeof WET_SESSIONS) => `${WET_SESSIONS[k].start}–${WET_SESSIONS[k].end}`;

  return (
    <>
      <PublicHeader />
      <main className="flex-1">
        {/* ───── Hero ───── */}
        <section className="relative isolate overflow-hidden bg-gradient-to-br from-brand-50 via-white to-sky-50 text-navy-900">
          <div className="bg-nav-grid-light absolute inset-0 -z-10 [mask-image:radial-gradient(ellipse_at_top,black,transparent_75%)]" />
          <div className="absolute -right-32 -top-32 -z-10 h-[28rem] w-[28rem] rounded-full bg-brand-200/50 blur-3xl" />
          <div className="absolute -bottom-40 -left-20 -z-10 h-96 w-96 rounded-full bg-gold-300/25 blur-3xl" />

          <div className="mx-auto grid max-w-7xl items-center gap-8 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pb-24 lg:pt-20">
            <div>
              <div className="animate-fade-up inline-flex items-center gap-2 rounded-full border border-brand-100 bg-white px-3 py-1 text-xs font-medium text-brand-700 shadow-sm">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gold-400" /> Booking online · konfirmasi otomatis
              </div>
              <h1 className="animate-fade-up mt-5 text-4xl font-semibold leading-[1.12] tracking-tight [animation-delay:80ms] sm:text-5xl lg:text-[52px]">
                <span className="bg-gradient-to-r from-brand-600 to-gold-500 bg-clip-text text-transparent">SAFE AI</span> Flight Training & Assessment System
              </h1>
              <p className="animate-fade-up mt-3 text-xs font-semibold uppercase tracking-[0.18em] text-gold-500 [animation-delay:120ms] sm:text-sm">{APP_TAGLINE}</p>
              <p className="animate-fade-up mt-4 max-w-xl text-base text-slate-600 [animation-delay:160ms] sm:text-lg">
                Sistem booking simulator Politeknik Penerbangan Indonesia Curug. Full Flight Simulator dan Flight Training Device. Sewa mandiri per jam (dry lease) atau training dengan instruktur per orang per sesi (wet lease).
              </p>
              <div className="animate-fade-up mt-8 flex flex-wrap gap-3 [animation-delay:240ms]">
                <Link href="/register" className="group inline-flex items-center gap-2 rounded-xl bg-brand-700 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-brand-700/25 transition hover:-translate-y-0.5 hover:bg-brand-800">
                  Booking sekarang
                </Link>
                <a href="#jadwal" className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-navy-900 shadow-sm transition hover:border-brand-300 hover:bg-brand-50">
                  <Icon name="calendar" className="h-4 w-4" /> Lihat jadwal kosong
                </a>
              </div>
              <dl className="animate-fade-up mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-slate-200 pt-6 [animation-delay:320ms]">
                <div><dt className="text-xs text-slate-500">Simulator</dt><dd className="mt-1 text-2xl font-semibold text-navy-900">{simulators.length}</dd></div>
                <div><dt className="text-xs text-slate-500">Program training</dt><dd className="mt-1 text-2xl font-semibold text-navy-900">{programs.length}</dd></div>
                <div><dt className="text-xs text-slate-500">Sesi per hari</dt><dd className="mt-1 text-2xl font-semibold text-navy-900">2 × 4 jam</dd></div>
              </dl>
              <div className="animate-fade-up mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 [animation-delay:400ms]">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-500">Simulator</span>
                {(["BOEING", "AIRBUS"] as const).map((c) => (
                  <AircraftLogo key={c} category={c} logos={logos} className="h-9" />
                ))}
              </div>
            </div>

            {/* Lambang PPI (melayang pelan) + kartu kaca */}
            <div className="relative h-[340px] sm:h-[420px] lg:h-[500px]">
              <div className="absolute inset-0 flex items-center justify-center sm:justify-end sm:pr-2">
                <div className="absolute h-[70%] w-[70%] rounded-full bg-gold-400/25 blur-3xl" aria-hidden="true" />
                <Image
                  src="/brand/ppi-garuda.webp"
                  alt="Lambang Politeknik Penerbangan Indonesia Curug"
                  width={720}
                  height={819}
                  priority
                  sizes="(min-width: 1024px) 420px, (min-width: 640px) 360px, 290px"
                  className="animate-float relative h-[88%] w-auto sm:h-[80%] object-contain drop-shadow-[0_18px_30px_rgb(120_80_0/0.28)]"
                />
              </div>
              <div className="animate-float absolute bottom-2 left-0 hidden w-60 rounded-2xl border border-slate-200 bg-white/90 p-4 shadow-xl shadow-brand-900/10 backdrop-blur-md sm:block lg:-left-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-600">Kursi per sesi</span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">Live</span>
                </div>
                {[
                  ["Pagi", session("MORNING"), 1],
                  ["Siang", session("AFTERNOON"), 0],
                ].map(([l, t, taken]) => (
                  <div key={l as string} className="mt-2.5 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                    <div>
                      <div className="text-sm font-semibold">{l}</div>
                      <div className="text-[11px] text-slate-500">{t} WIB</div>
                    </div>
                    <span className="flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                      {[0, 1].map((i) => <span key={i} className={`h-2.5 w-2.5 rounded-full ${i < (taken as number) ? "bg-gold-400" : "border border-slate-300"}`} />)}
                      {taken as number}/2
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <svg viewBox="0 0 1440 60" className="absolute inset-x-0 bottom-0 h-10 w-full text-[var(--background)]" preserveAspectRatio="none" aria-hidden="true">
            <path fill="currentColor" d="M0 60V30C240 0 480 0 720 20s480 40 720 10v30z" />
          </svg>
        </section>

        {/* ───── SAFE ───── */}
        <section id="safe" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-4 pt-16 sm:px-6 lg:pt-20">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-gold-500">Prinsip SAFE</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-navy-900 sm:text-4xl">Secure, Accountable, Fair, Explainable</h2>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SAFE_PILLARS.map(([letter, name, text], i) => (
              <Reveal key={name} delay={i * 80} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-lg font-bold text-brand-700">{letter}</span>
                <div className="mt-3 text-base font-semibold text-navy-900">{name}</div>
                <p className="mt-1 text-sm text-slate-600">{text}</p>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ───── Katalog ───── */}
        <section id="katalog" className="relative z-10 mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:py-20">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-gold-500">Katalog</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-navy-900 sm:text-4xl">Pilih pesawat, lalu jenis sewa</h2>
            <p className="mt-3 text-slate-600">Dry lease: sewa simulator tanpa instruktur, per jam. Wet lease: program training dengan instruktur, per orang per sesi (maksimal 2 orang).</p>
          </Reveal>
          <div className="mt-12 grid gap-6 lg:grid-cols-2">
            {categories.map((cat, ci) => (
              <Reveal key={cat} delay={ci * 120} className="group relative rounded-3xl border border-slate-200 bg-white shadow-sm transition duration-300 hover:z-20 hover:-translate-y-1 hover:shadow-xl hover:shadow-brand-900/10">
                <div className="flex items-center justify-between rounded-t-3xl border-b border-slate-100 bg-gradient-to-r from-brand-50/60 to-white px-6 py-5">
                  <AircraftLogo category={cat} logos={logos} className="h-9" />
                  <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-100">{new Set(simulators.filter((s) => s.category === cat).map((s) => s.unitId)).size} unit · {simulators.filter((s) => s.category === cat).map((s) => s.deviceType).join(" / ")}</span>
                </div>
                <div className="grid gap-6 p-6 sm:grid-cols-2">
                  <div>
                    <div className="mb-3 flex items-center gap-2.5">
                      <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon name="yoke" className="h-4 w-4" /></span>
                      <div>
                        <div className="text-sm font-semibold text-slate-900">Dry lease</div>
                        <div className="text-xs text-slate-500">Tanpa instruktur · per jam</div>
                      </div>
                    </div>
                    <ul className="space-y-2">
                      {simulators.filter((s) => s.category === cat).map((s) => (
                        <li key={s.id} tabIndex={0} className="group/item relative cursor-default rounded-xl border border-slate-100 px-3 py-2.5 outline-none transition hover:z-30 hover:border-brand-200 hover:bg-brand-50/40 focus:z-30 focus-visible:ring-2 focus-visible:ring-brand-300">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-slate-800">{s.name}</span>
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">{s.deviceType}</span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">{DEVICE_LABEL[s.deviceType] ?? s.deviceType}</div>
                          <DetailPopover
                            title={s.name}
                            badge={s.code}
                            note={DEVICE_INFO[s.deviceType]}
                            rows={[
                              ["Perangkat", DEVICE_LABEL[s.deviceType] ?? s.deviceType],
                              ["Jenis sewa", "Dry lease (tanpa instruktur)"],
                              ["Unit", `${s.unit.name} (FFS & FTD satu unit, satu mode per sesi)`],
                              ["Kapasitas", `${s.unit.seatCount} kursi per sesi`],
                              ["Satuan harga", "Per jam"],
                              ["Program wet lease", `${programs.filter((p) => p.category === cat && p.deviceType === s.deviceType).length} program`],
                            ]}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="mb-3 flex items-center gap-2.5">
                      <span className="grid h-9 w-9 place-items-center rounded-xl bg-orange-50 text-gold-500"><Icon name="headset" className="h-4 w-4" /></span>
                      <div>
                        <div className="text-sm font-semibold text-slate-900">Wet lease · training</div>
                        <div className="text-xs text-slate-500">Dengan instruktur · per orang per sesi</div>
                      </div>
                    </div>
                    <ul className="space-y-2">
                      {programs.filter((p) => p.category === cat).map((p) => (
                        <li key={p.id} tabIndex={0} className="group/item relative cursor-default rounded-xl border border-slate-100 px-3 py-2.5 outline-none transition hover:z-30 hover:border-brand-200 hover:bg-brand-50/40 focus:z-30 focus-visible:ring-2 focus-visible:ring-brand-300">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-slate-800">{p.name}</span>
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">{p.deviceType}</span>
                          </div>
                          {p.description && <div className="mt-0.5 text-xs text-slate-500">{p.description}</div>}
                          <DetailPopover
                            title={p.name}
                            badge={p.code}
                            note={p.description ?? `Program training ${cat === "BOEING" ? "Boeing" : "Airbus"} dengan instruktur di ${DEVICE_LABEL[p.deviceType] ?? p.deviceType}.`}
                            rows={[
                              ["Perangkat", DEVICE_LABEL[p.deviceType] ?? p.deviceType],
                              ["Simulator", simulators.filter((s) => s.category === cat && s.deviceType === p.deviceType).map((s) => s.name).join(", ") || "-"],
                              ["Jenis sewa", "Wet lease (dengan instruktur)"],
                              ["Peserta", "Maks. 2 orang per sesi"],
                              ["Sesi pagi", `${session("MORNING")} WIB`],
                              ["Sesi siang", `${session("AFTERNOON")} WIB`],
                              ["Satuan harga", "Per orang per sesi"],
                            ]}
                          />
                        </li>
                      ))}
                      {!programs.some((p) => p.category === cat) && <li className="text-sm text-slate-400">Belum ada program.</li>}
                    </ul>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
          <p className="mt-6 text-center text-sm text-slate-500">Harga ditampilkan setelah masuk akun. Maskapai dan sekolah penerbangan bisa mendapat harga kontrak.</p>
        </section>

        {/* ───── Jadwal ───── */}
        <section id="jadwal" className="scroll-mt-20 border-y border-slate-200/70 bg-white py-16 lg:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <Reveal className="mb-8">
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-gold-500">Jadwal</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight text-navy-900 sm:text-4xl">Slot kosong 2 minggu ke depan</h2>
              <p className="mt-2 max-w-2xl text-slate-600">Sesi pagi {session("MORNING")} dan siang {session("AFTERNOON")} WIB. Angka menunjukkan kursi unit yang sudah terisi: 0/2 tersedia, 1/2 masih bisa bergabung, 2/2 penuh. FFS dan FTD memakai unit yang sama, jadi satu sesi hanya bisa satu mode.</p>
            </Reveal>
            <Reveal delay={100}>
              <PublicCalendar units={calUnits} />
            </Reveal>
          </div>
        </section>

        {/* ───── Alur ───── */}
        <section id="alur" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 lg:py-20">
          <Reveal className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-gold-500">Cara booking</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-navy-900 sm:text-4xl">Empat langkah sampai terbang</h2>
          </Reveal>
          <Reveal delay={80}>
            <BookingSteps />
          </Reveal>

          <Reveal className="relative mt-16 overflow-hidden rounded-3xl bg-gradient-to-r from-navy-900 to-brand-700 px-6 py-10 text-white sm:px-10">
            <div className="bg-nav-grid absolute inset-0 opacity-60" />
            <div className="relative flex flex-wrap items-center justify-between gap-6">
              <div>
                <h3 className="text-2xl font-semibold tracking-tight">Maskapai atau sekolah penerbangan?</h3>
                <p className="mt-1 text-brand-100">Daftar sebagai perusahaan: harga kontrak, kuota jam, dan invoice gabungan bertermin.</p>
              </div>
              <Link href="/register" className="rounded-xl bg-gold-400 px-5 py-3 text-sm font-semibold text-navy-950 shadow-lg transition hover:-translate-y-0.5 hover:bg-gold-300">Daftar perusahaan</Link>
            </div>
          </Reveal>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
