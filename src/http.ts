// Hosted mode (SF_TRANSPORT=http): Streamable HTTP MCP endpoint at /mcp for remote clients
// such as a Claude custom connector.
//
// Auth model — Salesforce is the OAuth authorization server:
//   1. An unauthenticated request to /mcp gets 401 + WWW-Authenticate pointing at our
//      Protected Resource Metadata (RFC 9728), which names Salesforce as the authorization server.
//   2. Claude discovers Salesforce's OAuth endpoints, runs Authorization Code + PKCE against the
//      External Client App, and sends the user's Salesforce access token as a Bearer token.
//   3. We verify each token with Salesforce's userinfo endpoint (cached briefly), optionally pin it
//      to one org, and run the tool calls as that user. No tokens are stored server-side.

import { createHash } from "node:crypto";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { config, log } from "./config.js";
import { createServer } from "./server.js";
import type { SfSession } from "./session.js";

const SCOPES = ["api", "refresh_token", "offline_access", "openid"];
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 1000;
const tokenCache = new Map<string, { authInfo: AuthInfo; expires: number }>();

const sameOrg = (a: string, b: string) => a.slice(0, 15) === b.slice(0, 15); // 15- vs 18-char Ids

/** Validate a Salesforce access token by calling userinfo; returns the caller's session. */
async function verifyAccessToken(token: string): Promise<AuthInfo> {
  const key = createHash("sha256").update(token).digest("hex");
  const hit = tokenCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.authInfo;

  let res: Response;
  try {
    res = await fetch(`${config.loginUrl}/services/oauth2/userinfo`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
  } catch (err) {
    throw new Error(`Could not reach Salesforce to verify the token: ${err instanceof Error ? err.message : err}`);
  }
  if (!res.ok) throw new InvalidTokenError("Salesforce did not accept the access token");
  const info = (await res.json()) as any;

  if (config.allowedOrgId && !sameOrg(String(info.organization_id ?? ""), config.allowedOrgId)) {
    throw new InvalidTokenError("This token belongs to a different Salesforce org");
  }
  const restUrl: string | undefined = info.urls?.rest;
  const instanceUrl = restUrl ? new URL(restUrl).origin : info.urls?.custom_domain;
  if (!instanceUrl) throw new InvalidTokenError("Could not determine the Salesforce instance for this token");

  const session: SfSession = {
    accessToken: token,
    instanceUrl,
    userId: info.user_id,
    orgId: info.organization_id,
    username: info.preferred_username,
    name: info.name,
    email: info.email,
  };
  // Salesforce doesn't tell us when an access token expires, so treat a verification as valid for the
  // cache window; after that the token is re-checked with Salesforce (a revoked/expired one then gets 401).
  const expires = Date.now() + CACHE_TTL_MS;
  const authInfo: AuthInfo = {
    token,
    clientId: config.clientId || "salesforce",
    scopes: SCOPES,
    expiresAt: Math.floor(expires / 1000),
    extra: { session },
  };

  if (tokenCache.size >= CACHE_MAX) tokenCache.delete(tokenCache.keys().next().value!);
  tokenCache.set(key, { authInfo, expires });
  return authInfo;
}

export async function startHttpServer(): Promise<void> {
  if (!config.publicUrl && !config.mock) {
    throw new Error("SF_PUBLIC_URL must be set in HTTP mode (the public base URL of this server, without /mcp).");
  }
  const publicUrl = config.publicUrl || `http://localhost:${config.port}`;
  const resource = `${publicUrl}/mcp`;
  const resourceMetadataUrl = `${publicUrl}/.well-known/oauth-protected-resource/mcp`;

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", mode: config.mock ? "mock" : "salesforce" });
  });

  // RFC 9728 Protected Resource Metadata — tells Claude which authorization server to use.
  const metadata = () => ({
    resource,
    authorization_servers: [config.loginUrl],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "Salesforce CRM",
  });
  app.get(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"], (_req, res) => {
    res.json(metadata());
  });

  // In mock mode there is no Salesforce to log in to, so /mcp is open (sample data only).
  const auth = config.mock
    ? (_req: express.Request, _res: express.Response, next: express.NextFunction) => next()
    : requireBearerAuth({ verifier: { verifyAccessToken }, resourceMetadataUrl });

  // Stateless Streamable HTTP: a fresh server + transport per request, JSON responses (proxy-friendly).
  app.post("/mcp", auth, async (req, res) => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      log("Error handling /mcp request:", err);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
      }
    }
  });
  app.all("/mcp", (_req, res) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
  });

  await new Promise<void>((resolve) => app.listen(config.port, "0.0.0.0", () => resolve()));
  log(`HTTP mode listening on :${config.port} — MCP endpoint ${resource}` +
    (config.mock ? " (MOCK data, no auth)" : ` — auth via ${config.loginUrl}` + (config.allowedOrgId ? `, org ${config.allowedOrgId}` : ", WARNING: SF_ALLOWED_ORG_ID not set")));
}
