// Starts the server in mock mode over stdio (exactly like Claude does) and exercises every tool.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [new URL("../dist/index.js", import.meta.url).pathname],
  env: { ...process.env, SF_MOCK: "1" },
  stderr: "ignore",
});
const client = new Client({ name: "smoke-test", version: "1.0.0" });
await client.connect(transport);

const text = (r) => r.content.map((c) => c.text).join("");
const json = (r) => JSON.parse(text(r).replace(/^\[MOCK DATA[^\n]*\n/, ""));
const call = (name, args = {}) => client.callTool({ name, arguments: args });
let passed = 0;
const check = async (label, fn) => { await fn(); passed++; console.log(`  ✓ ${label}`); };

console.log("Server instructions present:", Boolean(client.getInstructions()));
const { tools } = await client.listTools();
console.log("Tools:", tools.map((t) => t.name).join(", "));

await check("whoami", async () => assert.equal(json(await call("whoami")).name, "Sam Seller"));
await check("search_accounts", async () => {
  const rows = json(await call("search_accounts", { name: "contoso" }));
  assert.equal(rows[0].Name, "Contoso Bank");
});
await check("get_account (with opportunities + contacts)", async () => {
  const acc = json(await call("get_account", { accountId: "001000000000002AAA" }));
  assert.equal(acc.opportunities.length, 2);
  assert.equal(acc.contacts.length, 2);
});
await check("list_my_opportunities (open only)", async () => {
  const opps = json(await call("list_my_opportunities"));
  assert.ok(opps.every((o) => !o.IsClosed && o.OwnerId === "005000000000001AAA"));
  assert.equal(opps.length, 2);
});
await check("get_opportunity", async () => {
  const o = json(await call("get_opportunity", { opportunityId: "006000000000002AAA" }));
  assert.equal(o.StageName, "Negotiation/Review");
  assert.ok(o.contactRoles.length > 0);
});
await check("search_contacts", async () => assert.equal(json(await call("search_contacts", { term: "priya" }))[0].Title, "CISO"));
await check("list_activities (account scope)", async () => {
  const a = json(await call("list_activities", { accountId: "001000000000002AAA", days: 30 }));
  assert.equal(a.tasks.length + a.events.length, 2);
});
await check("describe_object", async () => assert.ok(json(await call("describe_object", { objectName: "Opportunity" })).fields.length > 5));
await check("run_soql returns a clean error in mock mode", async () => assert.equal((await call("run_soql", { query: "SELECT Id FROM Account" })).isError, true));
await check("invalid Id is rejected by schema", async () => {
  const r = await call("get_account", { accountId: "not-an-id" }).catch((e) => ({ isError: true, content: [{ text: String(e) }] }));
  assert.equal(r.isError, true);
});

// ---------- new tools ----------
await check("19 tools registered (SF_TOOLSETS default = all)", async () => assert.equal(tools.length, 19));
await check("search_cases: open cases for an account", async () => {
  const rows = json(await call("search_cases", { accountId: "001000000000002AAA" }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].CaseNumber, "00001024");
});
await check("search_cases: by case-number suffix, any status", async () => {
  assert.equal(json(await call("search_cases", { caseNumber: "987", status: "all" }))[0].Status, "Closed");
});
await check("get_case: full context with comments", async () => {
  const c = json(await call("get_case", { caseIdOrNumber: "1024" }));
  assert.equal(c.Subject.startsWith("Token endpoint"), true);
  assert.equal(c.comments.length, 2);
});
await check("list_reports + run_report (summary with groups and totals)", async () => {
  const [r] = json(await call("list_reports", { search: "pipeline" }));
  const run = json(await call("run_report", { reportId: r.Id }));
  assert.equal(run.format, "SUMMARY");
  assert.ok(run.groups.find((g) => g.group === "Total").totals["Sum of Amount"]);
});
await check("list_report_types + describe_report_type", async () => {
  const types = json(await call("list_report_types", { search: "case" }));
  assert.equal(types[0].type, "CaseList");
  const d = json(await call("describe_report_type", { reportType: "CaseList", search: "status" }));
  assert.equal(d.categories[0].columns[0].name, "STATUS");
});

const reportArgs = { name: "My escalated cases", reportType: "CaseList", columns: ["CASE_NUMBER", "SUBJECT", "STATUS"], groupBy: ["PRIORITY"] };
let token;
await check("create_report: first call is a preview with a confirmToken (nothing saved)", async () => {
  const p = json(await call("create_report", reportArgs));
  assert.match(p.status, /^preview/);
  assert.ok(p.confirmToken);
  token = p.confirmToken;
  assert.equal(json(await call("list_reports", { search: "My escalated" })).length, 0);
});
await check("create_report: wrong token is refused", async () => {
  const r = await call("create_report", { ...reportArgs, confirmToken: "not-the-token" });
  assert.equal(r.isError, true);
});
await check("create_report: token for different arguments is refused", async () => {
  const r = await call("create_report", { ...reportArgs, name: "Something else", confirmToken: token });
  assert.equal(r.isError, true);
});
await check("create_report: confirm creates it", async () => {
  const r = json(await call("create_report", { ...reportArgs, confirmToken: token }));
  assert.equal(r.created, true);
  assert.equal(json(await call("list_reports", { search: "My escalated" })).length, 1);
});
await check("create_report: unknown column is a blocker (no token)", async () => {
  const p = json(await call("create_report", { name: "Bad", reportType: "CaseList", columns: ["NOPE"] }));
  assert.equal(p.status, "blocked");
  assert.equal(p.confirmToken, undefined);
});

await check("create_account: missing required field blocks", async () => {
  const p = json(await call("create_account", { fields: { Industry: "Banking" } }));
  assert.equal(p.status, "blocked");
  assert.ok(p.blockers.some((b) => b.includes("Account Name")));
});
await check("create_account: preview warns about a possible duplicate, confirm creates", async () => {
  const args = { fields: { Name: "Contoso", Industry: "Banking" } };
  const p = json(await call("create_account", args));
  assert.ok(p.warnings.some((w) => w.includes("Possible duplicate") && w.includes("Contoso Bank")));
  const r = json(await call("create_account", { ...args, confirmToken: p.confirmToken }));
  assert.equal(r.created, true);
  assert.equal(json(await call("search_accounts", { name: "contoso" })).length, 2);
});
await check("update_account: preview shows from → to, confirm applies", async () => {
  const args = { accountId: "001000000000003AAA", fields: { Type: "Partner" } };
  const p = json(await call("update_account", args));
  assert.deepEqual(p.details.changes[0], { field: "Account Type (Type)", from: "Customer", to: "Partner" });
  json(await call("update_account", { ...args, confirmToken: p.confirmToken }));
  assert.equal(json(await call("get_account", { accountId: "001000000000003AAA" })).Type, "Partner");
});
await check("update_account: read-only field blocks", async () => {
  const p = json(await call("update_account", { accountId: "001000000000003AAA", fields: { CreatedDate: "2020-01-01" } }));
  assert.equal(p.status, "blocked");
});

// SF_TOOLSETS limits the tools exposed
{
  const t2 = new StdioClientTransport({ command: process.execPath, args: [new URL("../dist/index.js", import.meta.url).pathname], env: { ...process.env, SF_MOCK: "1", SF_TOOLSETS: "core,cases" }, stderr: "ignore" });
  const c2 = new Client({ name: "smoke-toolsets", version: "1.0.0" });
  await c2.connect(t2);
  await check("SF_TOOLSETS=core,cases exposes 12 tools and no write tools", async () => {
    const names = (await c2.listTools()).tools.map((t) => t.name);
    assert.equal(names.length, 12);
    assert.ok(!names.includes("create_account") && !names.includes("create_report"));
  });
  await c2.close();
}

await client.close();
console.log(`\n${passed} checks passed.`);
