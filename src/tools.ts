import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { clearTokens } from "./auth.js";
import { SF_ID, type CrmBackend, type WritePlan } from "./backend.js";
import { config } from "./config.js";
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

// ---------- Write confirmation ----------
// Write tools work in two calls: the first returns a preview plus a confirmToken; the write only
// happens when the same arguments come back with that token. The token is an HMAC over the user,
// tool and arguments, so it can't be reused for a different request or skipped.

const PREVIEW_SECRET = config.previewSecret || randomBytes(32).toString("hex");

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value as object).sort().map((k) => [k, stable((value as Record<string, unknown>)[k])]));
  }
  return value;
}

function previewToken(tool: string, args: unknown): string {
  const user = sessionStore.getStore()?.userId ?? "local";
  return createHmac("sha256", PREVIEW_SECRET).update(`${user}|${tool}|${JSON.stringify(stable(args))}`).digest("base64url").slice(0, 24);
}

async function confirmedWrite(
  tool: string,
  args: Record<string, unknown>,
  plan: () => Promise<WritePlan>,
  execute: () => Promise<unknown>,
): Promise<unknown> {
  const { confirmToken, ...request } = args;
  const expected = previewToken(tool, request);
  if (typeof confirmToken !== "string" || !confirmToken) {
    const p = await plan();
    const blocked = p.blockers.length > 0;
    return {
      status: blocked ? "blocked" : "preview — nothing has been saved yet",
      summary: p.summary,
      details: p.details,
      ...(p.blockers.length ? { blockers: p.blockers } : {}),
      ...(p.warnings.length ? { warnings: p.warnings } : {}),
      ...(blocked ? {} : { confirmToken: expected }),
      nextStep: blocked
        ? "Fix the blockers with the user, then call this tool again without confirmToken."
        : "Show this preview (and any warnings) to the user. Only if they explicitly approve, call this tool again with exactly the same arguments plus this confirmToken.",
    };
  }
  const a = Buffer.from(confirmToken);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error("This confirmation doesn't match the previewed request (the arguments changed, or the preview expired). Call the tool again without confirmToken to get a fresh preview.");
  }
  const p = await plan(); // re-validate right before writing
  if (p.blockers.length) throw new Error(`Not saved: ${p.blockers.join(" ")}`);
  return execute();
}

// ---------- Registration ----------

export const TOOL_GROUPS = ["core", "cases", "reports", "accounts-write"] as const;
type ToolGroup = (typeof TOOL_GROUPS)[number];
const groupEnabled = (group: ToolGroup) => config.toolsets.has("all") || config.toolsets.has(group);

/**
 * Register a tool (if its group is enabled via SF_TOOLSETS). In hosted (HTTP) mode the verified
 * Salesforce session arrives on extra.authInfo.extra.session; the handler runs inside it so backend
 * calls use that user's token.
 */
function register(server: McpServer, group: ToolGroup, name: string, config: Record<string, unknown>, handler: (args: any) => Promise<ToolResult>): void {
  if (!groupEnabled(group)) return;
  server.registerTool(name, config as any, ((args: unknown, extra: any) => {
    const session = extra?.authInfo?.extra?.session as SfSession | undefined;
    return session ? sessionStore.run(session, () => handler(args)) : handler(args);
  }) as any);
}

export function registerTools(server: McpServer, backend: CrmBackend): void {
  register(server, "core", "whoami", {
    title: "Salesforce: who am I",
    description: "Returns the Salesforce user this connector is signed in as (name, username, email, org). Use it to confirm the connection or when the user says 'my' (my deals, my accounts).",
    inputSchema: {},
    annotations: readOnly,
  }, () => run(() => backend.whoami(), backend));

  register(server, "core", "search_accounts", {
    title: "Salesforce: search accounts",
    description: "Find Salesforce Accounts (customers, prospects, partners) by full or partial company name. Returns Id, name, type, industry, country, owner. Use this first to turn a company name into an Account Id.",
    inputSchema: { name: z.string().min(2).describe("Full or partial company name, e.g. 'Northwind'") },
    annotations: readOnly,
  }, ({ name }) => run(() => backend.searchAccounts(name), backend));

  register(server, "core", "get_account", {
    title: "Salesforce: get account details",
    description: "Full profile of one Salesforce Account: firmographics, owner, description, plus its opportunities (open first) and key contacts. Use for account briefs, meeting prep, or 'tell me about <customer>'.",
    inputSchema: { accountId: sfId("Account").describe("Account Id from search_accounts") },
    annotations: readOnly,
  }, ({ accountId }) => run(() => backend.getAccount(accountId), backend));

  register(server, "core", "list_my_opportunities", {
    title: "Salesforce: list my opportunities",
    description: "Opportunities (deals) owned by the signed-in user — the user's pipeline. Open deals by default, sorted by close date. Optionally filter by stage or close date. Use for pipeline reviews, forecasts, 'what's closing this month'.",
    inputSchema: {
      stage: z.string().optional().describe("Exact StageName, e.g. 'Negotiation/Review'"),
      closingBefore: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().describe("Only deals closing on or before this date (YYYY-MM-DD)"),
      includeClosed: z.boolean().optional().describe("Include Closed Won / Closed Lost deals (default false)"),
    },
    annotations: readOnly,
  }, (args) => run(() => backend.listMyOpportunities(args), backend));

  register(server, "core", "get_opportunity", {
    title: "Salesforce: get opportunity details",
    description: "Full detail of one Opportunity (deal): stage, amount, close date, probability, forecast category, next step, contact roles, products, and stage/amount history. Use to assess deal health or prepare for a deal discussion.",
    inputSchema: { opportunityId: sfId("Opportunity").describe("Opportunity Id") },
    annotations: readOnly,
  }, ({ opportunityId }) => run(() => backend.getOpportunity(opportunityId), backend));

  register(server, "core", "search_contacts", {
    title: "Salesforce: search contacts",
    description: "Find Salesforce Contacts (people at customer/prospect companies) by name or email. Returns title, email, phone and their Account.",
    inputSchema: { term: z.string().min(2).describe("Name or email fragment") },
    annotations: readOnly,
  }, ({ term }) => run(() => backend.searchContacts(term), backend));

  register(server, "core", "list_activities", {
    title: "Salesforce: list activities",
    description: "Tasks and meetings (Events) recorded in Salesforce, within N days back and forward. Scope to an Account or Opportunity, or omit both for the signed-in user's own activities. Use for 'what's happened with <customer>', follow-ups, and upcoming meetings.",
    inputSchema: {
      accountId: sfId("Account").optional(),
      opportunityId: sfId("Opportunity").optional(),
      days: z.number().int().min(1).max(365).default(30).describe("Window in days, both past and future (default 30)"),
    },
    annotations: readOnly,
  }, (args) => run(() => backend.listActivities(args), backend));

  register(server, "core", "describe_object", {
    title: "Salesforce: describe object",
    description: "Lists the fields (including custom __c fields and picklist values) of a Salesforce object such as Account, Opportunity, Contact, Lead, Task, or a custom object. Call this before writing a run_soql query that uses fields you are not sure exist.",
    inputSchema: { objectName: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).describe("API name, e.g. 'Opportunity' or 'Contract__c'") },
    annotations: readOnly,
  }, ({ objectName }) => run(() => backend.describeObject(objectName), backend));

  register(server, "core", "run_soql", {
    title: "Salesforce: run read-only SOQL",
    description: "Runs a read-only SOQL SELECT query for questions the other tools don't cover (aggregates, custom objects, custom fields, cross-object filters). SELECT only; results are capped. Prefer the specific tools when they fit; use describe_object first to confirm field names.",
    inputSchema: { query: z.string().min(10).describe("SOQL, e.g. SELECT StageName, SUM(Amount) FROM Opportunity WHERE IsClosed = false GROUP BY StageName") },
    annotations: readOnly,
  }, ({ query }) => run(() => backend.runSoql(query), backend));

  register(server, "core", "logout", {
    title: "Salesforce: sign out",
    description: "Deletes the cached Salesforce tokens. The next Salesforce tool call opens the browser to sign in again. Use only when the user asks to sign out or switch Salesforce user/org.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, () => run(async () => {
    await clearTokens();
    return { signedOut: true };
  }, backend));

  // ---------- Cases (read) ----------

  register(server, "cases", "search_cases", {
    title: "Salesforce: search cases",
    description: "Find Salesforce Cases (support tickets) by account, case number, or a keyword in the subject. Open cases by default. Returns case number, subject, status, priority, escalation, account, contact, owner and dates. Use get_case for the full context of one case.",
    inputSchema: {
      accountId: sfId("Account").optional().describe("Only cases for this Account (Id from search_accounts)"),
      caseNumber: z.string().regex(/^\d{1,10}$/, "Digits only").optional().describe("Full case number or its last digits, e.g. 1024"),
      keyword: z.string().min(2).optional().describe("Word or phrase in the case subject"),
      status: z.enum(["open", "closed", "all"]).default("open"),
    },
    annotations: readOnly,
  }, (args) => run(() => backend.searchCases(args), backend));

  register(server, "cases", "get_case", {
    title: "Salesforce: get case context",
    description: "Full context of one Salesforce Case (support ticket): subject, description, status, priority, type, reason, escalation, account, contact, owner and dates, plus case comments, email thread, field history and feed posts (long texts are shortened). Use before customer meetings, escalations, demos or presentations that need the ticket's background.",
    inputSchema: {
      caseIdOrNumber: z.string().regex(/^(?:500[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?|\d{1,10})$/, "A Case Id (starts with 500) or a case number")
        .describe("Case Id or case number, e.g. 00001024 or 1024"),
    },
    annotations: readOnly,
  }, ({ caseIdOrNumber }) => run(() => backend.getCase(caseIdOrNumber), backend));

  // ---------- Reports ----------

  register(server, "reports", "list_reports", {
    title: "Salesforce: find reports",
    description: "Find existing Salesforce reports by name (most recently changed first). Returns Id, name, folder, format and a link. Use before run_report, or to find a report to copy with create_report.",
    inputSchema: { search: z.string().min(2).optional().describe("Part of the report name, e.g. 'pipeline'") },
    annotations: readOnly,
  }, ({ search }) => run(() => backend.listReports(search), backend));

  register(server, "reports", "run_report", {
    title: "Salesforce: run report",
    description: "Runs an existing Salesforce report as the signed-in user and returns its groups, totals and detail rows (capped). Use for pipeline, forecast, case or any other figures that already have a report.",
    inputSchema: { reportId: sfId("Report").describe("Report Id from list_reports") },
    annotations: readOnly,
  }, ({ reportId }) => run(() => backend.runReport(reportId), backend));

  register(server, "reports", "list_report_types", {
    title: "Salesforce: list report types",
    description: "Lists the report types available for building a new report (e.g. Opportunities, Cases, Accounts and Contacts). Use before create_report when starting from scratch.",
    inputSchema: { search: z.string().min(2).optional().describe("Filter by name, e.g. 'case'") },
    annotations: readOnly,
  }, ({ search }) => run(() => backend.listReportTypes(search), backend));

  register(server, "reports", "describe_report_type", {
    title: "Salesforce: describe report type",
    description: "Lists the columns (API names, labels, data types) of a report type. Use to pick columns, groupings and filters for create_report.",
    inputSchema: {
      reportType: z.string().regex(/^[A-Za-z0-9_$.-]+$/).describe("Report type from list_report_types, e.g. 'Opportunity'"),
      search: z.string().min(2).optional().describe("Only columns whose name or label contains this"),
    },
    annotations: readOnly,
  }, ({ reportType, search }) => run(() => backend.describeReportType(reportType, search), backend));

  const reportFilter = z.object({
    column: z.string().regex(/^[A-Za-z0-9_$.]+$/),
    operator: z.enum(["equals", "notEqual", "lessThan", "greaterThan", "lessOrEqual", "greaterOrEqual", "contains", "notContain", "startsWith", "includes", "excludes", "within"]),
    value: z.string(),
  });

  register(server, "reports", "create_report", {
    title: "Salesforce: create report",
    description: "Saves a NEW report in Salesforce, either by copying an existing report (cloneFromReportId — easiest) or from a report type with chosen columns. Optional grouping (max 3), filters and a relative date filter. Saved to the user's private reports folder unless folderId is given. TWO STEPS: call without confirmToken to get a preview; show it to the user; only after they approve, call again with the same arguments plus the confirmToken.",
    inputSchema: {
      name: z.string().min(1).max(40).describe("Report name (max 40 characters)"),
      description: z.string().max(255).optional(),
      cloneFromReportId: sfId("Report").optional().describe("Copy this existing report (from list_reports)"),
      reportType: z.string().regex(/^[A-Za-z0-9_$.-]+$/).optional().describe("Report type when not copying (from list_report_types)"),
      format: z.enum(["TABULAR", "SUMMARY"]).optional().describe("SUMMARY is used automatically when groupBy is given"),
      columns: z.array(z.string().regex(/^[A-Za-z0-9_$.]+$/)).max(50).optional().describe("Column API names from describe_report_type"),
      groupBy: z.array(z.string().regex(/^[A-Za-z0-9_$.]+$/)).max(3).optional(),
      filters: z.array(reportFilter).max(20).optional().describe("Replaces the filters of a copied report"),
      dateFilter: z.object({
        column: z.string().regex(/^[A-Za-z0-9_$.]+$/),
        duration: z.string().regex(/^[A-Z0-9_:]+$/).describe("e.g. THIS_FISCAL_QUARTER, LAST_N_DAYS:30, THIS_YEAR"),
      }).optional(),
      folderId: sfId("Folder").optional().describe("Save to this report folder instead of the user's private folder"),
      confirmToken: z.string().optional().describe("Only on the second call, after the user approved the preview"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, (args) => run(() => confirmedWrite("create_report", args,
    () => backend.planCreateReport(args), () => backend.createReport(args)), backend));

  // ---------- Accounts (write) ----------

  const fieldValues = z.record(z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .refine((v) => Object.keys(v).length > 0, "Give at least one field")
    .describe("Field API names → values, e.g. {\"Name\": \"Contoso Ltd\", \"Industry\": \"Banking\"}. Use describe_object Account for valid fields and picklist values.");

  register(server, "accounts-write", "create_account", {
    title: "Salesforce: create account",
    description: "Creates a Salesforce Account. The preview checks field names, required fields and the user's permissions, and lists possible duplicates; Salesforce's own validation and duplicate rules also apply when saving. TWO STEPS: call without confirmToken to get a preview; show it (including duplicate warnings) to the user; only after they approve, call again with the same arguments plus the confirmToken.",
    inputSchema: {
      fields: fieldValues,
      confirmToken: z.string().optional().describe("Only on the second call, after the user approved the preview"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, (args) => run(() => confirmedWrite("create_account", args,
    () => backend.planCreateAccount(args.fields), () => backend.createAccount(args.fields)), backend));

  register(server, "accounts-write", "update_account", {
    title: "Salesforce: update account",
    description: "Changes fields on an existing Salesforce Account. The preview shows each field's current and new value. TWO STEPS: call without confirmToken to get a preview; show it to the user; only after they approve, call again with the same arguments plus the confirmToken.",
    inputSchema: {
      accountId: sfId("Account"),
      fields: fieldValues,
      confirmToken: z.string().optional().describe("Only on the second call, after the user approved the preview"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, (args) => run(() => confirmedWrite("update_account", args,
    () => backend.planUpdateAccount(args.accountId, args.fields), () => backend.updateAccount(args.accountId, args.fields)), backend));
}
