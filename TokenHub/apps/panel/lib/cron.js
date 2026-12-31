import { sameSecret } from "./secrets";
import { notify } from "./notify";
import { esc } from "./messages";

/** Wraps a cron handler: checks the secret and reports unexpected failures to the admin. */
export function cronRoute(name, handler) {
  return async function GET(request) {
    const secret = process.env.CRON_SECRET;
    if (!secret) {
      return Response.json({ ok: false, error: "cron_not_configured" }, { status: 503 });
    }
    if (!sameSecret(request.headers.get("authorization"), `Bearer ${secret}`)) {
      return Response.json({ ok: false }, { status: 401 });
    }
    try {
      return await handler(request);
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 500);
      await notify(
        `<b>Token Hub — cron ${esc(name)}: ошибка</b>\n<code>${esc(message)}</code>`,
      ).catch(() => {});
      return Response.json({ ok: false, error: "cron_failed" }, { status: 500 });
    }
  };
}

/**
 * Runs one job inside the daily cron: a failure is recorded and returned instead of
 * aborting the remaining jobs.
 */
export async function cronStep(name, run) {
  try {
    return { ok: true, result: await run() };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error).slice(0, 500), job: name };
  }
}
