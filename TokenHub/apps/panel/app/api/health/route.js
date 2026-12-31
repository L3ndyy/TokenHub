import { query } from "../../../lib/db";

export const dynamic = "force-dynamic";

// Lightweight uptime probe: 200 when the panel can reach Postgres, 503 otherwise.
// No version, environment or error details are exposed.
export async function GET() {
  try {
    await query("select 1");
    return Response.json(
      { ok: true },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return Response.json(
      { ok: false },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
