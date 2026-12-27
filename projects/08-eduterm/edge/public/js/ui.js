import { Terminal } from "../vendor/xterm/xterm.mjs";
import { SIZE } from "./config.js";

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export const terminal = (parent, fontSize, options = {}) => {
  const term = new Terminal({ ...SIZE, fontSize, scrollback: 2000, ...options });
  term.open(parent);
  return term;
};

export async function post(path, data) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "eduterm" },
    body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `erreur ${response.status}`);
  return result;
}

/** WebSocket qui se reconnecte seule, sauf si le relais a fermé la connexion volontairement. */
export function connect(path, { onText, onBinary = () => {}, onState }) {
  let ws;
  let delay = 500;
  const open = () => {
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      delay = 500;
      onState("en ligne");
    };
    ws.onmessage = ({ data }) => (typeof data === "string" ? onText(JSON.parse(data)) : onBinary(new Uint8Array(data)));
    ws.onclose = ({ code }) => {
      if (code === 4001) return onState("remplacée");
      onState("hors ligne");
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 10_000);
    };
  };
  open();
  return {
    send(message) {
      if (ws.readyState !== WebSocket.OPEN) return false;
      ws.send(message instanceof Uint8Array ? message : JSON.stringify(message));
      return true;
    },
  };
}

export function showState(state) {
  $("net").textContent = state;
  $("net").className = `badge ${state === "en ligne" ? "ok" : "bad"}`;
}
