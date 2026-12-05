// Pre-release sanity check for the panel: syntax of every route plus invariants that the
// access-key hash, the secret round-trip and the 2FA code must keep. Run: node scripts/self-check.mjs
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");

// The real keys live in .env.local (never committed); load it for checks that need them.
for (const line of readFileSync(join(here, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (match && !(match[1] in process.env)) {
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}: ${error.message}`);
  }
};

const jsFiles = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path);
    } else if (/\.(js|mjs)$/.test(entry.name)) {
      jsFiles.push(path);
    }
  }
};
walk(join(here, "app"));
walk(join(here, "lib"));

for (const file of jsFiles) {
  check(`syntax ${file.replace(here + "\\", "")}`, () => {
    execFileSync(process.execPath, ["--check", file], { cwd: here, stdio: "pipe" });
  });
}

const { hashAccessKey } = await import("../lib/db.js");
check("hashAccessKey is stable and distinct", () => {
  assert.equal(hashAccessKey("thub_x"), hashAccessKey("thub_x"));
  assert.notEqual(hashAccessKey("thub_x"), hashAccessKey("thub_y"));
});

const { encryptSecret, decryptSecret } = await import("../lib/secrets.js");
check("secrets round-trip", () => {
  const value = "thk_secret-123";
  assert.equal(decryptSecret(encryptSecret(value)), value);
});

const { totpCode, verifyTotp } = await import("../lib/totp.js");
check("totp accepts current step and rejects a wrong code", () => {
  const secret = "JBSWY3DPEHPK3PXP";
  assert.equal(verifyTotp(secret, totpCode(secret)), true);
  assert.equal(verifyTotp(secret, "000000"), false);
  assert.equal(verifyTotp(secret, totpCode(secret, -1)), true);
  assert.equal(verifyTotp(secret, totpCode(secret, 1)), true);
});

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall good");
