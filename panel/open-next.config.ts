import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// The panel is fully dynamic (cookies, server actions, live database), so the default
// configuration is enough: no ISR cache, no queue, no Durable Objects.
export default defineCloudflareConfig();
