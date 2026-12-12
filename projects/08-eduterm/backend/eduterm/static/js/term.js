// Terminal xterm.js + WebSocket avec reconnexion automatique.
import { Terminal } from "/static/vendor/xterm/xterm.mjs";
import { FitAddon } from "/static/vendor/xterm/addon-fit.mjs";

export const THEME = {
  background: "#0b1020",
  foreground: "#e5e7eb",
  cursor: "#38bdf8",
  selectionBackground: "#334155",
};

export function createTerminal(el, { fontSize = 14, readOnly = false, fit = true } = {}) {
  const term = new Terminal({
    fontSize,
    fontFamily: 'ui-monospace, "JetBrains Mono", "Fira Code", Menlo, Consolas, monospace',
    cursorBlink: !readOnly,
    disableStdin: readOnly,
    scrollback: 5000,
    theme: THEME,
    allowProposedApi: false,
  });
  let fitAddon = null;
  if (fit) {
    fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
  }
  term.open(el);
  if (fitAddon) {
    const doFit = () => { try { fitAddon.fit(); } catch { /* élément masqué */ } };
    doFit();
    new ResizeObserver(doFit).observe(el);
  }
  return { term, fitAddon };
}

export function wsUrl(path) {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}${path}`;
}

/**
 * Connexion WebSocket résiliente.
 * handlers: { onBinary(Uint8Array), onJson(obj), onState("connecting"|"open"|"closed"|"denied") }
 */
export class TermSocket {
  constructor(path, handlers) {
    this.path = path;
    this.h = handlers;
    this.ws = null;
    this.retry = 0;
    this.closedByUser = false;
    this.pingTimer = null;
  }

  connect() {
    this.h.onState?.("connecting");
    const ws = new WebSocket(wsUrl(this.path));
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.h.onState?.("open");
      this.pingTimer = setInterval(() => this.sendJson({ type: "ping" }), 25000);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try { this.h.onJson?.(JSON.parse(ev.data)); } catch { /* ignoré */ }
      } else {
        this.h.onBinary?.(new Uint8Array(ev.data));
      }
    };
    ws.onclose = (ev) => {
      clearInterval(this.pingTimer);
      if (this.closedByUser) return;
      if (ev.code >= 4400 && ev.code < 4500) {
        this.h.onState?.("denied", ev.code);
        return;
      }
      this.h.onState?.("closed");
      const delay = Math.min(15000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }

  send(data) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(data);
  }

  sendJson(obj) {
    this.send(JSON.stringify(obj));
  }

  close() {
    this.closedByUser = true;
    clearInterval(this.pingTimer);
    this.ws?.close();
  }
}

/** Rejoue un enregistrement asciicast v2 dans un terminal (pauses plafonnées à maxIdle s). */
export async function replayCast(term, text, { speed = 2, maxIdle = 1.5, signal } = {}) {
  const lines = text.split("\n").filter(Boolean);
  const header = JSON.parse(lines.shift());
  term.reset();
  term.resize(header.width, header.height);
  let prev = 0;
  for (const line of lines) {
    if (signal?.aborted) return;
    const [t, code, data] = JSON.parse(line);
    const wait = Math.min(t - prev, maxIdle) / speed;
    prev = t;
    if (wait > 0.005) await new Promise((r) => setTimeout(r, wait * 1000));
    if (code === "o") term.write(data);
    else if (code === "r") {
      const [c, r] = data.split("x").map(Number);
      term.resize(c, r);
    }
  }
}
