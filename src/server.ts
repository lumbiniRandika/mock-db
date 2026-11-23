import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { config } from "./config.js";
import { mockBackend } from "./mock.js";
import { salesforceBackend } from "./salesforce.js";
import { registerTools } from "./tools.js";

// Sent to the client on connect: tells Claude when this server is the right source.
const INSTRUCTIONS = `This server gives read-only access to the company's Salesforce CRM, acting as the signed-in Salesforce user (their sharing rules and field permissions apply).

Use these tools whenever the user asks about customers, accounts, prospects, deals/opportunities, pipeline, forecasts, contacts at customer companies, or sales meetings and activities — even if they don't say "Salesforce".

Typical flow: search_accounts (name → Account Id) → get_account / list_activities; list_my_opportunities for "my pipeline"; get_opportunity for deal detail. For anything else (aggregates, custom fields/objects), call describe_object, then run_soql.

Rules: never invent CRM data — if a tool returns nothing, say so. Quote amounts and dates exactly as returned. If a result is marked MOCK DATA, tell the user it is sample data.`;

export function createServer(): McpServer {
  const server = new McpServer({ name: "salesforce", version: "0.2.0" }, { instructions: INSTRUCTIONS });
  registerTools(server, config.mock ? mockBackend : salesforceBackend);
  return server;
}
