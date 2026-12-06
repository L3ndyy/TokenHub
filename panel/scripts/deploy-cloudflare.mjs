// Деплой панели на Cloudflare Workers.
//
// OpenNext вшивает содержимое .env/.env.local прямо в бандл воркера, а в проде
// секреты должны приходить из Worker Secrets (wrangler secret put). Поэтому на
// время сборки локальный файл с секретами временно убирается и возвращается после.

import { existsSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(root, ".env.local");
const hidden = join(root, ".env.local.off");
const had = existsSync(envFile);

if (had) {
  renameSync(envFile, hidden);
  console.log(".env.local отложен: секреты не попадут в бандл.");
}

try {
  const result = spawnSync("npx", ["opennextjs-cloudflare", "deploy"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exitCode = result.status ?? 1;
} finally {
  if (had && existsSync(hidden)) {
    renameSync(hidden, envFile);
  }
}
