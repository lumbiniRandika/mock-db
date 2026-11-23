# salesforce-mcp

A local MCP server that lets Claude (Desktop or Code) read Salesforce CRM data **as the signed-in user**.
Ask Claude things like *"How's the Contoso deal going?"* or *"What's in my pipeline closing this month?"* —
Claude decides it needs Salesforce data and calls these tools.

Read-only. Salesforce sharing rules and field-level security apply, because every call is made with the user's own OAuth token.

## Tools

| Tool | What it does |
|---|---|
| `whoami` | Signed-in Salesforce user and org |
| `search_accounts` | Company name → Account Ids |
| `get_account` | Account profile + opportunities + contacts |
| `list_my_opportunities` | My pipeline (filter by stage / close date) |
| `get_opportunity` | Deal detail + contact roles + products + stage history |
| `search_contacts` | People by name or email |
| `list_activities` | Tasks and meetings for an account, a deal, or me |
| `describe_object` | Fields (incl. custom `__c`) of any object |
| `run_soql` | Read-only `SELECT` for anything else (row-capped) |
| `logout` | Delete cached tokens |

The server also sends **instructions** to Claude on connect, describing when to use Salesforce.

## Quick start (mock data — no Salesforce needed)

```bash
npm install
npm run build
npm run smoke          # exercises every tool over MCP stdio with sample data
```

Claude Desktop — `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "salesforce": {
      "command": "/opt/homebrew/bin/node",
      "args": ["/Users/admin/salesforce-mcp/dist/index.js"],
      "env": { "SF_MOCK": "1" }
    }
  }
}
```

Quit Claude Desktop completely (⌘Q), reopen, and try: *"What deals do I have closing in the next two weeks, and what's the next step on each?"*

Claude Code: `claude mcp add salesforce -e SF_MOCK=1 -- node /Users/admin/salesforce-mcp/dist/index.js`

## Connect a real Salesforce org

1. **Org:** a free Developer Edition org (developer.salesforce.com/signup) or a sandbox.
2. **External Client App** (Setup → External Client App Manager → New):
   - Enable OAuth; callback URL `http://localhost:8787/callback`
   - Scopes: *Manage user data via APIs (api)*, *Perform requests at any time (refresh_token, offline_access)*, *OpenID (openid)*
   - Flow: Authorization Code and Credentials; **Require PKCE: on**; **Require secret for Web Server Flow: off**; **Require secret for Refresh Token Flow: off**
   - Policies: permitted users — admin-approved, assigned via a permission set (or self-authorize for a dev org)
   - Copy the **Consumer Key**.
3. **Config:** in the Claude Desktop entry, remove `SF_MOCK` and set
   `"SF_LOGIN_URL": "https://<your-domain>.my.salesforce.com"` and `"SF_CLIENT_ID": "<Consumer Key>"`.
4. **Sign in** (optional, avoids a login prompt mid-conversation):
   `SF_LOGIN_URL=... SF_CLIENT_ID=... npm run login`
   Otherwise the first tool call opens the browser and waits up to 3 minutes.

Tokens are cached in `~/.config/salesforce-mcp/tokens.json` (mode 0600) and refreshed automatically.

## Hosted mode (Choreo or any container host) + Claude custom connector

In hosted mode (`SF_TRANSPORT=http`) the server exposes Streamable HTTP at `<public URL>/mcp`.
**Claude performs the Salesforce login itself**: the server answers unauthenticated calls with
`401` + `WWW-Authenticate: Bearer resource_metadata=...`, its metadata names Salesforce as the
authorization server, Claude runs Authorization Code + PKCE against your External Client App, and then
sends the user's Salesforce token on every call. The server verifies it with Salesforce `userinfo`
(cached 5 min), optionally pins it to one org, and runs the tools as that user. It stores no tokens.

```
Claude (Anthropic cloud, 160.79.104.0/21) ──HTTPS + Bearer──▶ Choreo /mcp ──REST──▶ Salesforce
        └──── OAuth (PKCE) with login.salesforce.com / My Domain ────┘
```

1. **External Client App:** add callback URL `https://claude.ai/api/mcp/auth_callback`; PKCE on; no secret required;
   scopes `api`, `refresh_token, offline_access`, `openid`.
2. **Deploy** the Dockerfile (`.choreo/component.yaml` declares port 8080, public). Env vars:
   `SF_LOGIN_URL`, `SF_PUBLIC_URL` (the endpoint's public URL, without `/mcp`), `SF_ALLOWED_ORG_ID`, optional `SF_CLIENT_ID`.
3. **Turn off gateway authentication** for the endpoint, so the Salesforce Bearer token reaches the server unchanged.
4. **Claude:** Customize → Connectors → Add custom connector → URL `<SF_PUBLIC_URL>/mcp` → Advanced →
   "Use your own OAuth client" → Consumer Key (secret blank) → Add → Connect.

Test locally first: `npm run test:http` (fake Salesforce) or `SF_TRANSPORT=http SF_MOCK=1 npm start` + `curl localhost:8080/healthz`.

## Configuration

| Env var | Default | Meaning |
|---|---|---|
| `SF_TRANSPORT` | `stdio` | `http` = hosted mode (Streamable HTTP on `/mcp`) |
| `PORT` | `8080` | HTTP port (hosted mode) |
| `SF_PUBLIC_URL` | — | Public base URL without `/mcp` (hosted mode, required unless mock) |
| `SF_ALLOWED_ORG_ID` | — | Only accept tokens from this org (hosted mode, strongly recommended) |
| `SF_MOCK` | off | `1` = built-in sample data, no Salesforce calls (hosted mock mode needs no auth) |
| `SF_LOGIN_URL` | `https://login.salesforce.com` | My Domain URL; `https://test.salesforce.com` for sandboxes |
| `SF_CLIENT_ID` | — | External Client App Consumer Key (required for real orgs) |
| `SF_CALLBACK_PORT` | `8787` | Must match the registered callback URL |
| `SF_API_VERSION` | newest available | Pin e.g. `v62.0` |
| `SF_MAX_ROWS` | `200` | Row cap for any query |
| `SF_TOKEN_FILE` | `~/.config/salesforce-mcp/tokens.json` | Token cache location |

## Debugging

- Claude Desktop server log: `~/Library/Logs/Claude/mcp-server-salesforce.log`
- Interactive tool testing: `npm run inspect` (MCP Inspector)
- Never write to stdout in server code — it is the MCP channel. Log with `console.error`.

## Layout

```
src/index.ts       entry point: stdio (local) or HTTP (hosted)
src/server.ts      MCP server factory + instructions for Claude
src/http.ts        hosted mode: /mcp, OAuth resource metadata, Salesforce token verification
src/session.ts     per-request Salesforce user (hosted mode)
src/tools.ts       tool definitions (names/descriptions are the contract skills will rely on)
src/backend.ts     CrmBackend interface
src/salesforce.ts  real backend — Salesforce REST API (/services/data)
src/mock.ts        sample-data backend (SF_MOCK=1)
src/auth.ts        OAuth 2.0 Authorization Code + PKCE, token cache, refresh
src/login.ts       npm run login / logout
test/smoke.mjs     end-to-end MCP test in mock mode (stdio)
test/http.mjs      hosted-mode test against a fake Salesforce
Dockerfile, .choreo/component.yaml   container + Choreo descriptor
```

## Not yet verified against a real org

The real-org path compiles and fails cleanly without config, but has not been run against Salesforce.
Things to watch on first use: whether the org accepts the `http://localhost` callback as registered,
and field-level-security errors on optional sections (these come back as `{ "unavailable": ... }`
instead of failing the whole tool).
