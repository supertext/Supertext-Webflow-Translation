/**
 * Runs the stand-in Webflow (authorization page, OAuth and Data API v2, port 8766),
 * the stand-in Supertext API (Classic API, port 8765) and the stand-in platform
 * API (API v2, port 8767) for local development, CI and the screenshots.
 *
 *   npm run standin
 *   WEBFLOW_CLIENT_ID=standin WEBFLOW_CLIENT_SECRET=standin-secret \
 *   WEBFLOW_APP_BASE=http://127.0.0.1:8766 WEBFLOW_API_BASE=http://127.0.0.1:8766 \
 *   SUPERTEXT_API_ENDPOINT=http://127.0.0.1:8765/v1/ SUPERTEXT_API_KEY=any \
 *   SUPERTEXT_API_V2_ENDPOINT=http://127.0.0.1:8767/v1/ SUPERTEXT_API_KEY_V2=st_live_any SUPERTEXT_API_KEY_ACCOUNT=64f0c0ffee0000000000a001 npm run dev
 *
 * Then open http://127.0.0.1:8080 and click Connect Webflow: the stand-in
 * approves at once (for the sample site).
 */
import { serve } from '@hono/node-server';
import { createWebflowStandin } from './webflow.js';
import { createSupertextStandin } from './supertext.js';

const webflowPort = Number(process.env.WEBFLOW_STANDIN_PORT || 8766);
const supertextPort = Number(process.env.SUPERTEXT_STANDIN_PORT || 8765);
const supertextV2Port = Number(process.env.SUPERTEXT_V2_STANDIN_PORT || 8767);
const webflow = createWebflowStandin();
const supertext = createSupertextStandin();

serve({ fetch: (request) => webflow.handle(request), port: webflowPort, hostname: '127.0.0.1' });
serve({ fetch: (request) => supertext.handle(request), port: supertextPort, hostname: '127.0.0.1' });
serve({ fetch: (request) => supertext.handleV2(request), port: supertextV2Port, hostname: '127.0.0.1' });

console.log(
  `Stand-in Webflow on http://127.0.0.1:${webflowPort} (authorization page, OAuth, Data API v2), stand-in Supertext API on http://127.0.0.1:${supertextPort}/v1/, stand-in platform API (v2) on http://127.0.0.1:${supertextV2Port}/v1/`,
);
