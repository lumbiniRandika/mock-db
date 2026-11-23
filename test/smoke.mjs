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

await client.close();
console.log(`\n${passed} checks passed.`);
