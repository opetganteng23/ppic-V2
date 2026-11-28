"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Globe interaktif untuk hero: benua dari titik-titik (data world-atlas), bisa diputar dengan
 * drag/sentuh, dan titik bandara bisa diklik untuk melihat keterangannya.
 * three.js + data peta dimuat terpisah (lazy) agar halaman tetap cepat.
 * Bila pengguna memilih "kurangi gerakan", globe tidak berputar sendiri.
 */

type Airport = { code: string; name: string; note: string; lat: number; lon: number; home?: boolean };

const AIRPORTS: Airport[] = [
  { code: "PPI", name: "PPI Curug, Tangerang", note: "Pusat simulator Boeing & Airbus", lat: -6.29, lon: 106.57, home: true },
  { code: "SIN", name: "Singapura", note: "Changi Airport", lat: 1.36, lon: 103.99 },
  { code: "KUL", name: "Kuala Lumpur", note: "KLIA", lat: 2.74, lon: 101.71 },
  { code: "DPS", name: "Bali", note: "I Gusti Ngurah Rai", lat: -8.75, lon: 115.17 },
  { code: "UPG", name: "Makassar", note: "Sultan Hasanuddin", lat: -5.06, lon: 119.55 },
  { code: "MNL", name: "Manila", note: "Ninoy Aquino", lat: 14.51, lon: 121.02 },
  { code: "HND", name: "Tokyo", note: "Haneda", lat: 35.55, lon: 139.78 },
  { code: "DXB", name: "Dubai", note: "Dubai International", lat: 25.25, lon: 55.36 },
  { code: "TLS", name: "Toulouse", note: "Kantor pusat Airbus", lat: 43.63, lon: 1.37 },
  { code: "LHR", name: "London", note: "Heathrow", lat: 51.47, lon: -0.45 },
  { code: "JFK", name: "New York", note: "John F. Kennedy", lat: 40.64, lon: -73.78 },
  { code: "SEA", name: "Seattle", note: "Pabrik Boeing (Everett)", lat: 47.45, lon: -122.31 },
];

export function Hero3D({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<Airport | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let disposed = false;
    let cleanup = () => {};

    // Tunda globe sampai browser senggang supaya konten halaman tampil dulu.
    const idle = (cb: () => void) =>
      typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(cb, { timeout: 1500 }) : setTimeout(cb, 300);
    idle(async () => {
      const [THREE, topo, geo, landData] = await Promise.all([
        import("three"),
        import("topojson-client"),
        import("d3-geo"),
        import("world-atlas/land-110m.json"),
      ]);
      if (disposed) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      } catch {
        return; // tanpa WebGL: hero tetap tampil tanpa 3D
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      host.appendChild(renderer.domElement);
      const canvas = renderer.domElement;
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.cursor = "grab";
      canvas.style.touchAction = "pan-y";

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      camera.position.set(0, 0, 9);

      scene.add(new THREE.AmbientLight(0xffffff, 1.3));
      const key = new THREE.DirectionalLight(0xffffff, 1.4);
      key.position.set(4, 5, 6);
      scene.add(key);

      const R = 2.3;
      const toVec = (lat: number, lon: number, r = R) => {
        const la = (lat * Math.PI) / 180;
        const lo = (lon * Math.PI) / 180;
        return new THREE.Vector3(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo));
      };

      const globe = new THREE.Group();
      scene.add(globe);

      // Bola dasar + garis lintang/bujur tipis
      globe.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.99, 64, 48), new THREE.MeshPhongMaterial({ color: 0xeaf2ff, transparent: true, opacity: 0.9, shininess: 40 })));
      const gridMat = new THREE.LineBasicMaterial({ color: 0x3373f2, transparent: true, opacity: 0.12 });
      for (let lat = -60; lat <= 60; lat += 30) {
        const pts = Array.from({ length: 121 }, (_, i) => toVec(lat, (i / 120) * 360, R * 1.001));
        globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
      }
      for (let lon = 0; lon < 360; lon += 30) {
        const pts = Array.from({ length: 61 }, (_, i) => toVec(-90 + (i / 60) * 180, lon, R * 1.001));
        globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat));
      }

      // Benua: titik-titik pada grid luas-sama yang jatuh di daratan
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const topology = ((landData as any).default ?? landData) as any;
      const land = topo.feature(topology, topology.objects.land);
      const landPts: number[] = [];
      const step = 2;
      for (let lat = -84; lat <= 84; lat += step) {
        const n = Math.max(1, Math.round((360 / step) * Math.cos((lat * Math.PI) / 180)));
        for (let i = 0; i < n; i++) {
          const lon = -180 + (i / n) * 360;
          if (geo.geoContains(land, [lon, lat])) {
            const v = toVec(lat, lon, R * 1.004);
            landPts.push(v.x, v.y, v.z);
          }
        }
      }
      const landGeo = new THREE.BufferGeometry();
      landGeo.setAttribute("position", new THREE.Float32BufferAttribute(landPts, 3));
      globe.add(new THREE.Points(landGeo, new THREE.PointsMaterial({ color: 0x1744b0, size: 0.045, sizeAttenuation: true })));

      // Bandara + rute dari PPI Curug
      const home = AIRPORTS.find((a) => a.home)!;
      const markers: InstanceType<typeof THREE.Mesh>[] = [];
      const dotGeo = new THREE.SphereGeometry(0.055, 14, 14);
      const hitGeo = new THREE.SphereGeometry(0.16, 8, 8);
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const pulses: { mesh: InstanceType<typeof THREE.Mesh>; phase: number }[] = [];
      AIRPORTS.forEach((ap, idx) => {
        const p = toVec(ap.lat, ap.lon, R * 1.01);
        const dot = new THREE.Mesh(dotGeo, new THREE.MeshBasicMaterial({ color: ap.home ? 0xf5994a : 0x2563eb }));
        dot.position.copy(p);
        if (ap.home) dot.scale.setScalar(1.6);
        globe.add(dot);
        const hit = new THREE.Mesh(hitGeo, hitMat);
        hit.position.copy(p);
        hit.userData.airport = ap;
        globe.add(hit);
        markers.push(hit);
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.09, 32), new THREE.MeshBasicMaterial({ color: ap.home ? 0xf5994a : 0x2563eb, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
        ring.position.copy(p);
        ring.lookAt(p.clone().multiplyScalar(2));
        globe.add(ring);
        pulses.push({ mesh: ring, phase: idx * 0.37 });
        if (!ap.home) {
          const a = toVec(home.lat, home.lon);
          const b = toVec(ap.lat, ap.lon);
          const mid = a.clone().add(b).multiplyScalar(0.5);
          mid.setLength(R + a.distanceTo(b) * 0.35);
          const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
          globe.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(64)), new THREE.LineBasicMaterial({ color: 0xf5994a, transparent: true, opacity: 0.55 })));
        }
      });

      // Hadapkan Indonesia ke kamera
      const rot = { x: 0.15, y: (-90 - home.lon) * (Math.PI / 180) };
      const vel = { x: 0, y: 0 };

      const resize = () => {
        const w = host.clientWidth || 1;
        const h = host.clientHeight || 1;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      resize();
      const ro = new ResizeObserver(resize);
      ro.observe(host);

      // Interaksi: drag untuk memutar, klik titik bandara untuk keterangan
      const ray = new THREE.Raycaster();
      const ndc = new THREE.Vector2();
      let dragging = false;
      let moved = 0;
      let lastX = 0;
      let lastY = 0;
      let idleUntil = 0;
      let selectedHit: InstanceType<typeof THREE.Mesh> | null = null;

      const pick = (e: PointerEvent) => {
        const r = canvas.getBoundingClientRect();
        ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        const hits = ray.intersectObjects(markers, false);
        if (!hits.length) return null;
        // abaikan titik di sisi belakang bola
        const wp = hits[0].object.getWorldPosition(new THREE.Vector3());
        return wp.z > 0 ? (hits[0].object as InstanceType<typeof THREE.Mesh>) : null;
      };
      const onDown = (e: PointerEvent) => {
        dragging = true;
        moved = 0;
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = "grabbing";
      };
      const onMove = (e: PointerEvent) => {
        if (dragging) {
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          moved += Math.abs(dx) + Math.abs(dy);
          lastX = e.clientX;
          lastY = e.clientY;
          vel.y = dx * 0.005;
          vel.x = dy * 0.005;
          rot.y += vel.y;
          rot.x = Math.max(-1.1, Math.min(1.1, rot.x + vel.x));
          idleUntil = performance.now() + 3000;
        } else {
          canvas.style.cursor = pick(e) ? "pointer" : "grab";
        }
      };
      const onUp = (e: PointerEvent) => {
        dragging = false;
        canvas.style.cursor = "grab";
        if (moved < 6) {
          const hit = pick(e);
          selectedHit = hit;
          setSelected(hit ? (hit.userData.airport as Airport) : null);
          if (hit) idleUntil = performance.now() + 6000;
        }
      };
      canvas.addEventListener("pointerdown", onDown);
      canvas.addEventListener("pointermove", onMove);
      canvas.addEventListener("pointerup", onUp);

      let visible = true;
      const io = new IntersectionObserver(([en]) => (visible = en.isIntersecting));
      io.observe(host);

      const clock = new THREE.Clock();
      const tmp = new THREE.Vector3();
      let raf = 0;
      const frame = () => {
        const t = clock.getElapsedTime();
        if (!dragging) {
          vel.x *= 0.92;
          vel.y *= 0.92;
          rot.y += vel.y;
          rot.x = Math.max(-1.1, Math.min(1.1, rot.x + vel.x));
          if (!reduce && performance.now() > idleUntil) rot.y += 0.0012;
        }
        globe.rotation.set(rot.x, rot.y, 0);
        for (const p of pulses) {
          const k = ((t * 0.6 + p.phase) % 1);
          p.mesh.scale.setScalar(1 + k * 2.2);
          (p.mesh.material as InstanceType<typeof THREE.MeshBasicMaterial>).opacity = 0.7 * (1 - k);
        }
        // posisikan kartu keterangan di atas titik terpilih
        const tip = tipRef.current;
        if (tip && selectedHit) {
          selectedHit.getWorldPosition(tmp);
          const front = tmp.z > 0;
          tmp.project(camera);
          tip.style.left = `${((tmp.x + 1) / 2) * host.clientWidth}px`;
          tip.style.top = `${((1 - tmp.y) / 2) * host.clientHeight}px`;
          tip.style.opacity = front ? "1" : "0";
        }
        renderer.render(scene, camera);
      };
      const loop = () => {
        if (visible && !document.hidden) frame();
        raf = requestAnimationFrame(loop);
      };
      loop();
      setReady(true);

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp);
        scene.traverse((o) => {
          const m = o as unknown as { geometry?: { dispose(): void }; material?: { dispose(): void } };
          m.geometry?.dispose();
          m.material?.dispose();
        });
        renderer.dispose();
        canvas.remove();
      };
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <div ref={ref} className={`${className ?? ""} transition-opacity duration-1000 ${ready ? "opacity-100" : "opacity-0"}`}>
      <div
        ref={tipRef}
        role="status"
        className={`pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+14px)] whitespace-nowrap rounded-xl bg-white/95 px-3 py-2 text-left shadow-lg ring-1 ring-slate-200 transition-opacity ${selected ? "" : "hidden"}`}
      >
        {selected && (
          <>
            <div className="text-xs font-bold tracking-wider text-brand-700">{selected.code}</div>
            <div className="text-sm font-semibold text-slate-900">{selected.name}</div>
            <div className="text-xs text-slate-500">{selected.note}</div>
          </>
        )}
      </div>
    </div>
  );
}
