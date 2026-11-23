import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { config } from "./config.js";
import { mockBackend } from "./mock.js";
import { salesforceBackend } from "./salesforce.js";
import { registerTools } from "./tools.js";

// Sent to the client on connect: tells Claude when this server is the right source.
const INSTRUCTIONS = `This server connects Claude to the company's Salesforce CRM, acting as the signed-in Salesforce user: their sharing rules, field permissions and object permissions apply to every read and write.

Use these tools whenever the user asks about customers, accounts, prospects, deals/opportunities, pipeline, forecasts, contacts, support cases/tickets, Salesforce reports, or sales activities — even if they don't say "Salesforce".

Typical flows:
- Account or meeting context: search_accounts → get_account → list_activities (and search_cases for open tickets).
- Ticket context (for meetings, escalations, demos, presentations): search_cases → get_case.
- Figures that already have a report: list_reports → run_report.
- New Salesforce report: prefer copying a similar report (list_reports → create_report with cloneFromReportId); otherwise list_report_types → describe_report_type → create_report.
- Pipeline: list_my_opportunities, get_opportunity. Anything else: describe_object, then run_soql (read-only).

Writes (create_report, create_account, update_account) always take two calls: the first returns a preview and a confirmToken. Show the preview and any warnings (especially possible duplicates) to the user and get their explicit approval before the second call. Never confirm on the user's behalf.

Rules: never invent CRM data — if a tool returns nothing, say so. Quote amounts and dates exactly as returned. If a result is marked MOCK DATA, tell the user it is sample data.`;

export function createServer(): McpServer {
  const server = new McpServer({ name: "salesforce", version: "0.3.0" }, { instructions: INSTRUCTIONS });
  registerTools(server, config.mock ? mockBackend : salesforceBackend);
  return server;
}
