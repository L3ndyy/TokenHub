import worker from "../.open-next/worker.js";

const CRON_URL = "https://panel.postroenie.online/api/cron/daily";

// Wraps the OpenNext worker to add a Cloudflare Cron Trigger (see wrangler.jsonc).
// The scheduled handler calls the unified daily route in-process with CRON_SECRET.
export default {
  async fetch(request, env, ctx) {
    return worker.fetch(request, env, ctx);
  },

  async scheduled(_event, env, ctx) {
    const secret = env.CRON_SECRET ?? "";
    if (!secret) {
      console.error("cron: CRON_SECRET is not configured");
      return;
    }
    const task = worker
      .fetch(
        new Request(CRON_URL, {
          headers: { authorization: `Bearer ${secret}` },
        }),
        env,
        ctx,
      )
      .then(async (response) => {
        if (!response.ok) {
          console.error("cron: daily route failed", response.status);
        }
      })
      .catch((error) => {
        console.error("cron: daily route error", error?.message ?? error);
      });
    ctx.waitUntil(task);
    await task;
  },
};
