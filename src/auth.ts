// Salesforce OAuth 2.0 Authorization Code + PKCE (public client, no secret).
// Opens the user's browser, receives the redirect on http://localhost:<port>/callback,
// and caches tokens in a 0600 file. Access tokens are refreshed with the refresh token.

import { createServer } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import open from "open";
import { config, log } from "./config.js";

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  instance_url: string;
  /** Identity URL: https://login.salesforce.com/id/<orgId>/<userId> */
  id: string;
  issued_at?: string;
  scope?: string;
}

const LOGIN_TIMEOUT_MS = 180_000;
const SCOPES = "api refresh_token offline_access openid";
const redirectUri = () => `http://localhost:${config.callbackPort}/callback`;
const b64url = (buf: Buffer) => buf.toString("base64url");

let cached: Tokens | null = null;
let loginInFlight: Promise<Tokens> | null = null;

async function loadTokens(): Promise<Tokens | null> {
  if (cached) return cached;
  try {
    cached = JSON.parse(await readFile(config.tokenFile, "utf8")) as Tokens;
    return cached;
  } catch {
    return null;
  }
}

async function saveTokens(tokens: Tokens): Promise<void> {
  cached = tokens;
  await mkdir(dirname(config.tokenFile), { recursive: true, mode: 0o700 });
  await writeFile(config.tokenFile, JSON.stringify(tokens, null, 2), { mode: 0o600 });
}

export async function clearTokens(): Promise<void> {
  cached = null;
  await rm(config.tokenFile, { force: true });
}

async function tokenRequest(params: Record<string, string>): Promise<Tokens> {
  const res = await fetch(`${config.loginUrl}/services/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Salesforce token endpoint returned ${res.status}: ${text}`);
  return JSON.parse(text) as Tokens;
}

function page(message: string): string {
  return `<!doctype html><html><body style="font-family:system-ui;padding:3rem"><h2>${message}</h2>` +
    `<p>You can close this tab and return to Claude.</p></body></html>`;
}

async function browserLogin(): Promise<Tokens> {
  if (!config.clientId) {
    throw new Error("SF_CLIENT_ID is not set. Configure the External Client App's Consumer Key, or set SF_MOCK=1 to use sample data.");
  }
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(16));

  const authorizeUrl = `${config.loginUrl}/services/oauth2/authorize?` + new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: SCOPES,
    state,
  });

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", redirectUri());
      if (url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get("error");
      const finish = (status: number, message: string) => {
        res.writeHead(status, { "Content-Type": "text/html" }).end(page(message));
        clearTimeout(timer);
        server.close();
      };
      if (error) {
        finish(400, "Salesforce login failed");
        reject(new Error(`Salesforce login failed: ${error} ${url.searchParams.get("error_description") ?? ""}`.trim()));
      } else if (url.searchParams.get("state") !== state) {
        finish(400, "Login failed: state mismatch");
        reject(new Error("OAuth state mismatch — login aborted."));
      } else {
        finish(200, "Signed in to Salesforce");
        resolve(url.searchParams.get("code") ?? "");
      }
    });
    server.on("error", (err) => reject(new Error(`Could not start the local login listener on port ${config.callbackPort}: ${err.message}`)));
    const timer = setTimeout(() => {
      server.close();
      reject(new Error(`Salesforce login timed out after ${LOGIN_TIMEOUT_MS / 1000}s. Run the tool again, or run "npm run login" first.`));
    }, LOGIN_TIMEOUT_MS);
    server.listen(config.callbackPort, "127.0.0.1", () => {
      log(`Opening browser for Salesforce login: ${authorizeUrl}`);
      open(authorizeUrl).catch((err) => log("Could not open the browser automatically; open this URL manually:", authorizeUrl, err));
    });
  });

  return tokenRequest({
    grant_type: "authorization_code",
    code,
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    code_verifier: verifier,
  });
}

/** Interactive login. Concurrent callers share one browser flow. */
export function login(): Promise<Tokens> {
  if (!loginInFlight) {
    loginInFlight = browserLogin()
      .then(async (tokens) => {
        await saveTokens(tokens);
        log("Salesforce login succeeded.");
        return tokens;
      })
      .finally(() => {
        loginInFlight = null;
      });
  }
  return loginInFlight;
}

/** Cached tokens, or an interactive login if there are none. */
export async function getTokens(): Promise<Tokens> {
  return (await loadTokens()) ?? login();
}

/** Called after a 401: refresh the access token, or fall back to a full login. */
export async function refreshTokens(): Promise<Tokens> {
  const current = await loadTokens();
  if (current?.refresh_token) {
    try {
      const fresh = await tokenRequest({
        grant_type: "refresh_token",
        refresh_token: current.refresh_token,
        client_id: config.clientId,
      });
      // Salesforce may rotate the refresh token — keep the new one if returned.
      const merged: Tokens = { ...current, ...fresh, refresh_token: fresh.refresh_token ?? current.refresh_token };
      await saveTokens(merged);
      return merged;
    } catch (err) {
      log("Token refresh failed; starting a new login.", err instanceof Error ? err.message : err);
    }
  }
  await clearTokens();
  return login();
}
