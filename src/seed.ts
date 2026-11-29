// Seed a TEST Salesforce org with fictional sample data for trying the connector, or remove it.
//
//   npm run seed            create the sample data (refuses production orgs)
//   npm run seed:cleanup    delete everything this script created
//   npm run seed -- --dry-run   show what would be created, without signing in
//
// Signs in with the same local browser login as the stdio server (SF_LOGIN_URL + SF_CLIENT_ID, callback
// http://localhost:8787/callback). Every created Account has a website under mcp-mock.example.com (and a [MCP MOCK] note in its
// Description), which is how cleanup finds them; deleting an Account also deletes its contacts, opportunities and activities.

import { getTokens, refreshTokens, type Tokens } from "./auth.js";

const MARK = "[MCP MOCK]";
/** Filterable tag: sample accounts use websites under this domain (Description is a long text field, which SOQL cannot filter on). */
const TAG_DOMAIN = "mcp-mock.example.com";
const args = new Set(process.argv.slice(2));
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const at = (offset: number, hour: number) => `${day(offset)}T${String(hour).padStart(2, "0")}:00:00Z`;
let ref = 0;
const rec = (type: string, fields: Record<string, unknown>) => ({ attributes: { type, referenceId: `${type}${++ref}` }, ...fields });
const children = (...records: unknown[]) => ({ records });

// ---------- The sample data (all fictional) ----------

function sampleAccounts() {
  return [
    rec("Account", {
      Name: "Northwind Traders", Industry: "Retail", Type: "Customer", Website: `northwind.${TAG_DOMAIN}`,
      BillingCity: "Seattle", BillingCountry: "United States", NumberOfEmployees: 5200, AnnualRevenue: 480000000,
      Description: `${MARK} Long-time API platform customer; evaluating CIAM for 4M customer identities.`,
      Contacts: children(
        rec("Contact", { FirstName: "Priya", LastName: "Patel", Title: "CISO", Email: "priya.patel@northwind.example.com" }),
        rec("Contact", { FirstName: "Tom", LastName: "Becker", Title: "Head of Digital", Email: "tom.becker@northwind.example.com" }),
      ),
      Opportunities: children(
        rec("Opportunity", {
          Name: "Northwind - CIAM Expansion", StageName: "Propose", Amount: 240000, CloseDate: day(21), Probability: 60,
          NextStep: "Security review with CISO", Description: "Add CIAM for 4M customer identities.",
          Tasks: children(
            rec("Task", { Subject: "Call: security questionnaire walkthrough", Status: "Completed", Priority: "Normal", ActivityDate: day(-3), Description: "CISO concerned about data residency; follow up with EU deployment option." }),
            rec("Task", { Subject: "Send updated proposal with EU hosting option", Status: "Not Started", Priority: "High", ActivityDate: day(2) }),
          ),
          Events: children(
            rec("Event", { Subject: "Northwind - CISO security review", StartDateTime: at(7, 10), EndDateTime: at(7, 11), Location: "Seattle office" }),
          ),
        }),
        rec("Opportunity", { Name: "Northwind - API Platform Renewal", StageName: "Closed Won", Amount: 180000, CloseDate: day(-60) }),
      ),
      Cases: children(
        rec("Case", {
          Subject: "Token endpoint latency spikes during peak hours", Status: "Escalated", Priority: "High", Origin: "Web", Type: "Problem", Reason: "New problem", IsEscalated: true,
          Description: "p95 latency above 2s on the token endpoint between 09:00 and 11:00 UTC after scaling to 3 nodes. Load balancer health checks are green.",
          CaseComments: children(
            rec("CaseComment", { CommentBody: "Requested thread dumps and access logs from the peak window.", IsPublished: true }),
            rec("CaseComment", { CommentBody: "Thread dumps show connection pool waits on the user store; suggested raising the pool size.", IsPublished: false }),
          ),
        }),
      ),
    }),
    rec("Account", {
      Name: "Contoso Bank", Industry: "Banking", Type: "Prospect", Website: `contoso.${TAG_DOMAIN}`,
      BillingCity: "London", BillingCountry: "United Kingdom", NumberOfEmployees: 18000, AnnualRevenue: 2100000000,
      Description: `${MARK} Open banking modernisation; shortlisted us with two competitors.`,
      Contacts: children(
        rec("Contact", { FirstName: "Grace", LastName: "Okafor", Title: "CTO", Email: "grace.okafor@contoso.example.com" }),
        rec("Contact", { FirstName: "Lukas", LastName: "Meyer", Title: "Procurement Lead", Email: "lukas.meyer@contoso.example.com" }),
      ),
      Opportunities: children(
        rec("Opportunity", {
          Name: "Contoso - Open Banking Platform", StageName: "Negotiate", Amount: 1150000, CloseDate: day(9), Probability: 75,
          NextStep: "Legal redlines on MSA", Description: "API management and identity for PSD2 / open banking APIs.",
          Tasks: children(rec("Task", { Subject: "Send updated pricing to procurement", Status: "Not Started", Priority: "High", ActivityDate: day(2) })),
          Events: children(rec("Event", { Subject: "Contoso - MSA negotiation", StartDateTime: at(4, 14), EndDateTime: at(4, 15), Location: "Teams" })),
        }),
        rec("Opportunity", { Name: "Contoso - Developer Portal Pilot", StageName: "Closed Won", Amount: 60000, CloseDate: day(-40) }),
      ),
      Cases: children(
        rec("Case", {
          Subject: "Need guidance on PSD2 consent flows", Status: "New", Priority: "Medium", Origin: "Email", Type: "Question", Reason: "Complex functionality",
          Description: "Customer asks how to model consent revocation and re-consent for account information APIs.",
        }),
      ),
    }),
    rec("Account", {
      Name: "Fabrikam Health", Industry: "Healthcare", Type: "Customer", Website: `fabrikam.${TAG_DOMAIN}`,
      BillingCity: "Singapore", BillingCountry: "Singapore", NumberOfEmployees: 7400, AnnualRevenue: 950000000,
      Description: `${MARK} Integration platform customer; renewal due this quarter.`,
      Contacts: children(rec("Contact", { FirstName: "Mei", LastName: "Lin", Title: "Integration Architect", Email: "mei.lin@fabrikam.example.com" })),
      Opportunities: children(
        rec("Opportunity", { Name: "Fabrikam - Renewal FY27", StageName: "Qualify", Amount: 320000, CloseDate: day(45), Probability: 20, NextStep: "Confirm budget owner" }),
      ),
      Cases: children(
        rec("Case", {
          Subject: "Message broker timeouts after upgrade", Status: "Working", Priority: "High", Origin: "Phone", Type: "Problem", Reason: "New problem", IsEscalated: true,
          Description: "Intermittent 30s timeouts on the message broker connection since the upgrade last week; affects claims processing.",
          CaseComments: children(rec("CaseComment", { CommentBody: "Customer shared logs; looking at connection keep-alive settings.", IsPublished: true })),
        }),
        rec("Case", {
          Subject: "Upgrade path from 4.2 to 4.5", Status: "Closed", Priority: "Low", Origin: "Web", Type: "Question", Reason: "Instructions not clear",
          Description: "Asked for the supported upgrade path and a downtime estimate.",
        }),
      ),
    }),
    rec("Account", {
      Name: "Adatum Logistics", Industry: "Technology", Type: "Prospect", Website: `adatum.${TAG_DOMAIN}`,
      BillingCity: "Rotterdam", BillingCountry: "Netherlands", NumberOfEmployees: 2300,
      Description: `${MARK} Inbound lead from the integration webinar; early discovery.`,
      Contacts: children(rec("Contact", { FirstName: "Diego", LastName: "Ramos", Title: "VP Engineering", Email: "diego.ramos@adatum.example.com" })),
      Opportunities: children(
        rec("Opportunity", { Name: "Adatum - Integration Platform POC", StageName: "Meet & Present", Amount: 90000, CloseDate: day(60), Probability: 10, NextStep: "Discovery call" }),
      ),
    }),
  ];
}

// Links created after the tree insert (reference names → created records).
const CONTACT_ROLES = [
  { opp: "Northwind - CIAM Expansion", contact: "Priya Patel", role: "Decision Maker", primary: true },
  { opp: "Northwind - CIAM Expansion", contact: "Tom Becker", role: "Influencer", primary: false },
  { opp: "Contoso - Open Banking Platform", contact: "Grace Okafor", role: "Economic Buyer", primary: true },
  { opp: "Contoso - Open Banking Platform", contact: "Lukas Meyer", role: "Evaluator", primary: false },
  { opp: "Fabrikam - Renewal FY27", contact: "Mei Lin", role: "Technical Buyer", primary: true },
];
const CASE_CONTACTS = [
  { subject: "Token endpoint latency spikes during peak hours", contact: "Priya Patel" },
  { subject: "Need guidance on PSD2 consent flows", contact: "Grace Okafor" },
  { subject: "Message broker timeouts after upgrade", contact: "Mei Lin" },
  { subject: "Upgrade path from 4.2 to 4.5", contact: "Mei Lin" },
];

// ---------- Salesforce REST helpers ----------

let tokens: Tokens;
let version = "v62.0";

async function api(method: string, path: string, body?: unknown): Promise<any> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`${tokens.instance_url}/services/data/${version}${path}`, {
      method,
      headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && attempt === 0) { tokens = await refreshTokens(); continue; }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  }
}
const query = async (soql: string) => (await api("GET", `/query?q=${encodeURIComponent(soql)}`)).records as any[];
const lit = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

async function deleteIds(ids: string[], label: string) {
  for (let i = 0; i < ids.length; i += 200) {
    const batch = ids.slice(i, i + 200);
    const results = (await api("DELETE", `/composite/sobjects?allOrNone=false&ids=${batch.join(",")}`)) as any[];
    const failed = results.filter((r) => !r.success);
    console.log(`  deleted ${batch.length - failed.length} ${label}${failed.length ? `, ${failed.length} failed: ${JSON.stringify(failed[0].errors)}` : ""}`);
  }
}

function count(records: any[]): Record<string, number> {
  const out: Record<string, number> = {};
  const walk = (r: any) => {
    out[r.attributes.type] = (out[r.attributes.type] ?? 0) + 1;
    for (const v of Object.values(r)) if (v && typeof v === "object" && Array.isArray((v as any).records)) (v as any).records.forEach(walk);
  };
  records.forEach(walk);
  return out;
}

// ---------- Main ----------

async function main() {
  const accounts = sampleAccounts();
  if (args.has("--dry-run")) {
    console.log("Would create:", count(accounts), `+ ${CONTACT_ROLES.length} OpportunityContactRole links + ${CASE_CONTACTS.length} case contacts`);
    return;
  }

  console.log("Signing in to Salesforce (a browser window may open)…");
  tokens = await getTokens();
  const versions = await (await fetch(`${tokens.instance_url}/services/data`, { headers: { Authorization: `Bearer ${tokens.access_token}` } })).json();
  if (Array.isArray(versions)) version = `v${versions.at(-1).version}`;

  const [org] = await query("SELECT Id, Name, IsSandbox, OrganizationType, TrialExpirationDate FROM Organization");
  const trial = org.TrialExpirationDate ? `, trial until ${String(org.TrialExpirationDate).slice(0, 10)}` : "";
  console.log(`Org: ${org.Name} (${org.OrganizationType}${org.IsSandbox ? ", sandbox" : ""}${trial}) at ${tokens.instance_url}`);
  // Test orgs: sandboxes, Developer Edition, and trial orgs (they have an expiry date).
  const isTestOrg = org.IsSandbox || org.OrganizationType === "Developer Edition" || Boolean(org.TrialExpirationDate);
  if (!isTestOrg && !args.has("--allow-production")) {
    throw new Error("This looks like a PRODUCTION org. Refusing to write sample data. (Override with --allow-production only if you are sure.)");
  }

  const existing = await query(`SELECT Id, Name FROM Account WHERE Website LIKE '%${TAG_DOMAIN}'`);

  if (args.has("--cleanup")) {
    if (!existing.length) { console.log("No sample data found — nothing to delete."); return; }
    const ids = existing.map((a) => a.Id);
    const cases = await query(`SELECT Id FROM Case WHERE AccountId IN (${ids.map(lit).join(",")})`);
    if (cases.length) await deleteIds(cases.map((c) => c.Id), "cases");
    await deleteIds(ids, "accounts (with their contacts, opportunities and activities)");
    return;
  }

  if (existing.length) {
    throw new Error(`Sample data already exists (${existing.map((a) => a.Name).join(", ")}). Run "npm run seed:cleanup" first to recreate it.`);
  }

  console.log("Creating:", count(accounts));
  // A tree insert allows at most 5 record types, so cases (+ comments) go in a second request.
  const casesByAccount = new Map<string, any[]>();
  for (const a of accounts as any[]) {
    if (a.Cases) casesByAccount.set(a.Name, a.Cases.records);
    delete a.Cases;
  }
  const tree = await api("POST", "/composite/tree/Account", { records: accounts });
  if (tree.hasErrors) throw new Error(`Account insert failed: ${JSON.stringify(tree.results.filter((r: any) => r.errors?.length))}`);
  console.log(`  created ${tree.results.length} accounts, contacts, opportunities, tasks and events`);

  const created = await query(`SELECT Id, Name FROM Account WHERE Website LIKE '%${TAG_DOMAIN}'`);
  const caseRecords = [...casesByAccount].flatMap(([name, cs]) =>
    cs.map((c) => ({ ...c, AccountId: created.find((a) => a.Name === name)?.Id })));
  const caseTree = await api("POST", "/composite/tree/Case", { records: caseRecords });
  if (caseTree.hasErrors) throw new Error(`Case insert failed: ${JSON.stringify(caseTree.results.filter((r: any) => r.errors?.length))}`);
  console.log(`  created ${caseTree.results.length} cases and case comments`);

  // Second pass: links the tree insert can't express (they cross sibling branches).
  const accIds = (await query(`SELECT Id FROM Account WHERE Website LIKE '%${TAG_DOMAIN}'`)).map((a) => lit(a.Id)).join(",");
  const opps = await query(`SELECT Id, Name FROM Opportunity WHERE AccountId IN (${accIds})`);
  const contacts = await query(`SELECT Id, Name FROM Contact WHERE AccountId IN (${accIds})`);
  const cases = await query(`SELECT Id, Subject FROM Case WHERE AccountId IN (${accIds})`);
  const idOf = (rows: any[], key: string, value: string) => rows.find((r) => r[key] === value)?.Id;

  const roles = CONTACT_ROLES.map((l) => ({
    attributes: { type: "OpportunityContactRole" },
    OpportunityId: idOf(opps, "Name", l.opp), ContactId: idOf(contacts, "Name", l.contact), Role: l.role, IsPrimary: l.primary,
  }));
  const roleRes = (await api("POST", "/composite/sobjects", { allOrNone: false, records: roles })) as any[];
  console.log(`  linked ${roleRes.filter((r) => r.success).length}/${roles.length} opportunity contact roles`);

  const caseUpdates = CASE_CONTACTS.map((l) => ({ attributes: { type: "Case" }, id: idOf(cases, "Subject", l.subject), ContactId: idOf(contacts, "Name", l.contact) }));
  const caseRes = (await api("PATCH", "/composite/sobjects", { allOrNone: false, records: caseUpdates })) as any[];
  console.log(`  set the contact on ${caseRes.filter((r) => r.success).length}/${caseUpdates.length} cases`);

  console.log("\nDone. Try in Claude: \"Give me a brief on Contoso Bank\", \"Show the context of the Northwind latency ticket\", \"What deals do I have closing this month?\"");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(`\nSeed failed: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
