// Sample-data backend (SF_MOCK=1). Lets you try the server in Claude without a Salesforce org.
// All companies, people, and numbers are fictional.

import type {
  ActivityFilter, CaseFilter, CrmBackend, FieldValues, OpportunityFilter, ReportSpec, Row, WritePlan,
} from "./backend.js";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const ME = { Id: "005000000000001AAA", Name: "Sam Seller" };

const accounts = [
  { Id: "001000000000001AAA", Name: "Northwind Traders", Type: "Customer", Industry: "Retail", AnnualRevenue: 480_000_000, NumberOfEmployees: 5200, Website: "northwind.example.com", BillingCity: "Seattle", BillingCountry: "United States", Owner: { Name: ME.Name }, Description: "Long-time API Manager customer; evaluating Identity Server for CIAM.", LastActivityDate: day(-3) },
  { Id: "001000000000002AAA", Name: "Contoso Bank", Type: "Prospect", Industry: "Banking", AnnualRevenue: 2_100_000_000, NumberOfEmployees: 18000, Website: "contoso.example.com", BillingCity: "London", BillingCountry: "United Kingdom", Owner: { Name: ME.Name }, Description: "Open banking modernisation; shortlisted us with two competitors.", LastActivityDate: day(-1) },
  { Id: "001000000000003AAA", Name: "Fabrikam Health", Type: "Customer", Industry: "Healthcare", AnnualRevenue: 950_000_000, NumberOfEmployees: 7400, Website: "fabrikam.example.com", BillingCity: "Singapore", BillingCountry: "Singapore", Owner: { Name: "Alex Account" }, Description: "Integration platform customer; renewal due this quarter.", LastActivityDate: day(-12) },
];

const opportunities = [
  { Id: "006000000000001AAA", AccountId: "001000000000001AAA", Name: "Northwind - CIAM Expansion", Type: "Expansion", LeadSource: "Existing Customer", StageName: "Proposal/Price Quote", Amount: 240_000, CloseDate: day(21), Probability: 60, ForecastCategoryName: "Best Case", NextStep: "Security review with CISO", IsClosed: false, IsWon: false, OwnerId: ME.Id, Description: "Add Identity Server for 4M customer identities." },
  { Id: "006000000000002AAA", AccountId: "001000000000002AAA", Name: "Contoso - Open Banking Platform", Type: "New Business", LeadSource: "Partner", StageName: "Negotiation/Review", Amount: 1_150_000, CloseDate: day(9), Probability: 75, ForecastCategoryName: "Commit", NextStep: "Legal redlines on MSA", IsClosed: false, IsWon: false, OwnerId: ME.Id, Description: "API Manager + Identity Server for PSD2/open banking APIs." },
  { Id: "006000000000003AAA", AccountId: "001000000000002AAA", Name: "Contoso - Developer Portal Pilot", Type: "New Business", LeadSource: "Web", StageName: "Closed Won", Amount: 60_000, CloseDate: day(-40), Probability: 100, ForecastCategoryName: "Closed", NextStep: "", IsClosed: true, IsWon: true, OwnerId: ME.Id, Description: "Paid pilot." },
  { Id: "006000000000004AAA", AccountId: "001000000000003AAA", Name: "Fabrikam - Renewal FY27", Type: "Renewal", LeadSource: "Existing Customer", StageName: "Qualification", Amount: 320_000, CloseDate: day(45), Probability: 20, ForecastCategoryName: "Pipeline", NextStep: "Confirm budget owner", IsClosed: false, IsWon: false, OwnerId: "005000000000002AAA", Description: "Annual subscription renewal." },
];

const contacts = [
  { Id: "003000000000001AAA", AccountId: "001000000000001AAA", Name: "Priya Patel", Title: "CISO", Email: "priya.patel@northwind.example.com", Phone: "+1 555 0100" },
  { Id: "003000000000002AAA", AccountId: "001000000000001AAA", Name: "Tom Becker", Title: "Head of Digital", Email: "tom.becker@northwind.example.com", Phone: "+1 555 0101" },
  { Id: "003000000000003AAA", AccountId: "001000000000002AAA", Name: "Grace Okafor", Title: "CTO", Email: "grace.okafor@contoso.example.com", Phone: "+44 20 5550 0102" },
  { Id: "003000000000004AAA", AccountId: "001000000000002AAA", Name: "Lukas Meyer", Title: "Procurement Lead", Email: "lukas.meyer@contoso.example.com", Phone: "+44 20 5550 0103" },
  { Id: "003000000000005AAA", AccountId: "001000000000003AAA", Name: "Mei Lin", Title: "Integration Architect", Email: "mei.lin@fabrikam.example.com", Phone: "+65 5550 0104" },
];

const tasks = [
  { Id: "00T000000000001AAA", AccountId: "001000000000002AAA", WhatId: "006000000000002AAA", Subject: "Send updated pricing to procurement", Status: "Not Started", Priority: "High", ActivityDate: day(2), Who: { Name: "Lukas Meyer" }, OwnerId: ME.Id },
  { Id: "00T000000000002AAA", AccountId: "001000000000001AAA", WhatId: "006000000000001AAA", Subject: "Call: security questionnaire walkthrough", Status: "Completed", Priority: "Normal", ActivityDate: day(-3), Who: { Name: "Priya Patel" }, OwnerId: ME.Id, Description: "CISO concerned about data residency; follow up with EU deployment option." },
];

const events = [
  { Id: "00U000000000001AAA", AccountId: "001000000000002AAA", WhatId: "006000000000002AAA", Subject: "Contoso - MSA negotiation", StartDateTime: `${day(4)}T14:00:00Z`, EndDateTime: `${day(4)}T15:00:00Z`, Location: "Teams", Who: { Name: "Grace Okafor" }, OwnerId: ME.Id },
  { Id: "00U000000000002AAA", AccountId: "001000000000001AAA", WhatId: "006000000000001AAA", Subject: "Northwind - CISO security review", StartDateTime: `${day(7)}T10:00:00Z`, EndDateTime: `${day(7)}T11:30:00Z`, Location: "Seattle office", Who: { Name: "Priya Patel" }, OwnerId: ME.Id },
];


// ---------- Cases ----------
const cases = [
  { Id: "500000000000001AAA", CaseNumber: "00001024", AccountId: "001000000000002AAA", Subject: "Token endpoint latency spikes during peak hours", Status: "Working", Priority: "High", Type: "Problem", Origin: "Web", IsEscalated: true, IsClosed: false, Reason: "Performance", Description: "Customer reports p95 latency above 2s on the token endpoint between 09:00 and 11:00 UTC after scaling to 3 nodes. Load balancer health checks are green.", CreatedDate: `${day(-6)}T08:15:00Z`, ClosedDate: null, Contact: { Name: "Grace Okafor", Title: "CTO" }, Owner: { Name: "Alex Account" } },
  { Id: "500000000000002AAA", CaseNumber: "00001031", AccountId: "001000000000001AAA", Subject: "Need guidance on CIAM data residency for EU users", Status: "New", Priority: "Medium", Type: "Question", Origin: "Email", IsEscalated: false, IsClosed: false, Reason: "Configuration", Description: "Customer wants to keep EU customer identities in an EU region while sharing the same login experience.", CreatedDate: `${day(-2)}T13:40:00Z`, ClosedDate: null, Contact: { Name: "Priya Patel", Title: "CISO" }, Owner: { Name: "Sam Seller" } },
  { Id: "500000000000003AAA", CaseNumber: "00000987", AccountId: "001000000000003AAA", Subject: "Upgrade path from 4.2 to 4.5", Status: "Closed", Priority: "Low", Type: "Question", Origin: "Web", IsEscalated: false, IsClosed: true, Reason: "Upgrade", Description: "Asked for the supported upgrade path and downtime estimate.", CreatedDate: `${day(-40)}T09:00:00Z`, ClosedDate: `${day(-30)}T17:00:00Z`, Contact: { Name: "Mei Lin", Title: "Integration Architect" }, Owner: { Name: "Alex Account" } },
];
const caseComments: Record<string, Row[]> = {
  "500000000000001AAA": [
    { CommentBody: "Requested thread dumps and access logs from the peak window.", IsPublished: true, CreatedBy: { Name: "Support Engineer" }, CreatedDate: `${day(-5)}T10:00:00Z` },
    { CommentBody: "Thread dumps show connection pool waits on the user store; suggested raising the pool size.", IsPublished: false, CreatedBy: { Name: "Support Engineer" }, CreatedDate: `${day(-3)}T15:20:00Z` },
  ],
};

// ---------- Reports ----------
const reportTypes = [
  { category: "Opportunities", type: "Opportunity", label: "Opportunities", columns: { OPPORTUNITY_NAME: "Opportunity Name", ACCOUNT_NAME: "Account Name", STAGE_NAME: "Stage", AMOUNT: "Amount", CLOSE_DATE: "Close Date", FULL_NAME: "Opportunity Owner" } },
  { category: "Customer Support Reports", type: "CaseList", label: "Cases", columns: { CASE_NUMBER: "Case Number", SUBJECT: "Subject", STATUS: "Status", PRIORITY: "Priority", ACCOUNT_NAME: "Account Name", CREATED_DATE: "Date/Time Opened" } },
];
const reports: Row[] = [
  { Id: "00O000000000001AAA", Name: "Open Pipeline by Stage", DeveloperName: "Open_Pipeline_by_Stage", FolderName: "Sales Reports", Format: "Summary", reportType: "Opportunity", LastModifiedDate: `${day(-10)}T09:00:00Z` },
  { Id: "00O000000000002AAA", Name: "Escalated Cases This Month", DeveloperName: "Escalated_Cases_This_Month", FolderName: "Support Reports", Format: "Tabular", reportType: "CaseList", LastModifiedDate: `${day(-4)}T09:00:00Z` },
];
let nextId = 100;
const fakeId = (prefix: string) => `${prefix}000000000${String(nextId++).padStart(3, "0")}AAA`;
const mockUrl = (object: string, id: string) => `https://mock.example.com/lightning/r/${object}/${id}/view`;

const ACCOUNT_FIELDS: Record<string, { label: string; required?: boolean; readOnly?: boolean; picklist?: string[] }> = {
  Name: { label: "Account Name", required: true },
  Type: { label: "Account Type", picklist: ["Prospect", "Customer", "Partner"] },
  Industry: { label: "Industry", picklist: ["Banking", "Healthcare", "Retail", "Technology"] },
  Website: { label: "Website" },
  BillingCity: { label: "Billing City" },
  BillingCountry: { label: "Billing Country" },
  Description: { label: "Account Description" },
  CreatedDate: { label: "Created Date", readOnly: true },
};

function mockCheck(fields: FieldValues, mode: "create" | "update") {
  const normalized: FieldValues = {};
  const blockers: string[] = [];
  const warnings: string[] = [];
  const shown: Row = {};
  for (const [raw, value] of Object.entries(fields)) {
    const name = Object.keys(ACCOUNT_FIELDS).find((k) => k.toLowerCase() === raw.toLowerCase());
    if (!name) { blockers.push(`Unknown field "${raw}" (use describe_object to see valid field names).`); continue; }
    const f = ACCOUNT_FIELDS[name];
    if (f.readOnly) { blockers.push(`You can't ${mode === "create" ? "set" : "change"} "${f.label}" (${name}) — it is read-only or not permitted for your user.`); continue; }
    if (f.picklist && typeof value === "string" && !f.picklist.includes(value)) warnings.push(`"${value}" is not one of the active values for ${f.label}: ${f.picklist.join(", ")}`);
    normalized[name] = value;
    shown[`${f.label} (${name})`] = value;
  }
  if (mode === "create") {
    for (const [name, f] of Object.entries(ACCOUNT_FIELDS)) if (f.required && !(name in normalized)) blockers.push(`Required field missing: ${f.label} (${name}).`);
  }
  return { normalized, blockers, warnings, shown };
}

const accountName = (id: string) => accounts.find((a) => a.Id === id)?.Name;
const withAccount = (o: (typeof opportunities)[number]) => ({ ...o, Account: { Id: o.AccountId, Name: accountName(o.AccountId) } });
const within = (date: string, days: number) => Math.abs(Date.parse(date) - Date.now()) <= days * 86_400_000;
const has = (value: string | undefined, term: string) => (value ?? "").toLowerCase().includes(term.toLowerCase());

export const mockBackend: CrmBackend = {
  mode: "mock",

  async whoami() {
    return { userId: ME.Id, name: ME.Name, username: "sam.seller@example.com", email: "sam.seller@example.com", note: "MOCK MODE — sample data, not a real Salesforce org" };
  },

  async searchAccounts(name) {
    return accounts.filter((a) => has(a.Name, name)).map(({ Description, AnnualRevenue, NumberOfEmployees, Website, BillingCity, ...rest }) => rest);
  },

  async getAccount(accountId) {
    const account = accounts.find((a) => a.Id === accountId);
    if (!account) throw new Error(`No Account found with Id ${accountId}.`);
    return {
      ...account,
      opportunities: opportunities.filter((o) => o.AccountId === accountId).map(withAccount),
      contacts: contacts.filter((c) => c.AccountId === accountId),
    };
  },

  async listMyOpportunities({ stage, closingBefore, includeClosed }: OpportunityFilter) {
    return opportunities
      .filter((o) => o.OwnerId === ME.Id)
      .filter((o) => includeClosed || !o.IsClosed)
      .filter((o) => !stage || o.StageName === stage)
      .filter((o) => !closingBefore || o.CloseDate <= closingBefore)
      .sort((a, b) => a.CloseDate.localeCompare(b.CloseDate))
      .map(withAccount);
  },

  async getOpportunity(opportunityId) {
    const opp = opportunities.find((o) => o.Id === opportunityId);
    if (!opp) throw new Error(`No Opportunity found with Id ${opportunityId}.`);
    return {
      ...withAccount(opp),
      contactRoles: contacts.filter((c) => c.AccountId === opp.AccountId).map((c, i) => ({ Contact: { Name: c.Name, Title: c.Title, Email: c.Email }, Role: i === 0 ? "Decision Maker" : "Influencer", IsPrimary: i === 0 })),
      lineItems: [{ Product2: { Name: "Subscription - Enterprise" }, Quantity: 1, UnitPrice: opp.Amount, TotalPrice: opp.Amount }],
      stageHistory: [
        { StageName: opp.StageName, Amount: opp.Amount, CloseDate: opp.CloseDate, CreatedDate: day(-5) },
        { StageName: "Qualification", Amount: Math.round(opp.Amount * 0.8), CloseDate: opp.CloseDate, CreatedDate: day(-60) },
      ],
    };
  },

  async searchContacts(term) {
    return contacts.filter((c) => has(c.Name, term) || has(c.Email, term)).map((c) => ({ ...c, Account: { Id: c.AccountId, Name: accountName(c.AccountId) } }));
  },

  async listActivities({ accountId, opportunityId, days }: ActivityFilter) {
    const match = (a: { AccountId: string; WhatId: string; OwnerId: string }) =>
      opportunityId ? a.WhatId === opportunityId : accountId ? a.AccountId === accountId : a.OwnerId === ME.Id;
    return {
      tasks: tasks.filter((t) => match(t) && within(t.ActivityDate, days)),
      events: events.filter((e) => match(e) && within(e.StartDateTime, days)),
    };
  },

  async describeObject(objectName) {
    const samples: Record<string, Row> = { Account: accounts[0], Opportunity: opportunities[0], Contact: contacts[0], Task: tasks[0], Event: events[0] };
    const sample = samples[objectName];
    if (!sample) throw new Error(`Mock mode only describes: ${Object.keys(samples).join(", ")}.`);
    return { name: objectName, fields: Object.keys(sample).map((name) => ({ name, type: typeof sample[name] })) };
  },

  async runSoql() {
    throw new Error("run_soql is not available in mock mode. Use the specific tools, or connect a real org (unset SF_MOCK).");
  },
  // ---------- Cases ----------

  async searchCases({ accountId, caseNumber, keyword, status = "open" }: CaseFilter) {
    return cases
      .filter((c) => !accountId || c.AccountId === accountId)
      .filter((c) => !caseNumber || c.CaseNumber.endsWith(caseNumber))
      .filter((c) => !keyword || has(c.Subject, keyword))
      .filter((c) => status === "all" || (status === "open" ? !c.IsClosed : c.IsClosed))
      .map(({ Description, Reason, ...c }) => ({ ...c, Account: { Name: accountName(c.AccountId) } }));
  },

  async getCase(idOrNumber) {
    const c = cases.find((x) => x.Id === idOrNumber || x.CaseNumber === idOrNumber || x.CaseNumber.endsWith(idOrNumber));
    if (!c) throw new Error(`No case found for "${idOrNumber}".`);
    return {
      ...c,
      Account: { Name: accountName(c.AccountId) },
      url: mockUrl("Case", c.Id),
      comments: caseComments[c.Id] ?? [],
      emails: [],
      history: [{ Field: "Status", OldValue: "New", NewValue: c.Status, CreatedBy: { Name: c.Owner.Name }, CreatedDate: c.CreatedDate }],
      feed: [],
    };
  },

  // ---------- Reports ----------

  async listReports(term) {
    return reports.filter((r) => !term || has(String(r.Name), term)).map(({ reportType, ...r }) => ({ ...r, url: mockUrl("Report", String(r.Id)) }));
  },

  async runReport(reportId) {
    const r = reports.find((x) => x.Id === reportId);
    if (!r) throw new Error(`No report found with Id ${reportId}.`);
    if (r.reportType === "CaseList") {
      const rows = cases.filter((c) => c.IsEscalated).map((c) => ({ "Case Number": c.CaseNumber, Subject: c.Subject, Status: c.Status, Priority: c.Priority, "Account Name": accountName(c.AccountId) }));
      return { reportId, name: r.Name, format: "TABULAR", columns: Object.keys(rows[0] ?? {}), groups: [{ group: "Total", totals: { "Record Count": String(rows.length) }, rows }], truncated: false, url: mockUrl("Report", reportId) };
    }
    const open = opportunities.filter((o) => !o.IsClosed);
    const stages = [...new Set(open.map((o) => o.StageName))];
    const money = (n: number) => `USD ${n.toLocaleString("en-US")}`;
    return {
      reportId, name: r.Name, format: "SUMMARY", columns: ["Opportunity Name", "Account Name", "Amount", "Close Date"],
      groups: [
        ...stages.map((st) => {
          const os = open.filter((o) => o.StageName === st);
          return { group: st, totals: { "Sum of Amount": money(os.reduce((a, o) => a + o.Amount, 0)), "Record Count": String(os.length) }, rows: os.map((o) => ({ "Opportunity Name": o.Name, "Account Name": accountName(o.AccountId), Amount: money(o.Amount), "Close Date": o.CloseDate })) };
        }),
        { group: "Total", totals: { "Sum of Amount": money(open.reduce((a, o) => a + o.Amount, 0)), "Record Count": String(open.length) } },
      ],
      truncated: false,
      url: mockUrl("Report", reportId),
    };
  },

  async listReportTypes(term) {
    return reportTypes
      .filter((t) => !term || [t.category, t.type, t.label].some((v) => has(v, term)))
      .map(({ columns, ...t }) => t);
  },

  async describeReportType(reportType, search) {
    const t = reportTypes.find((x) => x.type === reportType);
    if (!t) throw new Error(`Unknown report type ${reportType} (use list_report_types).`);
    const columns = Object.entries(t.columns)
      .map(([name, label]) => ({ name, label, dataType: name.includes("DATE") ? "date" : name === "AMOUNT" ? "currency" : "string", filterable: true }))
      .filter((c) => !search || has(c.name, search) || has(c.label, search));
    return { reportType, label: t.label, columnCount: columns.length, categories: [{ category: t.label, columns }] };
  },

  async planCreateReport(spec: ReportSpec): Promise<WritePlan> {
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (spec.name.length > 40) blockers.push("Report names can be at most 40 characters.");
    if ((spec.groupBy?.length ?? 0) > 3) blockers.push("Group by at most 3 columns.");
    const src = spec.cloneFromReportId ? reports.find((r) => r.Id === spec.cloneFromReportId) : undefined;
    if (spec.cloneFromReportId && !src) blockers.push(`No report found with Id ${spec.cloneFromReportId}.`);
    const type = src ? String(src.reportType) : spec.reportType;
    if (!spec.cloneFromReportId && !spec.reportType) blockers.push("Give either cloneFromReportId (copy an existing report) or reportType (start from scratch).");
    if (!spec.cloneFromReportId && !spec.columns?.length) blockers.push("A new report needs at least one column.");
    const known = reportTypes.find((t) => t.type === type)?.columns ?? {};
    const referenced = [...(spec.columns ?? []), ...(spec.groupBy ?? []), ...(spec.filters ?? []).map((f) => f.column), ...(spec.dateFilter ? [spec.dateFilter.column] : [])];
    const unknown = [...new Set(referenced)].filter((c) => !(c in known));
    if (type && unknown.length) blockers.push(`Unknown column(s) for report type ${type}: ${unknown.join(", ")}. Use describe_report_type to find the right API names.`);
    if (spec.cloneFromReportId && spec.filters) warnings.push("The given filters replace the copied report's filters.");
    return {
      summary: `Create Salesforce report "${spec.name}"${src ? ` as a copy of "${src.Name}"` : type ? ` from report type ${type}` : ""} in ${spec.folderId ? `folder ${spec.folderId}` : "your private reports folder"}`,
      details: { name: spec.name, copyOf: src?.Name, reportType: type, columns: spec.columns, groupBy: spec.groupBy, filters: spec.filters, dateFilter: spec.dateFilter, folder: spec.folderId ?? "your private reports" },
      blockers,
      warnings,
    };
  },

  async createReport(spec) {
    const src = spec.cloneFromReportId ? reports.find((r) => r.Id === spec.cloneFromReportId) : undefined;
    const id = fakeId("00O");
    reports.push({ Id: id, Name: spec.name, DeveloperName: spec.name.replace(/\W+/g, "_"), FolderName: "Private Reports", Format: spec.groupBy?.length ? "Summary" : "Tabular", reportType: src?.reportType ?? spec.reportType, LastModifiedDate: new Date().toISOString() });
    return { created: true, id, name: spec.name, url: mockUrl("Report", id) };
  },

  // ---------- Accounts (write) ----------

  async planCreateAccount(fields) {
    const { normalized, blockers, warnings, shown } = mockCheck(fields, "create");
    const name = typeof normalized.Name === "string" ? normalized.Name : undefined;
    if (name) for (const a of accounts.filter((x) => has(x.Name, name))) warnings.push(`Possible duplicate: "${a.Name}" (${a.Id}, owner ${a.Owner.Name}).`);
    warnings.push("Salesforce's own validation and duplicate rules also run when the account is saved.");
    return { summary: `Create Salesforce account "${name ?? "(no name)"}"`, details: shown, blockers, warnings };
  },

  async createAccount(fields) {
    const { normalized, blockers } = mockCheck(fields, "create");
    if (blockers.length) throw new Error(blockers.join(" "));
    const id = fakeId("001");
    (accounts as unknown as Row[]).push({ Id: id, Owner: { Name: ME.Name }, LastActivityDate: null, ...normalized });
    return { created: true, id, url: mockUrl("Account", id) };
  },

  async planUpdateAccount(accountId, fields) {
    const { normalized, blockers, warnings } = mockCheck(fields, "update");
    const current = (accounts as unknown as Row[]).find((a) => a.Id === accountId);
    if (!current) blockers.push(`No Account found with Id ${accountId}.`);
    const changes = Object.entries(normalized).map(([n, to]) => ({ field: `${ACCOUNT_FIELDS[n].label} (${n})`, from: current?.[n] ?? null, to }));
    if (!changes.length && !blockers.length) blockers.push("No fields to update.");
    return { summary: `Update Salesforce account "${current?.Name ?? accountId}"`, details: { accountId, changes }, blockers, warnings };
  },

  async updateAccount(accountId, fields) {
    const { normalized, blockers } = mockCheck(fields, "update");
    if (blockers.length) throw new Error(blockers.join(" "));
    const current = (accounts as unknown as Row[]).find((a) => a.Id === accountId);
    if (!current) throw new Error(`No Account found with Id ${accountId}.`);
    Object.assign(current, normalized);
    return { updated: true, id: accountId, url: mockUrl("Account", accountId) };
  },
};
