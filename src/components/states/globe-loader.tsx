/**
 * Ilustrasi loading: latar blur + globe berputar dengan pesawat kecil mengorbit.
 * Murni SVG + CSS (tanpa three.js) supaya langsung tampil walau JS halaman belum siap.
 */

// Strip "benua" selebar globe; dua salinan digeser terus ke kiri di dalam lingkaran → kesan globe berputar.
function Continents({ dx }: { dx: number }) {
  return (
    <g transform={`translate(${dx} 0)`} fill="currentColor">
      <path d="M10 30c6-8 18-10 24-4s2 14-4 18-10 10-16 6-10-12-4-20z" />
      <path d="M22 58c5-3 11 0 12 6s-2 14-6 16-9-4-9-10 0-10 3-12z" />
      <path d="M46 24c8-5 20-4 26 2s6 12 0 16-14 2-18 8-10 4-12-2 0-18 4-24z" />
      <path d="M54 52c6-2 12 2 12 8s-4 12-9 12-8-6-7-12 1-7 4-8z" />
      <path d="M76 62c4-2 10 0 11 4s-2 7-6 7-8-2-8-5 1-5 3-6z" />
    </g>
  );
}

export function GlobeSpinner({ size = 88 }: { size?: number }) {
  return (
    <svg viewBox="-14 -14 124 124" width={size} height={size} aria-hidden="true" className="overflow-visible">
      <defs>
        <clipPath id="globe-clip">
          <circle cx="48" cy="48" r="40" />
        </clipPath>
        <radialGradient id="globe-shade" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="60%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="100%" stopColor="#0b1f4d" stopOpacity="0.35" />
        </radialGradient>
      </defs>
      <circle cx="48" cy="48" r="40" className="fill-brand-100" />
      <g clipPath="url(#globe-clip)" className="text-brand-600">
        <g className="globe-spin">
          <Continents dx={0} />
          <Continents dx={96} />
        </g>
        <g fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1">
          <ellipse cx="48" cy="48" rx="40" ry="14" />
          <ellipse cx="48" cy="48" rx="40" ry="28" />
          <line x1="8" y1="48" x2="88" y2="48" />
        </g>
      </g>
      <circle cx="48" cy="48" r="40" fill="url(#globe-shade)" />
      <circle cx="48" cy="48" r="40" fill="none" className="stroke-brand-300" strokeWidth="1.5" />
      {/* Orbit putus-putus + pesawat kecil */}
      <g className="globe-orbit" style={{ transformOrigin: "48px 48px" }}>
        <circle cx="48" cy="48" r="56" fill="none" className="stroke-gold-400" strokeOpacity="0.5" strokeWidth="1" strokeDasharray="3 5" />
        <path transform="translate(48 -8)" d="M-7 0 6-1.2c1.4 0 1.4 2.4 0 2.4zM-1-.6-4-6h2l4 5.4zM-1 .6-4 6h2l4-5.4zM-6-.3-8-3h1.4l2 2.6zM-6 .3-8 3h1.4l2-2.6z" className="fill-gold-500" />
      </g>
    </svg>
  );
}

/** Overlay penuh layar: blur + globe + teks. */
export function GlobeOverlay({ label = "Memuat…", sub }: { label?: string; sub?: string }) {
  return (
    <div role="status" aria-live="polite" className="animate-fade-in fixed inset-0 z-[200] grid place-items-center bg-white/45 backdrop-blur-md dark:bg-slate-950/50">
      <div className="flex flex-col items-center gap-4 rounded-3xl bg-white/85 px-10 py-8 shadow-2xl shadow-brand-900/10 ring-1 ring-slate-200/80 dark:bg-slate-900/80 dark:ring-slate-700">
        <GlobeSpinner />
        <div className="text-center">
          <p className="text-sm font-semibold text-navy-900 dark:text-white">{label}</p>
          {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
        </div>
      </div>
    </div>
  );
}
