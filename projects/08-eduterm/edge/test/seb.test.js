import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { cleanKeys, proves } from "../public/js/seb.js";

const A = "a".repeat(64);
const B = "0123456789abcdef".repeat(4);
const room = { origin: "https://exemple.fr", room: "abcdefghij", keys: [A, B] };
const url = "https://exemple.fr/student?c=abcdefghij";
const hash = (text) => createHash("sha256").update(text).digest("hex");

test("les clés sont nettoyées, dédoublonnées, et refusées si l'une n'a pas 64 chiffres hexadécimaux", () => {
  assert.deepEqual(cleanKeys(` ${A.toUpperCase()}\n${B}; ${A} `), [A, B]);
  assert.deepEqual(cleanKeys("  "), []);
  assert.equal(cleanKeys(`${A}\nabc`), null);
  assert.equal(cleanKeys(Array.from({ length: 6 }, (_, i) => String(i).repeat(64)).join(" ")), null);
  assert.equal(cleanKeys(null), null);
});

test("la preuve est acceptée avec n'importe laquelle des clés, en majuscules ou non", async () => {
  assert.equal(await proves({ url, key: hash(url + B) }, room), true);
  assert.equal(await proves({ url, key: hash(url + A).toUpperCase() }, room), true);
});

test("la preuve est refusée pour une autre clé, une autre séance, une autre page ou un autre site", async () => {
  const signed = (address, key = A) => ({ url: address, key: hash(address + key) });
  assert.equal(await proves(signed(url, "b".repeat(64)), room), false);
  for (const other of ["https://exemple.fr/student?c=zzzzzzzzzz", "https://exemple.fr/?c=abcdefghij", "https://pirate.fr/student?c=abcdefghij", `${url}#x`, "pas une adresse"])
    assert.equal(await proves(signed(other), room), false, other);
  assert.equal(await proves({ url, key: 12 }, room), false);
  assert.equal(await proves({}, room), false);
});
