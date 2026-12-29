import assert from "node:assert/strict";
import test from "node:test";
import { cleanName, cleanUrl, framable, isPdf } from "../public/js/course.js";

test("seules les adresses https d'un autre site sont acceptées", () => {
  assert.equal(cleanUrl(" https://exemple.fr/cours?p=2#a ", "eduterm.dev"), "https://exemple.fr/cours?p=2#a");
  for (const bad of ["http://exemple.fr", "javascript:alert(1)", "data:text/html,x", "exemple.fr", "", null, 3, "https://moi:secret@exemple.fr", "https://eduterm.dev/seances", `https://exemple.fr/${"a".repeat(2000)}`])
    assert.equal(cleanUrl(bad, "eduterm.dev"), null, String(bad));
});

test("un site qui refuse l'affichage intégré est reconnu", () => {
  const origin = "https://eduterm.dev";
  const ok = (headers) => framable(new Headers(headers), origin);
  assert.equal(ok({}), true);
  assert.equal(ok({ "X-Frame-Options": "SAMEORIGIN" }), false);
  assert.equal(ok({ "Content-Security-Policy": "default-src 'self'; frame-ancestors 'self'" }), false);
  assert.equal(ok({ "Content-Security-Policy": "frame-ancestors 'none'" }), false);
  assert.equal(ok({ "Content-Security-Policy": "script-src 'none'" }), true);
  assert.equal(ok({ "Content-Security-Policy": "frame-ancestors https://eduterm.dev", "X-Frame-Options": "DENY" }), true);
  assert.equal(ok({ "Content-Security-Policy": "frame-ancestors *, frame-ancestors 'self'" }), false);
});

test("un PDF est reconnu à son contenu, et le nom est borné", () => {
  assert.equal(isPdf(new TextEncoder().encode("%PDF-1.7\n")), true);
  assert.equal(isPdf(new TextEncoder().encode("<html>")), false);
  assert.equal(isPdf(new Uint8Array()), false);
  assert.equal(cleanName(`  ${"a".repeat(90)}`).length, 80);
  assert.equal(cleanName(undefined), "");
});
