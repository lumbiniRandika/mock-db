import { homedir } from "node:os";
import { join } from "node:path";

const flag = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";

export const config = {
  /** SF_MOCK=1 serves built-in sample data — no Salesforce org or login needed. */
  mock: flag(process.env.SF_MOCK),
  /** My Domain URL (https://<org>.my.salesforce.com), https://login.salesforce.com, or https://test.salesforce.com for sandboxes. */
  loginUrl: (process.env.SF_LOGIN_URL ?? "https://login.salesforce.com").trim().replace(/\/+$/, ""),
  /** Consumer Key of the External Client App (public client — no secret). */
  clientId: (process.env.SF_CLIENT_ID ?? "").trim(),
  /** Local port for the OAuth redirect. Must match the callback URL registered on the app. */
  callbackPort: Number(process.env.SF_CALLBACK_PORT ?? 8787),
  /** Optional pinned API version (e.g. v62.0). If unset, the newest version the org supports is used. */
  apiVersion: process.env.SF_API_VERSION?.trim() || null,
  /** Hard cap on rows returned by any query. */
  maxRows: Number(process.env.SF_MAX_ROWS ?? 200),
  /** Where tokens are cached (mode 0600). Local (stdio) mode only. */
  tokenFile: process.env.SF_TOKEN_FILE ?? join(homedir(), ".config", "salesforce-mcp", "tokens.json"),

  // ---- Hosted (HTTP) mode ----
  /** "stdio" (default: local Claude Desktop/Code) or "http" (hosted, e.g. Choreo). */
  transport: (process.env.SF_TRANSPORT ?? "stdio").trim().toLowerCase(),
  /** HTTP listen port. */
  port: Number(process.env.PORT ?? 8080),
  /** Public base URL clients use to reach this server, WITHOUT the trailing /mcp (e.g. the Choreo endpoint URL). */
  publicUrl: (process.env.SF_PUBLIC_URL ?? "").trim().replace(/\/+$/, ""),
  /** If set, only tokens from this Salesforce org (15- or 18-char Org Id) are accepted. Strongly recommended when hosted. */
  allowedOrgId: (process.env.SF_ALLOWED_ORG_ID ?? "").trim(),
};

export const log = (...args: unknown[]) => console.error("[salesforce-mcp]", ...args); // stdout is reserved for MCP
