import { GlobeOverlay } from "./globe-loader";

/** Dipakai loading.tsx: overlay globe saat halaman sedang dimuat. */
export function PageLoading() {
  return <GlobeOverlay label="Memuat halaman…" />;
}
