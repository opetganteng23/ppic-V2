"use client";

/** Fallback terakhir bila root layout gagal. Tidak memuat globals.css, jadi gaya ditulis inline. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="id">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f5f7fb", color: "#0f1d3d", display: "grid", placeItems: "center", minHeight: "100vh" }}>
        <title>Terjadi kesalahan · SAFE AI Flight Training & Assessment System</title>
        <div style={{ maxWidth: 420, padding: 32, background: "#fff", borderRadius: 24, border: "1px solid #e2e8f0", textAlign: "center" }}>
          <h1 style={{ fontSize: 20, margin: 0 }}>Terjadi kesalahan</h1>
          <p style={{ fontSize: 14, color: "#475569" }}>Aplikasi gagal dimuat. Silakan coba lagi beberapa saat.</p>
          {error.digest && <p style={{ fontSize: 12, color: "#94a3b8", fontFamily: "monospace" }}>Kode: {error.digest}</p>}
          <button type="button" onClick={() => retry()} style={{ marginTop: 12, padding: "10px 16px", borderRadius: 12, border: 0, background: "#1d4ed8", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
            Coba lagi
          </button>
        </div>
      </body>
    </html>
  );
}
