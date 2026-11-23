import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { clearTokens } from "./auth.js";
import { SF_ID, type CrmBackend } from "./backend.js";
import { sessionStore, type SfSession } from "./session.js";

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;
const sfId = (what: string) => z.string().regex(SF_ID, `Must be a 15- or 18-character Salesforce ${what} Id`);

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

/** Run a tool body, returning JSON text on success and a readable error (not a crash) on failure. */
async function run(body: () => Promise<unknown>, backend: CrmBackend): Promise<ToolResult> {
  try {
    const data = await body();
    const prefix = backend.mode === "mock" ? "[MOCK DATA — not from a real Salesforce org]\n" : "";
    return { content: [{ type: "text", text: prefix + JSON.stringify(data, null, 2) }] };
  } catch (err) {
    return { isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] };
  }
}

/**
 * Register a tool. In hosted (HTTP) mode the verified Salesforce session arrives on
 * extra.authInfo.extra.session; the handler runs inside it so backend calls use that user's token.
 */
function register(server: McpServer, name: string, config: Record<string, unknown>, handler: (args: any) => Promise<ToolResult>): void {
  server.registerTool(name, config as any, ((args: unknown, extra: any) => {
    const session = extra?.authInfo?.extra?.session as SfSession | undefined;
    return session ? sessionStore.run(session, () => handler(args)) : handler(args);
  }) as any);
}

export function registerTools(server: McpServer, backend: CrmBackend): void {
  register(server, "whoami", {
    title: "Salesforce: who am I",
    description: "Returns the Salesforce user this connector is signed in as (name, username, email, org). Use it to confirm the connection or when the user says 'my' (my deals, my accounts).",
    inputSchema: {},
    annotations: readOnly,
  }, () => run(() => backend.whoami(), backend));

  register(server, "search_accounts", {
    title: "Salesforce: search accounts",
    description: "Find Salesforce Accounts (customers, prospects, partners) by full or partial company name. Returns Id, name, type, industry, country, owner. Use this first to turn a company name into an Account Id.",
    inputSchema: { name: z.string().min(2).describe("Full or partial company name, e.g. 'Northwind'") },
    annotations: readOnly,
  }, ({ name }) => run(() => backend.searchAccounts(name), backend));

  register(server, "get_account", {
    title: "Salesforce: get account details",
    description: "Full profile of one Salesforce Account: firmographics, owner, description, plus its opportunities (open first) and key contacts. Use for account briefs, meeting prep, or 'tell me about <customer>'.",
    inputSchema: { accountId: sfId("Account").describe("Account Id from search_accounts") },
    annotations: readOnly,
  }, ({ accountId }) => run(() => backend.getAccount(accountId), backend));

  register(server, "list_my_opportunities", {
    title: "Salesforce: list my opportunities",
    description: "Opportunities (deals) owned by the signed-in user — the user's pipeline. Open deals by default, sorted by close date. Optionally filter by stage or close date. Use for pipeline reviews, forecasts, 'what's closing this month'.",
    inputSchema: {
      stage: z.string().optional().describe("Exact StageName, e.g. 'Negotiation/Review'"),
      closingBefore: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().describe("Only deals closing on or before this date (YYYY-MM-DD)"),
      includeClosed: z.boolean().optional().describe("Include Closed Won / Closed Lost deals (default false)"),
    },
    annotations: readOnly,
  }, (args) => run(() => backend.listMyOpportunities(args), backend));

  register(server, "get_opportunity", {
    title: "Salesforce: get opportunity details",
    description: "Full detail of one Opportunity (deal): stage, amount, close date, probability, forecast category, next step, contact roles, products, and stage/amount history. Use to assess deal health or prepare for a deal discussion.",
    inputSchema: { opportunityId: sfId("Opportunity").describe("Opportunity Id") },
    annotations: readOnly,
  }, ({ opportunityId }) => run(() => backend.getOpportunity(opportunityId), backend));

  register(server, "search_contacts", {
    title: "Salesforce: search contacts",
    description: "Find Salesforce Contacts (people at customer/prospect companies) by name or email. Returns title, email, phone and their Account.",
    inputSchema: { term: z.string().min(2).describe("Name or email fragment") },
    annotations: readOnly,
  }, ({ term }) => run(() => backend.searchContacts(term), backend));

  register(server, "list_activities", {
    title: "Salesforce: list activities",
    description: "Tasks and meetings (Events) recorded in Salesforce, within N days back and forward. Scope to an Account or Opportunity, or omit both for the signed-in user's own activities. Use for 'what's happened with <customer>', follow-ups, and upcoming meetings.",
    inputSchema: {
      accountId: sfId("Account").optional(),
      opportunityId: sfId("Opportunity").optional(),
      days: z.number().int().min(1).max(365).default(30).describe("Window in days, both past and future (default 30)"),
    },
    annotations: readOnly,
  }, (args) => run(() => backend.listActivities(args), backend));

  register(server, "describe_object", {
    title: "Salesforce: describe object",
    description: "Lists the fields (including custom __c fields and picklist values) of a Salesforce object such as Account, Opportunity, Contact, Lead, Task, or a custom object. Call this before writing a run_soql query that uses fields you are not sure exist.",
    inputSchema: { objectName: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).describe("API name, e.g. 'Opportunity' or 'Contract__c'") },
    annotations: readOnly,
  }, ({ objectName }) => run(() => backend.describeObject(objectName), backend));

  register(server, "run_soql", {
    title: "Salesforce: run read-only SOQL",
    description: "Runs a read-only SOQL SELECT query for questions the other tools don't cover (aggregates, custom objects, custom fields, cross-object filters). SELECT only; results are capped. Prefer the specific tools when they fit; use describe_object first to confirm field names.",
    inputSchema: { query: z.string().min(10).describe("SOQL, e.g. SELECT StageName, SUM(Amount) FROM Opportunity WHERE IsClosed = false GROUP BY StageName") },
    annotations: readOnly,
  }, ({ query }) => run(() => backend.runSoql(query), backend));

  register(server, "logout", {
    title: "Salesforce: sign out",
    description: "Deletes the cached Salesforce tokens. The next Salesforce tool call opens the browser to sign in again. Use only when the user asks to sign out or switch Salesforce user/org.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, () => run(async () => {
    await clearTokens();
    return { signedOut: true };
  }, backend));
}
