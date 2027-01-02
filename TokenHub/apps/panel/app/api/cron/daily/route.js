import { cronRoute, cronStep } from "../../../../lib/cron";
import { query } from "../../../../lib/db";
import { notify } from "../../../../lib/notify";
import { esc } from "../../../../lib/messages";
import { reconcilePendingPlatega, retryUndeliveredPayments } from "../../../../lib/payments";
import { GET as healthCron } from "../health/route";
import { GET as remindersCron } from "../reminders/route";

// One cron entry point for the whole panel: key delivery retries, Platega status
// reconciliation, the daily health digest and client reminders. Cloudflare's Cron
// Trigger calls this route through cloudflare/entry.js; each step is isolated so one
// failure does not stop the rest, and failures are reported to the administrator.
export const dynamic = "force-dynamic";

async function runRoute(handler) {
  const inner = new Request("https://panel.local/api/cron/step", {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` },
  });
  const response = await handler(inner);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error || `http_${response.status}`);
  }
  return body;
}

export const GET = cronRoute("daily", async () => {
  const results = {
    deliveries: await cronStep("deliveries", () => retryUndeliveredPayments()),
    reconcile: await cronStep("reconcile", () => reconcilePendingPlatega()),
    health: await cronStep("health", () => runRoute(healthCron)),
    reminders: await cronStep("reminders", () => runRoute(remindersCron)),
  };
  const failures = Object.values(results).filter((step) => !step.ok);
  try {
    // Kept in config so the admin overview can show the last run and its errors.
    await query(
      `insert into config (key, value) values ('cron_daily', $1)
       on conflict (key) do update set value = excluded.value`,
      [
        JSON.stringify({
          at: new Date().toISOString(),
          ok: failures.length === 0,
          failures: failures.map((step) => ({ job: step.job, error: step.error })),
        }),
      ],
    );
  } catch {
    // The run result is already reported to Telegram; the dashboard copy is optional.
  }
  if (failures.length) {
    await notify(
      "<b>Token Hub — cron: есть ошибки</b>\n" +
        failures
          .map((step) => `· ${esc(step.job)}: <code>${esc(step.error)}</code>`)
          .join("\n"),
    ).catch(() => {});
  }
  return Response.json({ ok: failures.length === 0, results });
});
