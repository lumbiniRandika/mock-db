# salesforce-mcp

A local MCP server that lets Claude (Desktop or Code) read Salesforce CRM data **as the signed-in user**.
Ask Claude things like *"How's the Contoso deal going?"* or *"What's in my pipeline closing this month?"* —
Claude decides it needs Salesforce data and calls these tools.

Read-only. Salesforce sharing rules and field-level security apply, because every call is made with the user's own OAuth token.

## Tools

All tools run as the signed-in Salesforce user, so Salesforce's object permissions, field-level
security, sharing, validation and duplicate rules apply. Tool groups can be limited with `SF_TOOLSETS`.

| Group | Tool | What it does | Salesforce API |
|---|---|---|---|
| core | `whoami` | Signed-in user and org | userinfo / identity |
| core | `search_accounts` | Company name → Account Ids | SOQL Account |
| core | `get_account` | Account + opportunities + contacts | SOQL Account, Opportunity, Contact |
| core | `list_my_opportunities` | My pipeline (stage / close-date filters) | SOQL Opportunity |
| core | `get_opportunity` | Deal + contact roles + products + stage history | SOQL Opportunity, OpportunityContactRole, OpportunityLineItem, OpportunityHistory |
| core | `search_contacts` | People by name or email | SOQL Contact |
| core | `list_activities` | Tasks and meetings for an account, deal or me | SOQL Task, Event |
| core | `describe_object` | Fields of any object (incl. custom) | sObject Describe |
| core | `run_soql` | Read-only `SELECT`, row-capped | Query |
| core | `logout` | Delete cached tokens (local mode) | — |
| cases | `search_cases` | Cases by account, case number (suffix), subject keyword, status | SOQL Case |
| cases | `get_case` | Full case context: details, comments, emails, field history, feed posts | SOQL Case, CaseComment, EmailMessage, CaseHistory, CaseFeed |
| reports | `list_reports` | Find reports by name | SOQL Report |
| reports | `run_report` | Run a report → groups, totals, rows | Analytics `GET /analytics/reports/{id}` |
| reports | `list_report_types` | Report types for new reports | Analytics `GET /analytics/reportTypes` |
| reports | `describe_report_type` | Columns of a report type | Analytics `GET /analytics/reportTypes/{type}` |
| reports | `create_report` ✏️ | New report from a type, or a copy of an existing one | Analytics `POST /analytics/reports` (`?cloneId=`), `PATCH` |
| accounts-write | `create_account` ✏️ | Create an Account (duplicate hints, required-field check) | `POST /sobjects/Account` |
| accounts-write | `update_account` ✏️ | Change Account fields (shows current → new) | `PATCH /sobjects/Account/{id}` |

✏️ **Writes take two calls.** The first returns a preview and a `confirmToken` (an HMAC over the user,
tool and arguments); nothing is saved. Only a second call with the same arguments and that token writes.
A token can't be reused for different arguments, and previews are re-validated before writing.
New reports go to the user's private reports folder unless `folderId` is given.

The server also sends **instructions** to Claude on connect, describing when to use which tools and
that writes need the user's explicit approval.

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
| `SF_TOOLSETS` | `all` | Comma list of tool groups: `core`, `cases`, `reports`, `accounts-write` |
| `SF_CASE_EXTRA_FIELDS` | — | Extra Case fields for case tools, e.g. `Product__c,Version__c` |
| `SF_PREVIEW_SECRET` | random per start | Secret for write confirm tokens; set it so previews survive restarts / multiple replicas |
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
test/http.mjs      hosted-mode auth test against a fake Salesforce
test/http-tools.mjs  real backend (cases, reports, writes) against a fake Salesforce
Dockerfile, .choreo/component.yaml   container + Choreo descriptor
```

## Not yet verified against a real org

The real-org path compiles and fails cleanly without config, but has not been run against Salesforce.
Things to watch on first use: whether the org accepts the `http://localhost` callback as registered,
and field-level-security errors on optional sections (these come back as `{ "unavailable": ... }`
instead of failing the whole tool).
