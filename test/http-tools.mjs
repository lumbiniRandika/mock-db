// Exercises the REAL Salesforce backend for the case, report and account tools in hosted mode,
// against a fake Salesforce that answers the REST + Analytics endpoints. Checks the requests we
// send (SOQL, write bodies) and how we parse responses (report factMap, error bodies).
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const SF_PORT = 19223, MCP_PORT = 18223, TOKEN = "good-token";
const SF = `http://127.0.0.1:${SF_PORT}`, MCP = `http://127.0.0.1:${MCP_PORT}`;
const V = "/services/data/v62.0";
const seen = { queries: [], writes: [] };
const attrs = { attributes: { type: "X" } };

const report = {
  reportMetadata: { id: "00OFAKEREPORT01AAA", name: "Pipeline", reportFormat: "SUMMARY", detailColumns: ["OPPORTUNITY_NAME", "AMOUNT"], aggregates: ["s!AMOUNT", "RowCount"] },
  reportExtendedMetadata: {
    detailColumnInfo: { OPPORTUNITY_NAME: { label: "Opportunity Name" }, AMOUNT: { label: "Amount" } },
    aggregateColumnInfo: { "s!AMOUNT": { label: "Sum of Amount" }, RowCount: { label: "Record Count" } },
  },
  groupingsDown: { groupings: [{ key: "0", label: "Prospecting", groupings: [] }, { key: "1", label: "Negotiation", groupings: [] }] },
  groupingsAcross: { groupings: [] },
  factMap: {
    "0!T": { aggregates: [{ label: "USD 100" }, { label: "1" }], rows: [{ dataCells: [{ label: "Deal A" }, { label: "USD 100" }] }] },
    "1!T": { aggregates: [{ label: "USD 200" }, { label: "1" }], rows: [{ dataCells: [{ label: "Deal B" }, { label: "USD 200" }] }] },
    "T!T": { aggregates: [{ label: "USD 300" }, { label: "2" }] },
  },
  allData: true,
};

function queryResult(q) {
  const from = q.match(/\bFROM\s+(\w+)/i)?.[1];
  switch (from) {
    case "Case": return [{ ...attrs, Id: "500FAKECASE0001AAA", CaseNumber: "00001024", Subject: "Fake ticket", Description: "x".repeat(5000), Account: { ...attrs, Name: "Fake Co" } }];
    case "CaseComment": return [{ ...attrs, CommentBody: "first comment", IsPublished: true }];
    case "EmailMessage": return [{ ...attrs, Subject: "Re: ticket", TextBody: "y".repeat(3000) }];
    case "CaseHistory": throw Object.assign(new Error(), { status: 400, body: [{ errorCode: "INVALID_TYPE", message: "sObject type 'CaseHistory' is not supported." }] });
    case "CaseFeed": return [];
    case "Report": return [{ ...attrs, Id: "00OFAKEREPORT01AAA", Name: "Pipeline", FolderName: "Sales" }];
    case "Account":
      return /WHERE Id =/.test(q)
        ? [{ ...attrs, Id: "001FAKEACCOUNT1AAA", Name: "Contoso Bank", Industry: "Retail" }]
        : [{ ...attrs, Id: "001FAKEACCOUNT1AAA", Name: "Contoso Bank", Owner: { ...attrs, Name: "Alex" } }];
    default: return [];
  }
}

const accountDescribe = { fields: [
  { name: "Name", label: "Account Name", type: "string", createable: true, updateable: true, nillable: false, defaultedOnCreate: false },
  { name: "Industry", label: "Industry", type: "picklist", createable: true, updateable: true, nillable: true, defaultedOnCreate: false, picklistValues: [{ value: "Banking", active: true }, { value: "Retail", active: true }] },
  { name: "OwnerId", label: "Owner ID", type: "reference", createable: true, updateable: true, nillable: false, defaultedOnCreate: true },
  { name: "IsDeleted", label: "Deleted", type: "boolean", createable: false, updateable: false, nillable: false, defaultedOnCreate: true },
  { name: "CreatedDate", label: "Created Date", type: "datetime", createable: false, updateable: false, nillable: false, defaultedOnCreate: true },
] };

const reportType = { reportMetadata: { reportType: { label: "Opportunities" } }, reportTypeMetadata: { categories: [{ label: "Opportunity Info", columns: {
  OPPORTUNITY_NAME: { label: "Opportunity Name", dataType: "string", filterable: true },
  AMOUNT: { label: "Amount", dataType: "currency", filterable: true },
  STAGE_NAME: { label: "Stage", dataType: "picklist", filterable: true },
  CLOSE_DATE: { label: "Close Date", dataType: "date", filterable: true },
} }] } };

const fakeSf = createServer(async (req, res) => {
  const url = new URL(req.url, SF);
  let body = "";
  for await (const chunk of req) body += chunk;
  const json = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(data === undefined ? "" : JSON.stringify(data)); };
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, [{ errorCode: "INVALID_SESSION_ID" }]);
  const p = url.pathname, m = req.method;
  if (m !== "GET") seen.writes.push({ method: m, path: p + url.search, body: body ? JSON.parse(body) : undefined });

  if (p === "/services/oauth2/userinfo") return json(200, { user_id: "005FAKEUSER00001AAA", organization_id: "00DFAKEORG000001AAA", name: "Tess", urls: { rest: `${SF}/services/data/v{version}/` } });
  if (p === "/services/data") return json(200, [{ version: "62.0" }]);
  if (p === `${V}/query`) {
    const q = url.searchParams.get("q");
    seen.queries.push(q);
    try { const records = queryResult(q); return json(200, { totalSize: records.length, done: true, records }); }
    catch (e) { return json(e.status, e.body); }
  }
  if (p === `${V}/sobjects/Account/describe`) return json(200, accountDescribe);
  if (p === `${V}/sobjects/Account` && m === "POST") {
    const b = JSON.parse(body);
    if (b.Name === "Dup Co") return json(400, [{ errorCode: "DUPLICATES_DETECTED", message: "You're creating a duplicate record.", fields: [] }]);
    return json(201, { id: "001NEWACCOUNT01AAA", success: true, errors: [] });
  }
  if (p.startsWith(`${V}/sobjects/Account/`) && m === "PATCH") return json(204);
  if (p === `${V}/analytics/reportTypes`) return json(200, [{ label: "Opportunities", reportTypes: [{ label: "Opportunities", type: "Opportunity", isHidden: false }, { label: "Hidden one", type: "Hidden", isHidden: true }] }]);
  if (p === `${V}/analytics/reportTypes/Opportunity`) return json(200, reportType);
  if (p === `${V}/analytics/reports/00OFAKEREPORT01AAA/describe`) return json(200, { reportMetadata: { name: "Pipeline", reportType: { type: "Opportunity" } } });
  if (p === `${V}/analytics/reports/00OFAKEREPORT01AAA` && m === "GET") return json(200, report);
  if (p === `${V}/analytics/reports` && m === "POST") return json(200, { reportMetadata: { id: "00ONEWREPORT001AAA" } });
  if (p.startsWith(`${V}/analytics/reports/`) && m === "PATCH") return json(200, { reportMetadata: { id: "00ONEWREPORT001AAA" } });
  json(404, [{ errorCode: "NOT_FOUND", message: `no fake for ${m} ${p}` }]);
}).listen(SF_PORT);

const server = spawn(process.execPath, [new URL("../dist/index.js", import.meta.url).pathname], {
  env: { PATH: process.env.PATH, SF_TRANSPORT: "http", PORT: String(MCP_PORT), SF_PUBLIC_URL: MCP, SF_LOGIN_URL: SF, SF_API_VERSION: "v62.0", SF_CASE_EXTRA_FIELDS: "Product__c,Version__c" },
  stdio: ["ignore", "ignore", "pipe"],
});
await new Promise((resolve) => server.stderr.on("data", (d) => { if (String(d).includes("listening")) resolve(); }));
const client = new Client({ name: "http-tools-test", version: "1" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${MCP}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));

const call = (name, args = {}) => client.callTool({ name, arguments: args });
const out = (r) => JSON.parse(r.content[0].text);
let passed = 0;
const check = async (label, fn) => { await fn(); passed++; console.log(`  ✓ ${label}`); };
const lastWrite = () => seen.writes.at(-1);

try {
  await check("search_cases builds the right SOQL (suffix match, open only, extra fields)", async () => {
    out(await call("search_cases", { caseNumber: "1024", keyword: "token" }));
    const q = seen.queries.at(-1);
    assert.match(q, /CaseNumber LIKE '%1024'/);
    assert.match(q, /Subject LIKE '%token%'/);
    assert.match(q, /IsClosed = false/);
    assert.match(q, /Product__c, Version__c/);
  });
  await check("get_case: truncates long text; a failing section becomes 'unavailable' (rest still returned)", async () => {
    const c = out(await call("get_case", { caseIdOrNumber: "00001024" }));
    assert.match(c.Description, /truncated, 5000 characters/);
    assert.equal(c.comments[0].CommentBody, "first comment");
    assert.match(c.emails[0].TextBody, /truncated, 3000 characters/);
    assert.match(c.history.unavailable, /INVALID_TYPE/);
    assert.equal(c.url, `${SF}/lightning/r/Case/500FAKECASE0001AAA/view`);
  });
  await check("run_report: factMap → labelled groups, totals and rows", async () => {
    const r = out(await call("run_report", { reportId: "00OFAKEREPORT01AAA" }));
    assert.deepEqual(r.columns, ["Opportunity Name", "Amount"]);
    assert.deepEqual(r.groups.map((g) => g.group), ["Prospecting", "Negotiation", "Total"]);
    assert.deepEqual(r.groups[0].totals, { "Sum of Amount": "USD 100", "Record Count": "1" });
    assert.deepEqual(r.groups[1].rows, [{ "Opportunity Name": "Deal B", Amount: "USD 200" }]);
    assert.equal(r.groups[2].totals["Sum of Amount"], "USD 300");
  });
  await check("list_report_types hides hidden types; describe_report_type lists columns", async () => {
    assert.deepEqual(out(await call("list_report_types")).map((t) => t.type), ["Opportunity"]);
    const d = out(await call("describe_report_type", { reportType: "Opportunity", search: "stage" }));
    assert.deepEqual(d.categories[0].columns.map((c) => c.name), ["STAGE_NAME"]);
  });

  await check("create_report (new): preview validates columns; confirm POSTs metadata to the private folder", async () => {
    const args = { name: "Q4 pipeline", reportType: "Opportunity", columns: ["OPPORTUNITY_NAME", "AMOUNT"], groupBy: ["STAGE_NAME"], dateFilter: { column: "CLOSE_DATE", duration: "THIS_FISCAL_QUARTER" } };
    const writesBefore = seen.writes.length;
    const p = out(await call("create_report", args));
    assert.equal(seen.writes.length, writesBefore, "preview must not write");
    const r = out(await call("create_report", { ...args, confirmToken: p.confirmToken }));
    assert.equal(r.id, "00ONEWREPORT001AAA");
    const md = lastWrite().body.reportMetadata;
    assert.equal(md.folderId, "005FAKEUSER00001AAA");
    assert.equal(md.reportFormat, "SUMMARY");
    assert.deepEqual(md.reportType, { type: "Opportunity" });
    assert.deepEqual(md.groupingsDown, [{ name: "STAGE_NAME", sortOrder: "Asc", dateGranularity: "None" }]);
    assert.deepEqual(md.standardDateFilter, { column: "CLOSE_DATE", durationValue: "THIS_FISCAL_QUARTER", startDate: null, endDate: null });
  });
  await check("create_report (new): unknown column blocks", async () => {
    const p = out(await call("create_report", { name: "Bad", reportType: "Opportunity", columns: ["NOT_A_COLUMN"] }));
    assert.equal(p.status, "blocked");
    assert.match(p.blockers[0], /NOT_A_COLUMN/);
  });
  await check("create_report (copy): POST ?cloneId, then PATCH only the changes", async () => {
    const args = { name: "My pipeline copy", cloneFromReportId: "00OFAKEREPORT01AAA", filters: [{ column: "STAGE_NAME", operator: "equals", value: "Negotiation" }] };
    const p = out(await call("create_report", args));
    assert.equal(p.details.copyOf, "Pipeline");
    assert.ok(p.warnings.some((w) => w.includes("replace")));
    out(await call("create_report", { ...args, confirmToken: p.confirmToken }));
    const [clone, patch] = seen.writes.slice(-2);
    assert.equal(clone.path, `${V}/analytics/reports?cloneId=00OFAKEREPORT01AAA`);
    assert.deepEqual(clone.body, { reportMetadata: { name: "My pipeline copy", folderId: "005FAKEUSER00001AAA" } });
    assert.equal(patch.method, "PATCH");
    assert.deepEqual(patch.body, { reportMetadata: { reportFilters: args.filters } });
  });

  await check("create_account: preview flags duplicates + picklist; required OwnerId is not demanded (defaulted)", async () => {
    const p = out(await call("create_account", { fields: { name: "Contoso", industry: "Agriculture" } }));
    assert.match(p.status, /^preview/);
    assert.ok(p.warnings.some((w) => w.includes("Possible duplicate") && w.includes("Contoso Bank")));
    assert.ok(p.warnings.some((w) => w.includes("not one of the active values")));
  });
  await check("create_account: confirm POSTs canonical field names", async () => {
    const args = { fields: { name: "Fabrikam Labs", industry: "Banking" } };
    const p = out(await call("create_account", args));
    const r = out(await call("create_account", { ...args, confirmToken: p.confirmToken }));
    assert.equal(r.id, "001NEWACCOUNT01AAA");
    assert.deepEqual(lastWrite(), { method: "POST", path: `${V}/sobjects/Account`, body: { Name: "Fabrikam Labs", Industry: "Banking" } });
  });
  await check("create_account: Salesforce duplicate rule error is passed back readably", async () => {
    const args = { fields: { Name: "Dup Co" } };
    const p = out(await call("create_account", args));
    const r = await call("create_account", { ...args, confirmToken: p.confirmToken });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /DUPLICATES_DETECTED: You're creating a duplicate record\./);
  });
  await check("create_account: read-only field blocks", async () => {
    const p = out(await call("create_account", { fields: { Name: "X", CreatedDate: "2020-01-01" } }));
    assert.equal(p.status, "blocked");
  });
  await check("update_account: preview shows current → new; confirm PATCHes only those fields", async () => {
    const args = { accountId: "001FAKEACCOUNT1AAA", fields: { Industry: "Banking" } };
    const p = out(await call("update_account", args));
    assert.deepEqual(p.details.changes, [{ field: "Industry (Industry)", from: "Retail", to: "Banking" }]);
    out(await call("update_account", { ...args, confirmToken: p.confirmToken }));
    assert.deepEqual(lastWrite(), { method: "PATCH", path: `${V}/sobjects/Account/001FAKEACCOUNT1AAA`, body: { Industry: "Banking" } });
  });
} finally {
  await client.close();
  server.kill();
  fakeSf.close();
}
console.log(`\n${passed} real-backend tool checks passed.`);
