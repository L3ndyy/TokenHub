// Token Harbor proxy for OpenCode.
// Deployed as a Vercel Function (Node.js runtime).
//
// Public URL shape:
//   https://th.postroenie.online/api/proxy/<PROXY_SECRET>/v1/...
//   https://th.postroenie.online/api/proxy/<PROXY_SECRET>/nvidia/v1/...
//
// Vercel only maps a function file to its exact path, so the nested part is
// delivered via the vercel.json rewrite:
//   /api/proxy/(.*) -> /api/proxy?__p=$1
// The rest of the request (method, body, headers) is forwarded untouched.
//
// Which is then proxied to:
//   <UPSTREAM_ORIGIN>/v1/...            (Token Harbor)
//   <NVIDIA_ORIGIN>/v1/...              (the /nvidia prefix, same secret)
//
// The API key is never stored here. OpenCode sends it in the Authorization
// header on every request, and the proxy passes it through.
//
// Routing, secret checks, header filtering and error shapes live in ../shared/relay.mjs.

import { handleRelay, resolveVercelTarget } from '../shared/relay.mjs';

export default {
  fetch(request) {
    return handleRelay(request, process.env, {
      service: 'tokenhub-relay',
      target: resolveVercelTarget,
      forwardOptions: {
        buffered: true,
        timeoutMs: 290_000,
        debugErrors: true,
      },
    });
  },
};
