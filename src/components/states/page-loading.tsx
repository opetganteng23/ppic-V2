/** Dipakai loading.tsx: garis progres + kerangka halaman, tidak menutupi menu. */
export function PageLoading() {
  return (
    <div role="status" className="space-y-4">
      <div className="nav-progress" />
      <span className="sr-only">Memuat halaman…</span>
      <div className="h-8 w-56 animate-pulse rounded-lg bg-slate-200/80" />
      <div className="h-40 animate-pulse rounded-2xl bg-slate-200/50" />
    </div>
  );
}
