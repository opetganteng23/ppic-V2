"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Adegan 3D tenang untuk hero: bola dunia garis lintang/bujur, cincin rute, dan pesawat low-poly
 * yang mengorbit perlahan. three.js dimuat terpisah (lazy) agar halaman tetap cepat.
 * Bila pengguna memilih "kurangi gerakan", adegan dirender diam satu frame.
 */
export function Hero3D({ className }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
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
      renderer.domElement.style.width = "100%";
      renderer.domElement.style.height = "100%";

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      camera.position.set(0, 0.35, 9);
      camera.lookAt(0, 0, 0);

      scene.add(new THREE.AmbientLight(0xffffff, 1.2));
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(4, 5, 6);
      scene.add(key);
      const rim = new THREE.PointLight(0xf5994a, 14, 20);
      rim.position.set(-4, -1, 2);
      scene.add(rim);

      const world = new THREE.Group();
      scene.add(world);

      // Bola dunia: inti biru gelap + garis lintang/bujur
      const R = 1.9;
      world.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.985, 48, 32), new THREE.MeshPhongMaterial({ color: 0xd9e8ff, transparent: true, opacity: 0.55, shininess: 60 })));
      const lineMat = new THREE.LineBasicMaterial({ color: 0x3373f2, transparent: true, opacity: 0.4 });
      for (let lat = -60; lat <= 60; lat += 30) {
        const r = R * Math.cos((lat * Math.PI) / 180);
        const y = R * Math.sin((lat * Math.PI) / 180);
        const pts = Array.from({ length: 97 }, (_, i) => new THREE.Vector3(r * Math.cos((i / 96) * Math.PI * 2), y, r * Math.sin((i / 96) * Math.PI * 2)));
        world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
      }
      for (let lon = 0; lon < 180; lon += 30) {
        const pts = Array.from({ length: 97 }, (_, i) => {
          const t = (i / 96) * Math.PI * 2;
          return new THREE.Vector3(R * Math.cos(t) * Math.cos((lon * Math.PI) / 180), R * Math.sin(t), R * Math.cos(t) * Math.sin((lon * Math.PI) / 180));
        });
        world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
      }
      // Titik-titik bandara
      const dotGeo = new THREE.SphereGeometry(0.035, 8, 8);
      const dotMat = new THREE.MeshBasicMaterial({ color: 0xf5994a });
      [[-6, 106], [1, 104], [-8, 115], [3, 101], [-5, 120], [14, 121], [35, 139], [25, 55], [51, 0], [40, -74]].forEach(([la, lo]) => {
        const phi = ((90 - la) * Math.PI) / 180;
        const th = ((lo + 180) * Math.PI) / 180;
        const d = new THREE.Mesh(dotGeo, dotMat);
        d.position.set(-R * Math.sin(phi) * Math.cos(th), R * Math.cos(phi), R * Math.sin(phi) * Math.sin(th));
        world.add(d);
      });

      // Cincin rute miring
      const orbit = new THREE.Group();
      orbit.rotation.set(0.35, 0, -0.22);
      scene.add(orbit);
      const ringR = 2.75;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, 0.006, 8, 180), new THREE.MeshBasicMaterial({ color: 0x5996fb, transparent: true, opacity: 0.45 }));
      ring.rotation.x = Math.PI / 2;
      orbit.add(ring);

      // Pesawat low-poly
      const plane = new THREE.Group();
      const white = new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.25, roughness: 0.35, flatShading: true });
      const blue = new THREE.MeshStandardMaterial({ color: 0x1744b0, metalness: 0.2, roughness: 0.4, flatShading: true });
      const orange = new THREE.MeshStandardMaterial({ color: 0xf5994a, metalness: 0.1, roughness: 0.5, flatShading: true });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.62, 6, 10), white);
      body.rotation.z = Math.PI / 2;
      plane.add(body);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.14, 10), blue);
      nose.rotation.z = -Math.PI / 2;
      nose.position.x = 0.44;
      plane.add(nose);
      const wingShape = new THREE.Shape();
      wingShape.moveTo(0.08, 0);
      wingShape.lineTo(-0.12, 0.52);
      wingShape.lineTo(-0.22, 0.52);
      wingShape.lineTo(-0.12, 0);
      const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.018, bevelEnabled: false });
      const wingR = new THREE.Mesh(wingGeo, blue);
      wingR.rotation.x = Math.PI / 2;
      plane.add(wingR);
      const wingL = wingR.clone();
      wingL.rotation.x = -Math.PI / 2;
      plane.add(wingL);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, 0.015), orange);
      tail.position.set(-0.36, 0.11, 0);
      tail.rotation.z = 0.35;
      plane.add(tail);
      const stab = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.012, 0.32), blue);
      stab.position.set(-0.36, 0.02, 0);
      plane.add(stab);
      plane.scale.setScalar(1.25);
      orbit.add(plane);

      // Jejak (contrail) di belakang pesawat
      const trailN = 40;
      const trailGeo = new THREE.BufferGeometry().setFromPoints(Array.from({ length: trailN }, () => new THREE.Vector3()));
      const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xf5994a, transparent: true, opacity: 0.6 }));
      orbit.add(trail);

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

      let mx = 0;
      let my = 0;
      const onMove = (e: PointerEvent) => {
        mx = (e.clientX / window.innerWidth - 0.5) * 2;
        my = (e.clientY / window.innerHeight - 0.5) * 2;
      };
      window.addEventListener("pointermove", onMove, { passive: true });

      let visible = true;
      const io = new IntersectionObserver(([en]) => (visible = en.isIntersecting));
      io.observe(host);

      const clock = new THREE.Clock();
      let raf = 0;
      const frame = () => {
        const t = reduce ? 1.2 : clock.getElapsedTime();
        world.rotation.y = t * 0.08;
        const a = t * 0.32;
        plane.position.set(Math.cos(a) * ringR, Math.sin(t * 0.9) * 0.05, -Math.sin(a) * ringR);
        plane.rotation.set(0.12 + Math.sin(t * 0.7) * 0.05, a + Math.PI / 2, 0.18);
        const pos = trailGeo.attributes.position as InstanceType<typeof THREE.BufferAttribute>;
        for (let i = 0; i < trailN; i++) {
          const b = a - (i + 2) * 0.022;
          pos.setXYZ(i, Math.cos(b) * ringR, Math.sin((t - i * 0.02) * 0.9) * 0.05, -Math.sin(b) * ringR);
        }
        pos.needsUpdate = true;
        scene.rotation.y += (mx * 0.18 - scene.rotation.y) * 0.03;
        scene.rotation.x += (my * 0.08 - scene.rotation.x) * 0.03;
        renderer.render(scene, camera);
        if (!reduce) raf = requestAnimationFrame(loop);
      };
      const loop = () => {
        if (visible && !document.hidden) frame();
        else raf = requestAnimationFrame(loop);
      };
      frame();
      setReady(true);

      cleanup = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        window.removeEventListener("pointermove", onMove);
        scene.traverse((o) => {
          const m = o as unknown as { geometry?: { dispose(): void }; material?: { dispose(): void } };
          m.geometry?.dispose();
          m.material?.dispose();
        });
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return <div ref={ref} aria-hidden="true" className={`${className ?? ""} transition-opacity duration-1000 ${ready ? "opacity-100" : "opacity-0"}`} />;
}
