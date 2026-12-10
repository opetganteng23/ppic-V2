import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";

/** Gambar preview saat link dibagikan (WhatsApp, LinkedIn, X, dll). */
export const alt = "SAFE AI Flight Training & Assessment System · Politeknik Penerbangan Indonesia Curug";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  const logo = await readFile(path.join(process.cwd(), "public/brand/ppi-curug-logo.png"));
  const logoSrc = `data:image/png;base64,${logo.toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "linear-gradient(135deg, #0b1f4d 0%, #12307a 55%, #1d4ed8 100%)", color: "#fff", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoSrc} alt="" height={84} style={{ background: "#fff", borderRadius: 18, padding: "10px 18px" }} />
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 34, color: "#f5994a", fontWeight: 600, letterSpacing: 2 }}>SAFE AI · SECURE, ACCOUNTABLE, FAIR, EXPLAINABLE</div>
          <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1, marginTop: 12, maxWidth: 1000 }}>Flight Training &amp; Assessment System</div>
          <div style={{ fontSize: 30, color: "#c7d7fe", marginTop: 20 }}>Politeknik Penerbangan Indonesia Curug · Boeing & Airbus · FFS & FTD</div>
        </div>
      </div>
    ),
    size,
  );
}
