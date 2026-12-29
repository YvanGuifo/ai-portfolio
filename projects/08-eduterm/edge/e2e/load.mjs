// Charge du relais, sans navigateur : N étudiants fictifs qui tapent sans arrêt, 1 enseignant.
// Usage : npx wrangler dev --var CREATE_CODE:… puis CREATE_CODE=… node e2e/load.mjs [étudiants] [secondes] [adresse]
// À lancer en ligne avec modération : chaque message entame le quota gratuit du jour.
const [count = 40, seconds = 30, base = "http://localhost:8787"] = process.argv.slice(2);
const headers = { "Content-Type": "application/json", "X-Requested-With": "eduterm" };
const post = async (path, body, cookie = "") => {
  const r = await fetch(base + path, { method: "POST", headers: { ...headers, Cookie: cookie }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path} : ${r.status} ${await r.text()}`);
  return { data: await r.json(), cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] };
};
const open = (path, cookie) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace("http", "ws") + path, { headers: { Cookie: cookie, Origin: base } });
    ws.binaryType = "arraybuffer";
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error(`connexion refusée : ${path}`));
  });

const login = `charge-${Date.now()}`;
const signed = await post("/api/account/register", { login, proof: "0".repeat(64), code: process.env.CREATE_CODE });
const room = { ...(await post("/api/rooms", { title: "Charge" }, signed.cookie)), cookie: signed.cookie };
const id = room.data.room;
const teacher = await open(`/api/rooms/${id}/ws/teacher`, room.cookie);
const delays = [];
let sent = 0;
let commands = 0;
teacher.onmessage = ({ data }) => {
  if (typeof data === "string") commands += JSON.parse(data).t === "cmd" ? 1 : 0;
  else delays.push(performance.now() - new DataView(data).getFloat64(5));
};

const students = await Promise.all(
  Array.from({ length: Number(count) }, async (_, i) => {
    const { cookie } = await post(`/api/rooms/${id}/join`, { name: `fictif ${i + 1}`, matricule: `F${i + 1}` });
    const ws = await open(`/api/rooms/${id}/ws/student`, cookie);
    const s = { ws, seq: 0, acked: 0, from: 0, start: performance.now() };
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.t === "ack") s.acked = m.next;
    };
    return s;
  }),
);
const every = (ms, action) =>
  students.map((s) => {
    let timer;
    const first = setTimeout(() => {
      action(s);
      timer = setInterval(() => action(s), ms);
    }, Math.random() * ms);
    return () => (clearTimeout(first), clearInterval(timer));
  });
const send = (s, m) => (sent++, s.ws.send(m instanceof Uint8Array ? m : JSON.stringify(m)));
const stops = [
  ...every(1000, (s) => {
    const frame = new Uint8Array(401);
    new DataView(frame.buffer).setFloat64(1, performance.now());
    send(s, frame);
  }),
  ...every(8000, (s) => {
    const ms = Math.round(performance.now() - s.start);
    send(s, { t: "keys", run: 1, seq: s.seq++, events: Array.from({ length: 30 }, (_, k) => [0, k, ms, 0, "a"]) });
  }),
  ...every(10_000, (s) => {
    send(s, { t: "cmds", run: 1, from: s.from++, records: [{ n: s.from, code: 0, cwd: "/", cmd: "ls -l" }] });
  }),
];
await new Promise((r) => setTimeout(r, seconds * 1000));
stops.forEach((stop) => stop());
await new Promise((r) => setTimeout(r, 1500));

delays.sort((a, b) => a - b);
const at = (q) => Math.round(delays[Math.floor((delays.length - 1) * q)]);
const lost = students.filter((s) => s.acked !== s.seq).length;
console.log(`${count} étudiants, ${seconds} s, ${sent} messages envoyés`);
console.log(`écrans reçus ${delays.length}, commandes reçues ${commands} sur ${students.reduce((n, s) => n + s.from, 0)}`);
console.log(`délai d'écran : médian ${at(0.5)} ms, 95 % sous ${at(0.95)} ms, maximum ${at(1)} ms`);
console.log(`journaux incomplets : ${lost}`);
process.exit(lost ? 1 : 0);
