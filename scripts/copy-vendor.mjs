// Copies third-party browser builds into app/static/vendor so the app runs without a CDN
// and can keep a strict Content-Security-Policy (script-src 'self').
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "app", "static", "vendor");
mkdirSync(out, { recursive: true });

const files = [
  ["node_modules/gsap/dist/gsap.min.js", "gsap.min.js"],
  ["node_modules/gsap/dist/ScrollTrigger.min.js", "ScrollTrigger.min.js"],
  ["node_modules/lenis/dist/lenis.min.js", "lenis.min.js"],
  ["node_modules/three/build/three.module.min.js", "three.module.min.js"],
];

for (const [src, dest] of files) {
  copyFileSync(join(root, src), join(out, dest));
  console.log(`vendor: ${dest}`);
}
