"use client";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "./icons";

type Step = { icon: string; title: string; summary: string; detail: string; points: string[]; cta?: { href: string; label: string } };

const STEPS: Step[] = [
  {
    icon: "user",
    title: "Daftar akun",
    summary: "Perorangan atau perusahaan/maskapai. Perusahaan bisa ditagih lewat invoice bulanan.",
    detail: "Buat akun dalam beberapa menit, lalu verifikasi email dengan kode OTP.",
    points: [
      "Pilih jenis akun: perorangan, atau perusahaan / maskapai / sekolah penerbangan",
      "Isi data diri dan buat password minimal 10 karakter",
      "Masukkan kode OTP yang dikirim ke email untuk mengaktifkan akun",
      "Akun perusahaan: PIC melengkapi NPWP & dokumen perusahaan untuk diverifikasi admin",
    ],
    cta: { href: "/register", label: "Daftar sekarang" },
  },
  {
    icon: "file",
    title: "Unggah dokumen",
    summary: "KTP/paspor, lisensi, medical, dan dokumen lain sesuai jenis sewa.",
    detail: "Dokumen dicek admin sebelum booking disetujui. Masa berlakunya dipantau otomatis.",
    points: [
      "KTP atau paspor (salah satu cukup), lisensi pilot, dan medical certificate",
      "Peserta lewat perusahaan: surat penugasan, ID karyawan, logbook, ELP sesuai ketentuan",
      "Isi tanggal kedaluwarsa agar sistem mengingatkan sebelum dokumen habis",
      "Admin memeriksa tiap dokumen; bila ditolak, alasannya ditampilkan",
    ],
  },
  {
    icon: "calendar",
    title: "Pilih jadwal",
    summary: "Pilih simulator dan sesi yang kosong. Bila penuh, sistem menawarkan slot terdekat.",
    detail: "Kalender menampilkan kursi yang tersedia secara langsung, dan slot langsung ditahan saat Anda submit.",
    points: [
      "Dry lease: sewa simulator per jam tanpa instruktur",
      "Wet lease: program training per orang per sesi, pagi 07:30–11:30 atau siang 11:45–15:45 WIB",
      "Sesi penuh atau sedang maintenance? Asisten jadwal menawarkan sesi kosong terdekat di simulator sejenis",
      "Bisa masuk waitlist dan diberi tahu saat ada kursi yang kosong",
    ],
    cta: { href: "/jadwal", label: "Lihat jadwal" },
  },
  {
    icon: "check",
    title: "Bayar & terbang",
    summary: "Bayar via Virtual Account atau transfer. Booking terkonfirmasi dan instruktur ditugaskan otomatis.",
    detail: "Setelah lunas, booking terkonfirmasi dan Anda tinggal datang di hari latihan.",
    points: [
      "Bayar lewat Virtual Account (otomatis terverifikasi) atau transfer bank dengan unggah bukti",
      "Invoice & kuitansi PDF bisa diunduh; perusahaan bisa ditagih belakangan sesuai termin",
      "Wet lease: instruktur berkualifikasi ditugaskan otomatis dan mengonfirmasi jadwal",
      "Selesai latihan: logbook, penilaian kompetensi, dan sertifikat ber-QR",
    ],
  },
];

export function BookingSteps() {
  const [active, setActive] = useState(0);
  const step = STEPS[active];

  return (
    <div className="mt-12">
      {/* Garis progres */}
      <div className="relative mx-auto mb-6 hidden h-1 max-w-[75%] rounded-full bg-slate-200 lg:block">
        <div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-brand-600 to-gold-400 transition-all duration-500 ease-out" style={{ width: `${(active / (STEPS.length - 1)) * 100}%` }} />
      </div>

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4" role="tablist" aria-label="Langkah booking">
        {STEPS.map((s, i) => {
          const on = i === active;
          const done = i < active;
          return (
            <button
              key={s.title}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls="booking-step-panel"
              onClick={() => setActive(i)}
              className={`group relative rounded-3xl border bg-white p-6 text-left shadow-sm outline-none transition duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-brand-900/5 focus-visible:ring-2 focus-visible:ring-brand-300 ${
                on ? "-translate-y-1 border-brand-300 shadow-lg shadow-brand-900/10 ring-1 ring-brand-200" : "border-slate-200 hover:border-brand-200"
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`grid h-11 w-11 place-items-center rounded-2xl text-white shadow-md shadow-brand-900/20 transition duration-300 ${
                    on ? "scale-110 bg-gradient-to-br from-gold-400 to-gold-500" : done ? "bg-emerald-500" : "bg-gradient-to-br from-brand-600 to-navy-800 group-hover:scale-110"
                  }`}
                >
                  <Icon name={done ? "check" : s.icon} />
                </span>
                <span className={`text-4xl font-semibold transition ${on ? "text-gold-300" : "text-slate-100 group-hover:text-gold-200"}`}>0{i + 1}</span>
              </div>
              <h3 className="mt-5 font-semibold text-slate-900">{s.title}</h3>
              <p className="mt-1.5 text-sm text-slate-600">{s.summary}</p>
              <span className={`mt-4 inline-flex items-center gap-1 text-xs font-semibold transition ${on ? "text-brand-700" : "text-slate-400 group-hover:text-brand-600"}`}>
                {on ? "Sedang dilihat" : "Lihat detail"} <Icon name="arrow" className={`h-3.5 w-3.5 transition ${on ? "rotate-90" : "group-hover:translate-x-0.5"}`} />
              </span>
            </button>
          );
        })}
      </div>

      {/* Panel detail: key memicu ulang animasi tiap ganti langkah */}
      <div id="booking-step-panel" role="tabpanel" key={active} className="animate-fade-up mt-6 overflow-hidden rounded-3xl border border-brand-100 bg-gradient-to-br from-white to-brand-50/50 p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-gold-400 to-gold-500 text-white shadow-md">
              <Icon name={step.icon} />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold-500">Langkah {active + 1} dari {STEPS.length}</p>
              <h3 className="text-xl font-semibold text-navy-900">{step.title}</h3>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setActive((a) => Math.max(0, a - 1))} disabled={active === 0} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:border-brand-200 disabled:opacity-40">
              Sebelumnya
            </button>
            <button type="button" onClick={() => setActive((a) => Math.min(STEPS.length - 1, a + 1))} disabled={active === STEPS.length - 1} className="rounded-xl bg-brand-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-40">
              Berikutnya
            </button>
          </div>
        </div>
        <p className="mt-4 max-w-3xl text-slate-600">{step.detail}</p>
        <ul className="mt-5 grid gap-3 sm:grid-cols-2">
          {step.points.map((p, i) => (
            <li key={p} className="animate-fade-up flex gap-3 rounded-2xl border border-slate-100 bg-white p-4 text-sm text-slate-700 shadow-sm" style={{ animationDelay: `${120 + i * 90}ms`, animationFillMode: "both" }}>
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-50 text-[11px] font-bold text-brand-700">{i + 1}</span>
              {p}
            </li>
          ))}
        </ul>
        {step.cta && (
          <Link href={step.cta.href} className="mt-6 inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-navy-800">
            {step.cta.label} <Icon name="arrow" className="h-4 w-4" />
          </Link>
        )}
      </div>
    </div>
  );
}
