import assert from "node:assert/strict";
import test from "node:test";
import { MAX_LISTED, checkClass, classText, compareClass, decodeText, findListed, matriculeKey, parseClass, sameName } from "../public/js/classlist.js";

const CLASS = [["00123", "Zoé Durand"], ["A-45", "Karim Benali"]];

test("la liste se lit quel que soit le tableur, et ne garde que matricule et nom", () => {
  for (const text of [
    "matricule;nom\n00123;Zoé Durand\nA-45;Karim Benali",
    "\ufeffNom;Prénom;Courriel;N° étudiant\r\nDurand;Zoé;z@ecole.example;00123\r\nBenali;Karim;k@ecole.example;A-45\r\n",
    'Matricule,"Prénom","Nom de famille",Date de naissance\n00123,Zoé,"Durand",01/02/2004\nA-45,Karim,Benali,03/04/2004\n',
    "00123\tZoé\tDurand\nA-45\tKarim\tBenali",
    "Zoé Durand;00123;z@ecole.example\n\nKarim Benali;A-45;k@ecole.example",
  ]) assert.deepEqual(parseClass(text), { list: CLASS }, text);
  assert.deepEqual(parseClass(classText(CLASS)), { list: CLASS }, "le texte affiché se relit à l'identique");
  assert.deepEqual(parseClass("  \n"), { list: [] });
  assert.deepEqual(parseClass('matricule;nom\n7;"Dupont; ""Jo"""').list, [["7", 'Dupont "Jo"']]);
});

test("une liste douteuse est refusée avec la raison", () => {
  assert.match(parseClass("Durand;Zoé\nBenali;Karim").error, /matricules introuvable/);
  assert.match(parseClass("matricule;nom\n").error, /que des titres/, "sinon la liste serait retirée par erreur");
  assert.match(parseClass("matricule;groupe\n1;B").error, /noms introuvable/);
  assert.match(parseClass("matricule;nom\n1;Zoé\n;Karim").error, /étudiant 2 : il manque/);
  assert.match(parseClass("matricule;nom\n0012;Zoé\n12;Karim").error, /12 est à la fois celui de Zoé et de Karim/);
  assert.match(checkClass(Array.from({ length: MAX_LISTED + 1 }, (_, i) => [`${i}`, "x y"])).error, /300 étudiants au plus/);
  for (const bad of [null, "x", [null], [[1, 2]], [["1", "x".repeat(61)]], [["-", "Zoé"]]]) assert.ok(checkClass(bad).error, JSON.stringify(bad));
});

test("un fichier Excel français se lit, un classeur est refusé", () => {
  assert.equal(decodeText(new TextEncoder().encode("Zoé")), "Zoé");
  assert.equal(decodeText(new Uint8Array([0x5a, 0x6f, 0xe9])), "Zoé");
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x5a, 0, 0x6f, 0, 0xe9, 0])), "Zoé");
  assert.throws(() => decodeText(new Uint8Array([0x50, 0x4b, 3, 4])), /format CSV/);
});

test("l'étudiant est reconnu par son matricule et un mot de son nom", () => {
  assert.equal(matriculeKey(" 00123 "), "123");
  assert.equal(matriculeKey("a 45"), matriculeKey("A-45"));
  assert.equal(matriculeKey("000"), "0");
  assert.deepEqual(findListed(CLASS, "DURAND Zoe", "123"), CLASS[0]);
  assert.deepEqual(findListed(CLASS, "karim", "a45"), CLASS[1]);
  assert.equal(findListed(CLASS, "Karim Benali", "00123"), undefined, "le matricule d'un autre");
  assert.equal(findListed(CLASS, "Zoé Durand", "999"), undefined);
  assert.equal(sameName("A. Martin", "A. Dupont"), false, "une initiale ne suffit pas");
  assert.equal(sameName("李雷", "李雷"), true);
});

test("absents et hors liste", () => {
  const { absent, isListed } = compareClass(CLASS, [{ matricule: "123" }, { matricule: "999" }, { matricule: null }]);
  assert.deepEqual(absent, [CLASS[1]]);
  assert.equal(isListed({ matricule: "123" }), true);
  assert.equal(isListed({ matricule: "999" }), false);
});
