import assert from "node:assert/strict";
import test from "node:test";
import { MAX_ANSWER, answerTime, answered, chooseQuestions, shownQuiz } from "../src/questions.js";

const first = () => 0;
const ok = (...list) => list.map((cmd) => ({ cmd, code: 0 }));
const about = (questions) => questions.map((q) => q.about);

test("trois questions sur trois commandes différentes de l'étudiant", () => {
  const commands = [...ok("ls -la", "cd tp", "mkdir -p tp/src", "grep -r main src | sort > liste.txt", "chmod 644 notes.txt"), { cmd: "cp absent.txt tp", code: 1 }];
  for (let seed = 0; seed < 12; seed += 1) {
    const questions = chooseQuestions(commands, "", (n) => seed % n);
    assert.deepEqual(about(questions), ["Explication", "Diagnostic", "Adaptation"]);
    assert.equal(new Set(questions.map((q) => q.cmd)).size, 3);
    assert.equal(questions[1].cmd, "cp absent.txt tp");
    assert.match(questions[1].text, /code d'erreur 1\./);
    assert.ok(questions.every((q) => q.hint && !/^(ls|cd)/.test(q.cmd)));
  }
  assert.deepEqual(about(chooseQuestions(commands.slice(0, 5), "", first)), ["Explication", "Justification", "Adaptation"], "sans erreur, une question de choix");
});

test("un code 1 normal, une faute de frappe ou Ctrl+C ne sont pas des erreurs à expliquer", () => {
  const commands = [["grep x f", 1], ["diff a b", 1], ["[ -f x ]", 1], ["sl", 127], ["sleep 100", 130], ["cat -n f", 0]].map(([cmd, code]) => ({ cmd, code }));
  assert.ok(!about(chooseQuestions(commands, "", first)).includes("Diagnostic"));
  assert.ok(about(chooseQuestions([{ cmd: "grep x absent", code: 2 }], "", first)).includes("Diagnostic"));
});

test("peu ou pas de commandes : les questions portent sur le TP entier", () => {
  const none = chooseQuestions(ok("ls", "cd /tmp", "clear", "x".repeat(1001)), "", first);
  assert.equal(none.length, 3);
  assert.ok(none.every((q) => !q.cmd));
  const one = chooseQuestions(ok("mkdir tp", "mkdir tp"), "", first);
  assert.deepEqual(one.map((q) => q.cmd), ["mkdir tp", undefined, undefined], "une commande répétée compte une fois");
  assert.ok(chooseQuestions(ok("mkdir tp"), "mkdir tp\r", first).every((q) => !q.cmd), "commande tapée par l'enseignant");
});

test("le changement proposé correspond à la commande", () => {
  const change = (cmd) => {
    // Seul « touch » précède : la dernière question porte sur `cmd`.
    const seen = new Set();
    for (let seed = 0; seed < 8; seed += 1)
      for (const q of chooseQuestions(ok("touch a", "touch b", cmd), "", (n) => (n === 3 ? 1 : seed % n))) if (q.about === "Adaptation" && q.cmd === cmd) seen.add(q.text);
    return [...seen].join("\n");
  };
  assert.match(change("echo a >> f"), /remplaçais >> par >/);
  assert.doesNotMatch(change("echo a >> f"), /relançais/);
  assert.match(change("echo a > f"), /relançais/);
  assert.match(change("ps aux | wc"), /dernier \|/);
  assert.match(change("rm *.o"), /motif qui contient \*/);
  assert.match(change("chmod 755 f"), /seul le propriétaire/);
  assert.match(change("cut -d: f"), /l'option -d \?/);
  assert.match(change("tar --create f"), /l'option --create \?/);
  assert.match(change("make 2> /dev/null || exit"), /100 fichiers/, "ni redirection de fichier, ni tube");
  assert.match(change("echo 'a | b > c * -x'"), /100 fichiers/, "les symboles entre guillemets ne comptent pas");
});

test("le temps suit la majoration de l'étudiant", () => {
  assert.equal(answerTime(0), 360_000);
  assert.equal(answerTime(20), 480_000);
});

test("les réponses sont contrôlées, un collage reste signalé, et les pistes ne partent pas", () => {
  const quiz = { ends: 5, questions: chooseQuestions(ok("mkdir -p a"), "", first), answers: ["", "", ""], pasted: [false, false, false], sent: null };
  const one = answered(quiz, { answers: ["a", "b", ""], pasted: [false, true, false] });
  assert.deepEqual(one.answers, ["a", "b", ""]);
  assert.deepEqual(answered(one, { answers: ["a", "b", "c"], pasted: [false, false, false] }).pasted, [false, true, false]);
  for (const bad of [{}, { answers: ["a"], pasted: [false] }, { answers: ["a", "b", 3], pasted: [false, false, false] },
    { answers: ["a", "b", "x".repeat(MAX_ANSWER + 1)], pasted: [false, false, false] }, { answers: ["a", "b", "c"], pasted: [0, 0, 0] }]) assert.equal(answered(quiz, bad), null);
  assert.doesNotMatch(JSON.stringify(shownQuiz(quiz)), /hint|about|pasted/);
});
