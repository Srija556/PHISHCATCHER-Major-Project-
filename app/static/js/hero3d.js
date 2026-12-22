// three.js hero: a point-cloud globe with flagged "threat" nodes and arcs being intercepted.
// Renders one static frame under reduced motion; pauses when offscreen or the tab is hidden.
import * as THREE from "../vendor/three.module.min.js";
import { prefersReducedMotion } from "./utils.js";

const canvasHost = document.querySelector("[data-hero-3d]");

function cssColor(name) {
  const rgb = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim().split(/\s+/).map(Number);
  return new THREE.Color(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
}

function fibonacciSphere(count, radius) {
  const pts = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const theta = golden * i;
    pts.push(new THREE.Vector3(Math.cos(theta) * r * radius, y * radius, Math.sin(theta) * r * radius));
  }
  return pts;
}

function init(host) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  } catch {
    return; // WebGL unavailable - the CSS gradient behind the canvas remains.
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute("aria-hidden", "true");

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camera.position.set(0, 0, 9.5);
  const globe = new THREE.Group();
  globe.rotation.x = 0.35;
  scene.add(globe);

  const R = 3;
  const points = fibonacciSphere(1800, R);
  const geo = new THREE.BufferGeometry().setFromPoints(points);
  const dotMat = new THREE.PointsMaterial({ size: 0.035, transparent: true, opacity: 0.75, depthWrite: false });
  globe.add(new THREE.Points(geo, dotMat));

  // Faint inner sphere to give the globe body / occlusion.
  const shellMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.06 });
  globe.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.985, 48, 48), shellMat));

  // Threat nodes (pulsing) and the arcs from "users" to them.
  const threatMat = new THREE.MeshBasicMaterial({ color: 0xd03b3b, transparent: true, opacity: 0.95 });
  const safeMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95 });
  const nodes = [];
  const pick = () => points[(Math.random() * points.length) | 0];
  for (let i = 0; i < 16; i++) {
    const threat = i % 3 === 0;
    const m = new THREE.Mesh(new THREE.SphereGeometry(threat ? 0.06 : 0.045, 12, 12), threat ? threatMat : safeMat);
    m.position.copy(pick());
    m.userData = { threat, phase: Math.random() * Math.PI * 2 };
    globe.add(m);
    nodes.push(m);
  }

  const arcMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55 });
  const arcs = [];
  for (let i = 0; i < 9; i++) {
    const a = nodes[(Math.random() * nodes.length) | 0].position;
    const b = nodes[(Math.random() * nodes.length) | 0].position;
    if (a.distanceTo(b) < 1) continue;
    const mid = a.clone().add(b).multiplyScalar(0.5).normalize().multiplyScalar(R + a.distanceTo(b) * 0.38);
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    const g = new THREE.BufferGeometry().setFromPoints(curve.getPoints(64));
    g.setDrawRange(0, 0);
    const line = new THREE.Line(g, arcMat);
    line.userData = { offset: Math.random(), speed: 0.12 + Math.random() * 0.12 };
    globe.add(line);
    arcs.push(line);
  }

  const applyTheme = () => {
    dotMat.color = cssColor("primary");
    shellMat.color = cssColor("primary");
    safeMat.color = cssColor("accent");
    arcMat.color = cssColor("accent");
  };
  applyTheme();
  document.addEventListener("themechange", applyTheme);

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = host;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  };
  resize();
  new ResizeObserver(resize).observe(host);

  const pointer = { x: 0, y: 0 };
  window.addEventListener("pointermove", (e) => {
    pointer.x = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.y = (e.clientY / window.innerHeight - 0.5) * 2;
  }, { passive: true });

  const reduce = prefersReducedMotion();
  const clock = new THREE.Clock();
  let visible = true;
  let raf = 0;

  const frame = () => {
    const t = clock.getElapsedTime();
    globe.rotation.y = t * 0.08 + pointer.x * 0.25;
    globe.rotation.x = 0.35 + pointer.y * 0.12;
    nodes.forEach((n) => {
      const s = n.userData.threat ? 1 + Math.sin(t * 3 + n.userData.phase) * 0.45 : 1;
      n.scale.setScalar(s);
    });
    arcs.forEach((l) => {
      const p = (t * l.userData.speed + l.userData.offset) % 1;
      l.geometry.setDrawRange(0, Math.floor(p * 65));
    });
    renderer.render(scene, camera);
    if (!reduce && visible) raf = requestAnimationFrame(frame);
  };

  if (reduce) {
    arcs.forEach((l) => l.geometry.setDrawRange(0, 65));
    renderer.render(scene, camera);
    return;
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && !document.hidden;
    cancelAnimationFrame(raf);
    if (visible) raf = requestAnimationFrame(frame);
  }).observe(host);
  document.addEventListener("visibilitychange", () => {
    visible = !document.hidden;
    cancelAnimationFrame(raf);
    if (visible) raf = requestAnimationFrame(frame);
  });
  raf = requestAnimationFrame(frame);
}

if (canvasHost) init(canvasHost);
