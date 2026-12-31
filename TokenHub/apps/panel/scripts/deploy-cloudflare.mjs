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

// Apply pending DB migrations before shipping code that may depend on new columns.
// Skipped only when explicitly requested; fails the deploy if the database is unreachable.
if (!process.argv.includes("--skip-migrate")) {
  const migrate = spawnSync("node", ["scripts/migrate.mjs"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if ((migrate.status ?? 1) !== 0) {
    console.error("Миграции не применены — деплой остановлен.");
    process.exit(1);
  }
}

const envFile = join(root, ".env.local");
const hidden = join(root, ".env.local.off");
const had = existsSync(envFile);

if (had) {
  renameSync(envFile, hidden);
  console.log(".env.local отложен: секреты не попадут в бандл.");
}

try {
  // `opennextjs-cloudflare deploy` uploads whatever already sits in .open-next; it does
  // not rebuild. Without this step every deploy ships the bundle from the previous
  // build, which looked like "the fix did nothing" more than once.
  const run = (args) =>
    spawnSync("npx", args, {
      cwd: root,
      stdio: "inherit",
      shell: process.platform === "win32",
    });

  const built = run(["opennextjs-cloudflare", "build"]);
  if ((built.status ?? 1) !== 0) {
    process.exitCode = built.status ?? 1;
  } else {
    const deployed = run(["opennextjs-cloudflare", "deploy"]);
    process.exitCode = deployed.status ?? 1;
  }
} finally {
  if (had && existsSync(hidden)) {
    renameSync(hidden, envFile);
  }
}
