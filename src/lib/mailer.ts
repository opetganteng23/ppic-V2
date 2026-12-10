import "server-only";
import nodemailer from "nodemailer";
import { env } from "./env";

export interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;

/** Kirim email. Tanpa SMTP_HOST, email hanya dicetak ke log server (mode dev). */
export async function sendMail(mail: Mail) {
  // Domain cadangan ".test" (mis. akun data dummy) tidak pernah dikirimi email sungguhan.
  // Di luar production isinya (termasuk kode OTP) dicetak ke log server agar akun dummy tetap bisa login saat uji coba.
  if (mail.to.toLowerCase().endsWith(".test")) {
    if (!env.isProd) console.info(`[mail:test-domain] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return;
  }
  if (env.mailTransport === "log") {
    console.info(`[mail:log] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return;
  }
  const cfg = env.smtp();
  transport ??= nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
  });
  await transport.sendMail({ from: cfg.from, ...mail });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Template email sederhana yang seragam. */
export function layoutEmail(opts: { title: string; lines: string[]; cta?: { label: string; url: string } }): { html: string; text: string } {
  const body = opts.lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("");
  const cta = opts.cta
    ? `<p style="margin:20px 0"><a href="${esc(opts.cta.url)}" style="background:#1d4ed8;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${esc(opts.cta.label)}</a></p>`
    : "";
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#111">
<h2 style="color:#1d4ed8">${esc(opts.title)}</h2>${body}${cta}
<p style="color:#666;font-size:12px;margin-top:24px">SAFE AI Flight Training &amp; Assessment System · PPI Curug — email otomatis, mohon tidak membalas.</p></div>`;
  const text = [opts.title, "", ...opts.lines, opts.cta ? `\n${opts.cta.label}: ${opts.cta.url}` : ""].join("\n");
  return { html, text };
}
