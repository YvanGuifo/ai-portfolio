// Petit client HTTP : cookies de session + en-tête anti-CSRF exigé par le serveur.
export async function api(path, { method = "GET", body, raw = false, redirect401 = true } = {}) {
  const headers = { "X-Requested-With": "eduterm" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && redirect401 && !path.startsWith("/api/auth/login")) {
    location.href = "/login";
    throw new Error("non authentifié");
  }
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail ?? detail; } catch { /* corps non JSON */ }
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  if (raw) return res;
  return res.status === 204 ? null : res.json();
}

export async function me() {
  try { return await api("/api/auth/me", { redirect401: false }); } catch { return null; }
}

export async function logout() {
  await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  location.href = "/login";
}

export function toast(msg, ms = 3500) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), ms);
}

// Création d'éléments DOM sans innerHTML (pas d'injection possible).
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function fmtTime(ts) {
  const d = typeof ts === "number" ? new Date(ts * 1000) : new Date(ts);
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function fmtAgo(ts) {
  const d = typeof ts === "number" ? ts * 1000 : Date.parse(ts);
  const s = Math.max(0, Math.round((Date.now() - d) / 1000));
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  return `il y a ${Math.round(s / 3600)} h`;
}

export function downloadText(filename, text, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
