import { query } from "../../../../lib/db";
import { isAdmin } from "../../../../lib/auth";
import { decryptSecret } from "../../../../lib/secrets";

// Downloads the access keys as a CSV: a backup before a reset, or a hand-off sheet.
// Separator is ";" and there is a BOM so Excel on a Russian Windows reads it cleanly.
export const dynamic = "force-dynamic";

const cell = (value) => {
  const text = String(value ?? "");
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const stamp = (value) => (value ? new Date(value).toISOString() : "");

const plainKey = (row) => {
  try {
    return row.key_cipher ? decryptSecret(row.key_cipher) : "";
  } catch {
    return "";
  }
};

export async function GET() {
  if (!(await isAdmin())) {
    return new Response("unauthorized", { status: 401 });
  }

  const rows = await query(
    `select label, key_cipher, hint, enabled, app_version, last_seen_at, created_at
       from access_keys where deleted_at is null order by created_at desc`,
  );

  const lines = ["Название;Ключ;Статус;Версия;Последний запуск;Создан"];
  for (const row of rows) {
    lines.push(
      [
        cell(row.label),
        cell(plainKey(row)),
        row.enabled ? "активен" : "выключен",
        cell(row.app_version),
        stamp(row.last_seen_at),
        stamp(row.created_at),
      ].join(";"),
    );
  }

  return new Response("\uFEFF" + lines.join("\r\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="tokenhub-keys-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}