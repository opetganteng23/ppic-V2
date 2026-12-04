// Hitung titik daratan globe SEKALI (mahal, ±4 detik) agar browser tinggal menggambar.
// Jalankan ulang hanya bila ingin mengubah kerapatan: node scripts/gen-land-points.mjs
import fs from "node:fs";
import { feature } from "topojson-client";
import { geoContains } from "d3-geo";

const t = JSON.parse(fs.readFileSync("node_modules/world-atlas/land-110m.json"));
const land = feature(t, t.objects.land);
const step = 2;
const pts = [];
for (let lat = -84; lat <= 84; lat += step) {
  const n = Math.max(1, Math.round((360 / step) * Math.cos((lat * Math.PI) / 180)));
  for (let i = 0; i < n; i++) {
    const lon = -180 + (i / n) * 360;
    if (geoContains(land, [lon, lat])) pts.push(lat, Math.round(lon * 10) / 10);
  }
}
fs.writeFileSync("src/components/land-points.json", JSON.stringify(pts));
console.log(pts.length / 2, "titik");
