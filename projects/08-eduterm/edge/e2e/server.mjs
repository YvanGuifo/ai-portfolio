// Relais local pour les essais, avec une base neuve à chaque lancement.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function start(port, code, state = mkdtempSync(join(tmpdir(), "eduterm-"))) {
  const server = spawn(
    "npx",
    ["wrangler", "dev", "--port", String(port), "--inspector-port", String(port + 100), "--var", `CREATE_CODE:${code}`, "--var", "ADMIN_LOGIN:prof.admin", "--persist-to", state],
    { detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  await new Promise((resolve, reject) => {
    const read = (chunk) => {
      log += chunk;
      if (log.includes("Ready on")) resolve();
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    setTimeout(() => reject(new Error(log)), 30_000).unref();
  });
  return { state, pid: server.pid, stop: () => process.kill(-server.pid, "SIGTERM"), log: () => log };
}
