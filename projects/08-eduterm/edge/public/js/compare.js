// Comparaison des copies d'une séance : quelles suites de commandes deux étudiants ont en commun, et presque eux seuls.
// Aucun accès au DOM ni au réseau.
//
// L'idée vient de MOSS (Schleimer, Wilkerson et Aiken, 2003, https://doi.org/10.1145/872757.872770) : comparer des morceaux
// de quelques éléments, et écarter ceux que toute la classe partage. Les copies sont courtes : tous les morceaux sont gardés.

const SIZE = 3; // commandes à la suite
const LONG = 6; // caractères : un échec sur « sl » ne dit rien
const ROUTINE = /^(cd|ls|ll|pwd|clear|reset|exit|logout|history|man|help)\b[^|<>;&]*$/;

const clean = (cmd) => cmd.trim().replace(/\s+/g, " ");
/** Au-delà de ce nombre d'étudiants, un morceau vient sans doute de l'énoncé ou du cours. */
export const rareLimit = (students) => Math.max(2, Math.floor(students / 10));

/**
 * `students` : [{ id, commands: [{ cmd, code, ts }] }]. Renvoie les paires, de la plus à la moins ressemblante :
 * { a, b, count, share, mistakes, same: [{ cmd, failed, a, b }] }, où `a` et `b` de `same` sont les heures chez chacun.
 */
export function compareCopies(students) {
  const copies = students
    .map(({ id, commands }) => ({ id, list: commands.map((c) => ({ ...c, cmd: clean(c.cmd) })).filter((c) => c.cmd && !ROUTINE.test(c.cmd)) }))
    .filter((copy) => copy.list.length);
  const limit = rareLimit(copies.length);
  const holders = new Map(); // morceau → [[copie, rang de la première fois], …]
  for (const copy of copies) {
    const seen = new Map();
    copy.list.forEach(({ cmd, code }, i) => {
      if (code && cmd.length >= LONG) seen.set(`!${cmd}`, seen.get(`!${cmd}`) ?? i);
      if (i + SIZE > copy.list.length) return;
      const piece = JSON.stringify(copy.list.slice(i, i + SIZE).map((c) => c.cmd));
      seen.set(piece, seen.get(piece) ?? i);
    });
    for (const [piece, i] of seen) holders.set(piece, [...(holders.get(piece) ?? []), [copy, i]]);
  }
  const pairs = new Map();
  for (const [piece, found] of holders) {
    if (found.length < 2 || found.length > limit) continue;
    const width = piece.startsWith("!") ? 1 : SIZE;
    for (const [n, [a, i]] of found.entries())
      for (const [b, j] of found.slice(n + 1)) {
        const key = `${a.id}:${b.id}`;
        if (!pairs.has(key)) pairs.set(key, { a, b, at: new Map() });
        for (let k = 0; k < width; k += 1) if (!pairs.get(key).at.has(i + k)) pairs.get(key).at.set(i + k, j + k);
      }
  }
  return [...pairs.values()].map(({ a, b, at }) => {
    const same = [...at].sort((x, y) => x[0] - y[0]).map(([i, j]) => ({ cmd: a.list[i].cmd, failed: Boolean(a.list[i].code && b.list[j].code), a: a.list[i].ts, b: b.list[j].ts }));
    return {
      a: a.id, b: b.id, same, count: same.length,
      share: Math.min(1, same.length / Math.min(a.list.length, b.list.length)),
      mistakes: new Set(same.filter((s) => s.failed && s.cmd.length >= LONG).map((s) => s.cmd)).size,
    };
  }).filter((p) => p.count >= SIZE || p.mistakes >= 2).sort((x, y) => y.count - x.count || y.share - x.share);
}
