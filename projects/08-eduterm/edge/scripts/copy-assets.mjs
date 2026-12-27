// Copie les bibliothèques du navigateur (versions épinglées dans package-lock.json) dans public/vendor.
import { cp, mkdir } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const files = {
  "node_modules/v86/build/libv86.mjs": "v86/libv86.mjs",
  "node_modules/v86/build/v86.wasm": "v86/v86.wasm",
  "node_modules/v86/LICENSE": "v86/LICENSE",
  "node_modules/@xterm/xterm/lib/xterm.mjs": "xterm/xterm.mjs",
  "node_modules/@xterm/xterm/css/xterm.css": "xterm/xterm.css",
  "node_modules/@xterm/xterm/LICENSE": "xterm/LICENSE",
};
for (const [from, to] of Object.entries(files)) {
  const dest = new URL(`public/vendor/${to}`, root);
  await mkdir(new URL(".", dest), { recursive: true });
  await cp(new URL(from, root), dest);
}
console.log("Bibliothèques copiées dans public/vendor");
