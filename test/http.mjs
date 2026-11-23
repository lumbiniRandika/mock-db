// Tests hosted (HTTP) mode end-to-end against a fake Salesforce running on localhost:
// 401 challenge + protected-resource metadata, token verification via userinfo, org pinning,
// and that the verified user's identity reaches the real backend's SOQL queries.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SF_PORT = 19123, MCP_PORT = 18123, GOOD = "good-token", ORG = "00DFAKEORG000001AAA";
const SF = `http://127.0.0.1:${SF_PORT}`, MCP = `http://127.0.0.1:${MCP_PORT}`;
const queries = [];

// ---- fake Salesforce ----
const fakeSf = createServer((req, res) => {
  const url = new URL(req.url, SF);
  const json = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.headers.authorization !== `Bearer ${GOOD}`) return json(401, [{ errorCode: "INVALID_SESSION_ID" }]);
  if (url.pathname === "/services/oauth2/userinfo") {
    return json(200, { user_id: "005FAKEUSER00001AAA", organization_id: ORG, preferred_username: "tess@example.com", name: "Tess Tester", email: "tess@example.com", urls: { rest: `${SF}/services/data/v{version}/` } });
  }
  if (url.pathname === "/services/data") return json(200, [{ version: "61.0" }, { version: "62.0" }]);
  if (url.pathname === "/services/data/v62.0/query") {
    queries.push(url.searchParams.get("q"));
    return json(200, { totalSize: 1, done: true, records: [{ attributes: { type: "X" }, Id: "006FAKEOPP000001AAA", Name: "Fake Deal" }] });
  }
  json(404, [{ errorCode: "NOT_FOUND" }]);
}).listen(SF_PORT);

function startServer(extraEnv) {
  const child = spawn(process.execPath, [new URL("../dist/index.js", import.meta.url).pathname], {
    env: { PATH: process.env.PATH, SF_TRANSPORT: "http", PORT: String(MCP_PORT), SF_PUBLIC_URL: MCP, SF_LOGIN_URL: SF, ...extraEnv },
    stdio: ["ignore", "ignore", "pipe"],
  });
  return new Promise((resolve) => child.stderr.on("data", (d) => { if (String(d).includes("listening")) resolve(child); }));
}
const connect = async (token) => {
  const client = new Client({ name: "http-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${MCP}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
};
const payload = (r) => JSON.parse(r.content[0].text);
let passed = 0;
const check = async (label, fn) => { await fn(); passed++; console.log(`  ✓ ${label}`); };

let server = await startServer({ SF_ALLOWED_ORG_ID: ORG.slice(0, 15) });
try {
  await check("no token → 401 with resource_metadata challenge", async () => {
    const r = await fetch(`${MCP}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{}" });
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") ?? "", /resource_metadata="http:\/\/127\.0\.0\.1:18123\/\.well-known\/oauth-protected-resource\/mcp"/);
  });
  await check("protected resource metadata names Salesforce as the authorization server", async () => {
    const m = await (await fetch(`${MCP}/.well-known/oauth-protected-resource/mcp`)).json();
    assert.equal(m.resource, `${MCP}/mcp`);
    assert.deepEqual(m.authorization_servers, [SF]);
  });
  await check("bad token → 401", async () => {
    await assert.rejects(connect("bad-token"));
  });
  await check("good token → tools listed", async () => {
    const c = await connect(GOOD);
    assert.equal((await c.listTools()).tools.length, 10);
    await c.close();
  });
  await check("whoami returns the verified Salesforce user", async () => {
    const c = await connect(GOOD);
    const me = payload(await c.callTool({ name: "whoami", arguments: {} }));
    assert.equal(me.name, "Tess Tester");
    assert.equal(me.instanceUrl, SF);
    await c.close();
  });
  await check("list_my_opportunities queries Salesforce as that user (session reaches the backend)", async () => {
    const c = await connect(GOOD);
    const rows = payload(await c.callTool({ name: "list_my_opportunities", arguments: {} }));
    assert.equal(rows[0].Name, "Fake Deal");
    assert.ok(!("attributes" in rows[0]));
    assert.match(queries.at(-1), /OwnerId = '005FAKEUSER00001AAA'/);
    await c.close();
  });
  await check("GET /mcp → 405 (stateless server)", async () => {
    assert.equal((await fetch(`${MCP}/mcp`)).status, 405);
  });
} finally {
  server.kill();
}

server = await startServer({ SF_ALLOWED_ORG_ID: "00DOTHERORG0001" });
try {
  await check("token from a different org is rejected", async () => {
    await assert.rejects(connect(GOOD));
  });
} finally {
  server.kill();
  fakeSf.close();
}
console.log(`\n${passed} hosted-mode checks passed.`);
