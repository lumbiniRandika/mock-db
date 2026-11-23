// Sample-data backend (SF_MOCK=1). Lets you try the server in Claude without a Salesforce org.
// All companies, people, and numbers are fictional.

import type { ActivityFilter, CrmBackend, OpportunityFilter, Row } from "./backend.js";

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
};
