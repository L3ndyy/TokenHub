// Применяет SQL-миграции из db/ по порядку и записывает их в таблицу schema_migrations.
// Повторный запуск безопасен: уже применённые файлы пропускаются.
//
//   npm run migrate            — применить всё новое
//   npm run migrate -- --dry-run — только показать, какие файлы будут применены
//
// DATABASE_URL берётся из окружения, а если его нет — из .env.local.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { pendingMigrations } from "../lib/migrate.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.DATABASE_URL) {
  const envFile = join(root, ".env.local");
  try {
    process.loadEnvFile(envFile);
  } catch {
    // .env.local отсутствует — DATABASE_URL должен прийти из окружения.
  }
  // Some editors save .env.local with a UTF-8 BOM, which makes loadEnvFile skip
  // every variable; fall back to a manual parse without the BOM.
  if (!process.env.DATABASE_URL && existsSync(envFile)) {
    try {
      const raw = readFileSync(envFile, "utf8").replace(/^\uFEFF/, "");
      for (const line of raw.split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
        if (!match || process.env[match[1]]) continue;
        process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, "");
      }
    } catch {
      // Ignore and report DATABASE_URL below.
    }
  }
}

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL не задан: добавьте его в .env.local или окружение.");
  process.exit(1);
}

const dryRun = process.argv.includes("--dry-run");
const dbDir = join(root, "db");
const files = readdirSync(dbDir).filter((name) => name.endsWith(".sql"));
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

await client.connect();
try {
  await client.query(`
    create table if not exists schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )
  `);
  const applied = await client.query("select name from schema_migrations order by name");
  const pending = pendingMigrations(
    files,
    applied.rows.map((row) => row.name),
  );

  if (pending.length === 0) {
    console.log("Все миграции уже применены.");
  }

  for (const name of pending) {
    if (dryRun) {
      console.log(`[dry-run] ${name}`);
      continue;
    }
    const sql = readFileSync(join(dbDir, name), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("insert into schema_migrations (name) values ($1)", [name]);
      await client.query("commit");
      console.log(`применена: ${name}`);
    } catch (error) {
      await client.query("rollback");
      throw new Error(`миграция ${name} не применена: ${error.message}`);
    }
  }
} finally {
  await client.end();
}
