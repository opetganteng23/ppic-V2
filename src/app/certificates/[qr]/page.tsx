import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { fmtDate } from "@/lib/time";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verifikasi Sertifikat", robots: { index: false } };

type CertData = { participant?: string; program?: string; aircraft?: string; device?: string; date?: string; result?: string; instructor?: string };

export default async function CertificatePage({ params }: PageProps<"/certificates/[qr]">) {
  const { qr } = await params;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(qr)) notFound();
  const cert = await prisma.certificate.findUnique({ where: { qrValue: qr }, include: { booking: { select: { code: true, status: true } } } });
  if (!cert) notFound();
  const d = cert.data as CertData;
  const url = `${env.appUrl}/certificates/${qr}`;
  const qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, width: 120 });
  const valid = cert.booking.status === "COMPLETED";

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <div className={`mb-4 rounded-md px-4 py-2 text-sm print:hidden ${valid ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>
        {valid ? "✓ Sertifikat ini sah dan terdaftar di SAFE AI Flight Training & Assessment System, PPI Curug." : "Sertifikat ini tidak berlaku lagi."}
      </div>
      <article className="rounded-xl border-4 border-double border-brand-900 bg-white p-10 text-center text-slate-900">
        <p className="text-sm tracking-widest text-brand-900">POLITEKNIK PENERBANGAN INDONESIA CURUG</p>
        <h1 className="mt-4 text-3xl font-semibold">Sertifikat Pelatihan Simulator</h1>
        <p className="mt-6 text-sm">Diberikan kepada</p>
        <p className="mt-1 text-2xl font-semibold">{d.participant ?? "-"}</p>
        <p className="mt-6 text-sm">telah menyelesaikan</p>
        <p className="mt-1 text-lg font-medium">{d.program} — {d.aircraft} ({d.device})</p>
        <p className="mt-1 text-sm">pada {d.date} dengan hasil <b>{d.result}</b></p>
        <div className="mt-10 flex items-end justify-between text-left text-sm">
          <div>
            <p>Instruktur</p>
            <p className="mt-10 font-medium">{d.instructor ?? "-"}</p>
          </div>
          <div className="text-right">
            <div className="ml-auto h-[120px] w-[120px]" dangerouslySetInnerHTML={{ __html: qrSvg }} />
            <p className="mt-1 text-xs">No. {cert.booking.code} · Terbit {fmtDate(cert.issuedAt)}</p>
            <p className="mt-0.5 text-[10px] text-slate-500">Diterbitkan melalui SAFE AI Flight Training & Assessment System</p>
          </div>
        </div>
      </article>
      <div className="mt-4 text-center print:hidden"><PrintButton /></div>
    </main>
  );
}
