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
  "node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs": "markdown-it/markdown-it.mjs",
  "node_modules/markdown-it/LICENSE": "markdown-it/LICENSE",
  // Version « legacy » de PDF.js : elle accepte des navigateurs plus anciens.
  "node_modules/pdfjs-dist/legacy/build/pdf.min.mjs": "pdfjs/pdf.min.mjs",
  "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs": "pdfjs/pdf.worker.min.mjs",
  "node_modules/pdfjs-dist/cmaps": "pdfjs/cmaps",
  "node_modules/pdfjs-dist/iccs": "pdfjs/iccs",
  "node_modules/pdfjs-dist/standard_fonts": "pdfjs/standard_fonts",
  "node_modules/pdfjs-dist/wasm": "pdfjs/wasm",
  "node_modules/pdfjs-dist/LICENSE": "pdfjs/LICENSE",
  "node_modules/@fontsource/gloock/files/gloock-latin-400-normal.woff2": "fonts/gloock.woff2",
  "node_modules/@fontsource/gloock/LICENSE": "fonts/gloock-LICENSE",
  "node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2": "fonts/instrument-sans.woff2",
  "node_modules/@fontsource-variable/instrument-sans/LICENSE": "fonts/instrument-sans-LICENSE",
  "node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2": "fonts/jetbrains-mono.woff2",
  "node_modules/@fontsource-variable/jetbrains-mono/LICENSE": "fonts/jetbrains-mono-LICENSE",
};
for (const [from, to] of Object.entries(files)) {
  const dest = new URL(`public/vendor/${to}`, root);
  await mkdir(new URL(".", dest), { recursive: true });
  await cp(new URL(from, root), dest, { recursive: true });
}
console.log("Bibliothèques copiées dans public/vendor");
