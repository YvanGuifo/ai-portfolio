import assert from "node:assert/strict";
import test from "node:test";
import {
  EXTRA_TIME, cleanCode, duration, homeDue, personalEnd, showCode, validExtra,
  addBlock, cleanDates, cleanReason, commonBlocks, program, repeats,
  Tracker, attention, cleanMessage, failures, compareCommands, compareFiles, isNewCommand, isPaste, parseFingerprint, formatLeft, reached, validEvents, validFiles, validMinutes, validRecords, validStart, validKeep, eraseTime, Resync, pauseBefore, sessionState, isClosed, prolonged, minutesIn, validScene,
} from "../public/js/journal.js";

const b64 = (s) => Buffer.from(s).toString("base64");
const osc = (n, code, cwd, cmd) => `\x1b]6973;${n};${code};${b64(cwd)};${b64(cmd)}\x07`;
const feed = (tracker, text) => { for (const b of Buffer.from(text)) tracker.push(b); };

test("le suivi extrait les commandes et remet le compteur d'octets à zéro", () => {
  const seen = [];
  const t = new Tracker((r) => seen.push(r));
  feed(t, `abc${osc(3, 1, "/home/étu", "ls 'é'")}$ `);
  assert.deepEqual(seen, [{ n: 3, code: 1, cwd: "/home/étu", cmd: "ls 'é'" }]);
  assert.deepEqual(t.position, { marks: 1, bytes: 2 });
});

test("les couleurs et les séquences étrangères ne créent pas de repère", () => {
  const t = new Tracker(() => assert.fail("aucune commande attendue"));
  feed(t, "\x1b[1;32mok\x1b[0m\x1b]0;titre\x07\x1b]6973;1;0;***;***\x07");
  assert.equal(t.marks, 0);
});

test("une séquence interrompue par une autre est ignorée", () => {
  const seen = [];
  const t = new Tracker((r) => seen.push(r.cmd));
  feed(t, `\x1b]6973;1;0${osc(2, 0, "/", "pwd")}`);
  assert.deepEqual(seen, ["pwd"]);
});

test("un repère compare d'abord les commandes, puis les octets", () => {
  assert.equal(reached({ marks: 2, bytes: 0 }, { marks: 1, bytes: 900 }), true);
  assert.equal(reached({ marks: 1, bytes: 899 }, { marks: 1, bytes: 900 }), false);
  assert.equal(reached({ marks: 0, bytes: 9999 }, { marks: 1, bytes: 0 }), false);
});

test("Entrée à vide ne compte pas comme une commande", () => {
  assert.equal(isNewCommand(null, { n: 0 }), false);
  assert.equal(isNewCommand({ n: 4, cmd: "ls" }, { n: 4, cmd: "ls" }), false);
  assert.equal(isNewCommand({ n: 1, cmd: "whoami" }, { n: 1, cmd: "su" }), true); // retour d'un shell root
  assert.equal(isNewCommand({ n: 4 }, { n: 5 }), true);
});

test("collage : un bloc de texte alerte, pas la frappe ni les touches spéciales", () => {
  assert.equal(isPaste("a"), false);
  assert.equal(isPaste("\x1b[1;5C\x1b[1;5C\x1b[1;5C"), false);
  assert.equal(isPaste("cat /etc/passwd\r"), true);
});

test("le journal reçu est contrôlé", () => {
  assert.equal(validEvents([[0, 12, 5, 3, "l"]]), true);
  assert.equal(validEvents([[0, 12, 5, 3, null, 7]]), true);
  assert.equal(validEvents([[0, 12, 5, 3, "l", "binôme"]]), true);
  assert.equal(validEvents([[0, 12, 5, 3, "l", "enseignant"]]), false); // seul le relais attribue une touche à l'enseignant
  for (const bad of [[], "x", [[0, 1, 2, 3]], [[-1, 0, 0, 0, "a"]], [[0, 0, 0, 0, ""]], [[0, 0, 0, 0, null]], [[0, 0, 0, 0, "a", 1]]])
    assert.equal(validEvents(bad), false, JSON.stringify(bad));
  assert.equal(validFiles([["a", "644", "x"]]), true);
  assert.equal(validFiles([["a", 644, "x"]]), false);
});

test("l'empreinte se lit même avec des espaces dans les noms", () => {
  assert.deepEqual(parseFingerprint(`644 abc ${b64("./mon fichier")}\r\n`), [["./mon fichier", "644", "abc"]]);
});

test("la comparaison nomme chaque fichier en cause", () => {
  assert.deepEqual(
    compareFiles([["a", "644", "1"], ["b", "644", "2"], ["c", "644", "3"]], [["a", "644", "1"], ["b", "600", "2"], ["d", "644", "4"]]),
    [
      { path: "b", kind: "contenu ou droits différents" },
      { path: "c", kind: "absent de la relecture" },
      { path: "d", kind: "non déclaré" },
    ],
  );
});

test("la comparaison des commandes donne la première divergence", () => {
  const ls = { cmd: "ls", code: 0 };
  assert.equal(compareCommands([ls], [ls]), null);
  assert.deepEqual(compareCommands([ls, { cmd: "id", code: 0 }], [ls]), { index: 1, declared: { cmd: "id", code: 0 }, replayed: null });
  assert.equal(compareCommands([{ cmd: "ls", code: 1 }], [ls]).index, 0);
});

test("les listes de commandes reçues sont bornées", () => {
  const ok = { n: 1, code: 0, cwd: "/", cmd: "ls" };
  assert.ok(validRecords([ok]));
  assert.ok(!validRecords([]));
  assert.ok(!validRecords([null]));
  assert.ok(!validRecords([{ ...ok, cmd: "x".repeat(4001) }]));
  assert.ok(!validRecords(Array(101).fill(ok)));
});

test("après une divergence, la relecture attend le repère recalé", () => {
  const sync = new Resync();
  assert.ok(!sync.reached({ marks: 3, bytes: 10 }, { marks: 5, bytes: 10 }));
  sync.miss({ marks: 3, bytes: 10 }, { marks: 5, bytes: 14 });
  assert.ok(sync.reached({ marks: 3, bytes: 11 }, { marks: 5, bytes: 15 }));
  assert.ok(!sync.reached({ marks: 3, bytes: 11 }, { marks: 6, bytes: 2 }));
  assert.ok(sync.reached({ marks: 4, bytes: 2 }, { marks: 6, bytes: 2 }));
  assert.ok(sync.reached({ marks: 7, bytes: 0 }, { marks: 7, bytes: 0 })); // retard rattrapé
  assert.ok(!sync.reached({ marks: 7, bytes: 0 }, { marks: 8, bytes: 0 }));
});

test("Ctrl+C et la touche qui suit Échap gardent leur délai", () => {
  const before = [0, 0, 1000, 0, "a"];
  assert.equal(pauseBefore([0, 5, 1500, 100, "b"], before), 0);
  assert.equal(pauseBefore([0, 5, 1500, 100, "\x03"], before), 480);
  assert.equal(pauseBefore([0, 5, 90_000, 0, "\x03"], before), 1200);
  assert.equal(pauseBefore([0, 5, 1100, 0, ":"], [0, 0, 1000, 0, "\x1b"]), 100);
});

test("la durée d'un TP noté est un nombre entier de minutes, de 1 à 480", () => {
  for (const good of [1, 90, 480]) assert.equal(validMinutes(good), true, String(good));
  for (const bad of [0, -5, 481, 1.5, "90", null, undefined, NaN]) assert.equal(validMinutes(bad), false, String(bad));
});

test("le temps majoré se compte par heure d'épreuve et suit les prolongations", () => {
  const hour = 3_600_000;
  assert.equal(personalEnd(1000, 1000 + 1.5 * hour, 20), 1000 + 2 * hour, "tiers temps : 1 h 30 devient 2 h");
  assert.equal(personalEnd(0, 2 * hour, 60), 4 * hour);
  assert.equal(personalEnd(0, hour, 0), hour);
  assert.equal(personalEnd(0, hour + 300_000, 20) - personalEnd(0, hour, 20), 400_000, "5 minutes de plus en donnent 6 min 40 s");
  assert.equal(personalEnd(1000, null, 20), null, "sans limite, pas de majoration");
  for (const [value] of EXTRA_TIME) assert.equal(validExtra(value), true);
  for (const bad of [1, -20, 120, "20", null, undefined, NaN]) assert.equal(validExtra(bad), false, String(bad));
});

test("le temps restant s'affiche en heures, minutes et secondes", () => {
  assert.deepEqual([5_345_000, 299_001, 59_000, 0, -4000].map(formatLeft), ["1:29:05", "5:00", "0:59", "0:00", "0:00"]);
});

test("une séance est programmée, en cours ou passée selon son horaire", () => {
  const s = { starts: 1000, until: 2000, graded: false, online: 0 };
  assert.equal(sessionState(s, 999), "planned");
  assert.equal(sessionState({ ...s, online: 1 }, 999), "planned", "un étudiant en avance ne démarre pas la séance");
  assert.equal(sessionState(s, 1000), "current");
  assert.equal(sessionState(s, 2000), "past");
  assert.equal(sessionState({ ...s, online: 1 }, 2000), "past", "une page restée ouverte ne prolonge pas la séance");
  assert.equal(sessionState({ ...s, graded: true }, 9000), "current");
  assert.equal(sessionState({ ...s, until: null }, 7_200_999), "current");
  assert.equal(sessionState({ ...s, until: null }, 7_201_000), "past");
  assert.equal(sessionState({ ...s, until: null, online: 1 }, 7_201_000), "current");
});

test("l'accès n'est ouvert qu'aux heures de la séance, sauf TP noté, modèle ou ancienne classe", () => {
  const s = { starts: 1000, until: 2000, graded: 0, model: 0 };
  assert.deepEqual([999, 1000, 1999, 2000].map((now) => isClosed(s, now)), [true, false, false, true]);
  assert.equal(isClosed({ ...s, graded: 1 }, 5000), false);
  assert.equal(isClosed({ ...s, model: 1 }, 5000), false);
  assert.equal(isClosed({ ...s, until: null }, 5000), false);
});

test("prolonger ajoute à la fin prévue, ou compte depuis maintenant si la séance est finie", () => {
  const min = 60_000;
  const s = { starts: 0, until: 90 * min };
  assert.deepEqual(prolonged(s, 15, 80 * min), [0, 105 * min]);
  assert.deepEqual(prolonged(s, 15, 100 * min), [0, 115 * min], "même séance si elle vient de finir");
  assert.deepEqual(prolonged(s, 15, 150 * min), [150 * min, 165 * min], "une heure après, c'est une nouvelle date");
});

test("les minutes de présence se comptent date par date", () => {
  const min = 60_000;
  const visits = [{ came: 10 * min, gone: 40 * min }, { came: 50 * min, gone: null }, { came: 1000 * min, gone: 1020 * min }];
  assert.equal(minutesIn(visits, [0, 90 * min]), 30);
  assert.equal(minutesIn(visits, [30 * min, 1010 * min]), 20, "une visite à cheval compte pour sa part");
  assert.equal(minutesIn(visits, [2000 * min, 3000 * min]), 0);
});

test("une touche tapée des mois après la création de la machine est acceptée", () => {
  const months = 200 * 86_400_000;
  assert.equal(validEvents([[1, 1, months, 0, "a"]]), true);
  assert.equal(validEvents([[1, 1, 1e12, 0, "a"]]), false);
});

test("le début d'une séance est une date plausible", () => {
  const now = 1_800_000_000_000;
  assert.ok(validStart(now + 86_400_000, now));
  for (const bad of [NaN, null, "2026", 1.5, -1, now + 3 * 366 * 86_400_000]) assert.ok(!validStart(bad, now));
});

test("la durée de conservation est absente ou choisie dans la liste", () => {
  for (const good of [null, 30, 365]) assert.equal(validKeep(good), true, String(good));
  for (const bad of [undefined, 0, 1, "30", 31, NaN]) assert.equal(validKeep(bad), false, String(bad));
});

test("l'effacement compte depuis la fin prévue, et laisse toujours 24 h", () => {
  const day = 86_400_000;
  const now = 1_800_000_000_000;
  assert.equal(eraseTime(now + day, 30, now), now + 31 * day);
  assert.equal(eraseTime(now - 60 * day, 30, now), now + day);
  assert.equal(eraseTime(now, null, now), null);
});

test("un étudiant est signalé après 5 minutes sans activité ou 3 échecs de suite", () => {
  const now = 10_000_000;
  const student = { online: true, submitted: null, last: now, fails: 0 };
  assert.equal(attention(student, now), "");
  assert.equal(attention({ ...student, last: now - 299_999 }, now), "");
  assert.equal(attention({ ...student, last: now - 300_000 }, now), "sans activité depuis 5 min");
  assert.equal(attention({ ...student, fails: 2 }, now), "");
  assert.equal(attention({ ...student, fails: 3 }, now), "3 commandes échouées de suite");
  // Absent ou déjà rendu : rien à signaler.
  assert.equal(attention({ ...student, last: 0, online: false }, now), "");
  assert.equal(attention({ ...student, last: 0, submitted: now }, now), "");
});

test("les échecs de suite s'arrêtent à la première réussite ou à un Ctrl+C", () => {
  assert.equal(failures([]), 0);
  assert.equal(failures([0, 1, 1]), 0);
  assert.equal(failures([1, 127, 0, 1]), 2);
  assert.equal(failures([1, 130, 1]), 1);
  assert.equal(failures([1, 2, 1]), 3);
});

test("un message vide, trop long ou qui n'est pas du texte est refusé", () => {
  assert.equal(cleanMessage("  Page 3\n"), "Page 3");
  assert.equal(cleanMessage("a".repeat(500)).length, 500);
  for (const bad of ["", "   ", "a".repeat(501), null, undefined, 3, { length: 2 }]) assert.equal(cleanMessage(bad), "");
});

test("durée d'une sortie de la page", () => {
  assert.equal(duration(-5), "0 s");
  assert.equal(duration(59_400), "59 s");
  assert.equal(duration(59_600), "1 min 0 s");
  assert.equal(duration(200_000), "3 min 20 s");
});

test("le code de reprise s'affiche en deux blocs et se relit quelle que soit la façon de le taper", () => {
  assert.equal(showCode("abcde23456"), "abcde-23456");
  for (const typed of ["abcde-23456", " ABCDE 23456 ", "abcde23456"]) assert.equal(cleanCode(typed), "abcde23456");
  assert.equal(cleanCode(undefined), "");
  assert.equal(cleanCode("é".repeat(9) + "a".repeat(50)).length, 20);
});

test("le dossier est enregistré après une pause, ou toutes les 2 minutes sans pause", () => {
  const due = (dirty, sinceKey, sinceSave) => homeDue({ dirty, touched: 1e6 - sinceKey, homeAt: 1e6 - sinceSave }, 1e6);
  assert.equal(due(false, 1e5, 1e6), false);
  assert.equal(due(true, 5000, 170_000), false);
  assert.equal(due(true, 5000, 181_000), true);
  assert.equal(due(true, 100, 200_000), false);
  assert.equal(due(true, 100, 301_000), true);
});

test("un décor vient de la liste, jamais d'un nom hérité ni d'un chemin", () => {
  for (const name of ["massif", "foret", "archipel", "ville", "dunes"]) assert.equal(validScene(name), true, name);
  for (const name of ["", "toString", "__proto__", "../massif", null, 1, ["massif"]]) assert.equal(validScene(name), false, String(name));
});

test("le motif d'un appel vient de la liste, avec une précision courte et facultative", () => {
  assert.deepEqual(cleanReason({ kind: "bloque" }), { kind: "bloque", text: "" });
  assert.deepEqual(cleanReason({ kind: "sujet", text: "  question 3 " }), { kind: "sujet", text: "question 3" });
  assert.deepEqual(cleanReason({ kind: "fini", text: "x".repeat(200) }).text.length, 200);
  for (const bad of [{}, { kind: "autre" }, { kind: "constructor" }, { kind: ["bloque"] }, { kind: "bloque", text: 3 }, { kind: "bloque", text: "x".repeat(201) }])
    assert.equal(cleanReason(bad), null, JSON.stringify(bad));
});

test("le programme en cause est le dernier de la ligne, ou rien si on ne peut pas le dire", () => {
  for (const [cmd, name] of [
    ["chmod 700 prive", "chmod"], ["LANG=C /usr/bin/ls -l", "ls"], ["cat a | sort | uniq -c", "uniq"], ["cd /tmp; ls absent", "ls"],
    ["./script.sh", "script.sh"], ["echo 'a | b; c'", "echo"], ["find . -name '*.txt' -exec rm {} \\;", "find"], ["cat <<EOF\nrm x\nEOF", "cat"],
    ["g++ a.cpp", "g++"], ["ls 2>&1", "ls"],
    ["mkdir a && cd a", ""], ["false || ls", ""], ["! grep x a", ""], ["echo $(ls | wc -l)", ""], ["for i in 1 2; do ls; done", ""], ["[ -f a ]", ""],
    ["test -f a", ""], ["\"mon script\"", ""], ["> vide", ""], ["", ""], ["A=1", ""], ["ls " + "x".repeat(500), ""],
  ]) assert.equal(program(cmd), name, cmd);
});

test("un étudiant bloque sur un programme jusqu'à ce que ce programme réussisse", () => {
  const after = (...list) => list.map(([cmd, code], ts) => ({ cmd, code, ts })).reduce(addBlock, []);
  assert.deepEqual(after(["chmod z", 1], ["ls", 0]), [{ name: "chmod", code: 1, ts: 0 }]);
  assert.deepEqual(after(["chmod z", 1], ["chmod y", 2]), [{ name: "chmod", code: 2, ts: 1 }]);
  assert.deepEqual(after(["chmod z", 1], ["chmod 700 a", 0]), []);
  assert.deepEqual(after(["chmod z", 1], ["chmod 700 a", 130]), [{ name: "chmod", code: 1, ts: 0 }], "Ctrl+C ne dit rien");
  assert.deepEqual(after(["grep x a", 1], ["diff a b", 1]), [], "ne rien trouver n'est pas échouer");
  assert.deepEqual(after(["grep x absent", 2]), [{ name: "grep", code: 2, ts: 0 }]);
});

test("un blocage est commun à partir de 3 étudiants en ligne, dans les 10 dernières minutes", () => {
  const now = 10_000_000;
  const on = (name, code = 1, ago = 0) => ({ online: true, submitted: null, blocks: [{ name, code, ts: now - ago }] });
  assert.deepEqual(commonBlocks([on("chmod"), on("chmod")], now), [], "à deux, on devinerait de qui il s'agit");
  assert.deepEqual(commonBlocks([on("chmod"), on("chmod"), on("chmod", 127)], now), [{ name: "chmod", count: 3, missing: false }]);
  assert.deepEqual(commonBlocks([on("gdb", 127), on("gdb", 127), on("gdb", 127)], now), [{ name: "gdb", count: 3, missing: true }]);
  for (const out of [on("chmod", 1, 600_000), { ...on("chmod"), online: false }, { ...on("chmod"), submitted: 5 }])
    assert.deepEqual(commonBlocks([on("chmod"), on("chmod"), out], now), []);
  const many = ["a", "b", "c", "d", "e", "f"].flatMap((n) => [on(n), on(n), on(n)]);
  assert.deepEqual(commonBlocks([...many, on("f")], now).map((b) => b.name), ["f", "a", "b", "c", "d"]);
});

test("les dates suivantes sont à venir, triées et sans chevauchement", () => {
  const H = 3_600_000;
  assert.deepEqual(cleanDates([], 0, 0), []);
  assert.deepEqual(cleanDates([[9 * H, 60], [5 * H, 120]], 5 * H, H), [[5 * H, 7 * H], [9 * H, 10 * H]]);
  assert.deepEqual(cleanDates([[7 * H, 60], [5 * H, 120]], 5 * H, H), [[5 * H, 7 * H], [7 * H, 8 * H]], "deux séances peuvent se suivre");
  for (const bad of [null, "x", [[5 * H]], [[5 * H, 0]], [["5", 60]], [[H, 60]], [[4 * H, 60]], [[6 * H, 60], [6 * H, 60]], [[6 * H, 90], [7 * H, 60]], [5 * H]])
    assert.equal(cleanDates(bad, 5 * H, H), null, JSON.stringify(bad));
  const n = (count) => Array.from({ length: count }, (_, i) => [(10 + i) * H, 30]);
  assert.equal(cleanDates(n(60), H, H).length, 60);
  assert.equal(cleanDates(n(61), H, H), null);
});

test("les dates répétées gardent le jour et l'heure, même après un changement d'heure", () => {
  const starts = new Date(2027, 2, 16, 8, 30).getTime(); // mardi, avant le passage à l'heure d'été
  const shown = (list) => list.map((ts) => new Date(ts)).map((d) => [d.getMonth() + 1, d.getDate(), d.getDay(), d.getHours(), d.getMinutes()]);
  assert.deepEqual(shown(repeats(starts, 1, "2027-04-06")), [[3, 23, 2, 8, 30], [3, 30, 2, 8, 30], [4, 6, 2, 8, 30]]);
  assert.deepEqual(shown(repeats(starts, 2, "2027-04-06")), [[3, 30, 2, 8, 30]]);
  assert.deepEqual(shown(repeats(starts, 0, "2027-04-08")), [[4, 8, 4, 8, 30]]);
  assert.deepEqual(repeats(starts, 0, "2027-03-16"), []);
  assert.deepEqual(repeats(starts, 1, "2027-03-20"), []);
  assert.deepEqual(repeats(starts, 1, ""), []);
  assert.equal(repeats(starts, 1, "2099-01-01").length, 61, "borné : le relais refusera au-delà de 60");
});
