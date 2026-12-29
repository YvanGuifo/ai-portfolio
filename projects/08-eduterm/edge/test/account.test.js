import assert from "node:assert/strict";
import { pbkdf2Sync } from "node:crypto";
import test from "node:test";
import { cleanLogin, prove, validProof } from "../public/js/account.js";
import { randomText, sameSecret } from "../src/secrets.js";

test("un identifiant est le même quelles que soient les majuscules", () => {
  assert.equal(cleanLogin("  Élise.Martin "), "élise.martin");
  for (const bad of ["ab", "a b c", "x".repeat(61), "a/b/c", null]) assert.equal(cleanLogin(bad), null);
});

test("le mot de passe est étiré avec PBKDF2-SHA256, salé par l'identifiant", async () => {
  const expected = pbkdf2Sync("un mot de passe", "eduterm:elise", 1000, 32, "sha256").toString("hex");
  assert.equal(await prove("Elise", "un mot de passe", 1000), expected);
  assert.ok(validProof(expected));
  assert.ok(!validProof(expected.slice(1)) && !validProof(null));
});

test("les secrets sont longs, dans l'alphabet prévu, et comparés entièrement", async () => {
  assert.match(randomText(40), /^[a-hjkmnp-z2-9]{40}$/);
  assert.equal(await sameSecret("abc", "abc"), true);
  assert.equal(await sameSecret("abc", "abd"), false);
});
