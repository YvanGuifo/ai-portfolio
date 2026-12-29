// Sujets individualisés : règles communes au navigateur, au relais et aux tests. Aucun accès au DOM ni au réseau.
//
// Une réserve est une liste d'exercices, chacun avec une ou plusieurs variantes. Chaque étudiant reçoit une variante
// par exercice. Dans un texte, {port:8000-8999} ou {fruit:pomme|poire} tire une valeur ; {port} la répète.

export const MAX_EXERCISES = 10;
export const MAX_VARIANTS = 10;
export const MAX_TEXT = 2000;
export const MAX_ANSWER = 1000;
export const MAX_RESERVE = 1_000_000; // octets envoyés
const MAX_VALUES = 10;

// ${port} appartient au shell. Un nom suivi de « : » est réservé aux valeurs ; {print}, {} et {1..5} restent tels quels.
const NAME = "[\\p{L}][\\p{L}\\p{N}_]{0,19}";
const DEFINED = new RegExp(`(?<!\\$)\\{(${NAME}):([^{}\\n]*)\\}`, "gu");
const USED = new RegExp(`(?<!\\$)\\{(${NAME})(?::[^{}\\n]*)?\\}`, "gu");

const isId = (value) => typeof value === "string" && /^[a-z0-9]{1,12}$/.test(value);

/** Choix possibles d'une valeur : { min, max } ou { list }, ou null si elle est mal écrite. */
function choices(rule) {
  const range = rule.match(/^\s*(\d{1,9})\s*-\s*(\d{1,9})\s*$/);
  if (range) {
    const [min, max] = [Number(range[1]), Number(range[2])];
    return min < max ? { min, max } : null;
  }
  const list = rule.split("|").map((v) => v.trim());
  return list.length > 1 && list.every(Boolean) && new Set(list).size === list.length ? { list } : null;
}

const definitions = ({ text, answer }) => [...`${text}\n${answer}`.matchAll(DEFINED)].map(([token, name, rule]) => ({ token, name, rule: choices(rule) }));

/** Contrôle une réserve : { reserve } nettoyée, ou { error } à montrer à l'enseignant. */
export function checkReserve(data) {
  if (!Array.isArray(data) || data.length > MAX_EXERCISES) return { error: `${MAX_EXERCISES} exercices au plus` };
  const reserve = [];
  for (const [i, exercise] of data.entries()) {
    const { id, name, exam, variants } = exercise ?? {};
    const where = `Exercice ${i + 1}`;
    if (!isId(id) || reserve.some((e) => e.id === id) || typeof name !== "string" || name.length > 80 || typeof exam !== "boolean" || !Array.isArray(variants))
      return { error: `${where} : données invalides` };
    if (!variants.length || variants.length > MAX_VARIANTS) return { error: `${where} : il faut de 1 à ${MAX_VARIANTS} variantes` };
    const kept = [];
    for (const [j, variant] of variants.entries()) {
      const { id, text, answer } = variant ?? {};
      const here = `${where}, variante ${j + 1}`;
      if (!isId(id) || kept.some((v) => v.id === id) || typeof text !== "string" || typeof answer !== "string") return { error: `${here} : données invalides` };
      if (!text.trim()) return { error: `${here} : l'énoncé est vide` };
      if (text.length > MAX_TEXT || answer.length > MAX_ANSWER) return { error: `${here} : texte trop long` };
      const found = definitions({ text, answer });
      const wrong = found.find((d) => !d.rule);
      if (wrong) return { error: `${here} : ${wrong.token} est mal écrit. Exemples : {port:8000-8999} ou {fruit:pomme|poire}` };
      const twice = found.find((d, k) => found.findIndex((other) => other.name === d.name) !== k);
      if (twice) return { error: `${here} : {${twice.name}} est défini deux fois. Pour répéter la même valeur, écris seulement {${twice.name}}` };
      if (found.length > MAX_VALUES) return { error: `${here} : ${MAX_VALUES} valeurs au plus` };
      kept.push({ id, text: text.trim(), answer: answer.trim() });
    }
    reserve.push({ id, name: name.trim(), exam, variants: kept });
  }
  return { reserve };
}

const own = (values, name) => (Object.hasOwn(values, name) ? values[name] : undefined);
const count = (values) => values.reduce((map, v) => map.set(v, (map.get(v) ?? 0) + 1), new Map());

/** Au hasard parmi les moins donnés : les variantes se répartissent, au lieu de se regrouper par malchance. */
function fairest(list, given, random) {
  const counts = count(given);
  const least = Math.min(...list.map((v) => counts.get(v) ?? 0));
  const free = list.filter((v) => (counts.get(v) ?? 0) === least);
  return free[random(free.length)];
}

function drawValue({ min, max, list }, given, random) {
  if (list) return fairest(list, given, random);
  const used = new Set(given);
  const size = max - min + 1;
  // Plus de valeurs que d'étudiants dans le cas courant : on évite celles qui sont prises.
  for (let tries = 0; tries < 1000; tries += 1) {
    const value = String(min + random(size));
    if (!used.has(value) || used.size >= size) return value;
  }
  return String(min + random(size));
}

const allowed = ({ min, max, list }, value) => (list ? list.includes(value) : /^\d+$/.test(value ?? "") && Number(value) >= min && Number(value) <= max);

/**
 * Sujet d'un étudiant. `before` est son sujet actuel : ce qui est encore possible est gardé, pour qu'une faute corrigée
 * ne change ni son exercice ni ses valeurs. `others` contient les sujets des autres. `random(n)` donne un entier de 0 à n - 1.
 */
export function draw(reserve, before, others, random) {
  return reserve.map(({ id, name, variants }) => {
    const mine = before.find((e) => e.id === id);
    const same = others.flatMap((subject) => subject.filter((e) => e.id === id));
    const key = variants.some((v) => v.id === mine?.variant)
      ? mine.variant
      : fairest(variants.map((v) => v.id), same.map((e) => e.variant), random);
    const { text, answer } = variants.find((v) => v.id === key);
    const values = Object.create(null); // un nom comme « constructor » reste un nom ordinaire
    for (const { name: label, rule } of definitions({ text, answer })) {
      const kept = mine?.variant === key ? own(mine.values, label) : undefined;
      values[label] = allowed(rule, kept) ? kept : drawValue(rule, same.filter((e) => e.variant === key).map((e) => own(e.values, label)), random);
    }
    const fill = (source) => source.replace(USED, (token, label) => (own(values, label) ?? token));
    return { id, name, variant: key, number: variants.findIndex((v) => v.id === key) + 1, values, text: fill(text), answer: fill(answer) };
  });
}

/** Entier au hasard de 0 à n - 1, non devinable. */
export const randomInt = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;

/** Titre affiché d'un exercice. */
export const exerciseTitle = ({ name }, i) => `Exercice ${i + 1}${name ? ` : ${name}` : ""}`;
