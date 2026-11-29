// Real backend: Salesforce REST API (/services/data/vXX.X) as the signed-in user.
// Sharing rules and field-level security are enforced by Salesforce.

import { getTokens, refreshTokens } from "./auth.js";
import { config, log } from "./config.js";
import type {
  ActivityFilter, CaseFilter, CrmBackend, FieldValues, OpportunityFilter, ReportSpec, Row, WritePlan,
} from "./backend.js";
import { sessionStore } from "./session.js";

const FALLBACK_API_VERSION = "v62.0";
let apiVersion: string | null = config.apiVersion;

/** Turns Salesforce's error body ([{errorCode, message, fields}] or {message}) into a readable message. */
function describeSalesforceError(body: string): string {
  try {
    const parsed = JSON.parse(body);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const parts = list.map((e: any) => {
      const fields = Array.isArray(e?.fields) && e.fields.length ? ` (fields: ${e.fields.join(", ")})` : "";
      return [e?.errorCode, e?.message].filter(Boolean).join(": ") + fields;
    }).filter(Boolean);
    if (parts.length) return parts.join(" | ");
  } catch {
    /* not JSON */
  }
  return body.slice(0, 1000);
}

export class SalesforceApiError extends Error {
  constructor(readonly status: number, body: string) {
    super(`Salesforce API returned ${status}: ${describeSalesforceError(body)}`);
  }
}

interface Creds { accessToken: string; instanceUrl: string; }

/**
 * Hosted mode: the session Claude's token was verified into (no refresh here — Claude refreshes
 * its own token when the server answers 401). Local mode: cached tokens with refresh.
 */
async function creds(forceRefresh = false): Promise<Creds> {
  const session = sessionStore.getStore();
  if (session) return { accessToken: session.accessToken, instanceUrl: session.instanceUrl };
  const t = forceRefresh ? await refreshTokens() : await getTokens();
  return { accessToken: t.access_token, instanceUrl: t.instance_url };
}

async function resolveApiVersion(c: Creds): Promise<string> {
  if (apiVersion) return apiVersion;
  try {
    const res = await fetch(`${c.instanceUrl}/services/data`, {
      headers: { Authorization: `Bearer ${c.accessToken}`, Accept: "application/json" },
    });
    const versions = (await res.json()) as Array<{ version: string }>;
    apiVersion = `v${versions[versions.length - 1].version}`;
    log(`Using Salesforce API ${apiVersion}`);
  } catch {
    apiVersion = FALLBACK_API_VERSION;
  }
  return apiVersion;
}

/**
 * Call a Salesforce REST path (relative to /services/data/<version>) or an absolute URL.
 * Local mode retries once after a 401 with a refreshed token.
 */
async function request(method: "GET" | "POST" | "PATCH", pathOrUrl: string, body?: unknown): Promise<any> {
  let c = await creds();
  const hosted = Boolean(sessionStore.getStore());
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = pathOrUrl.startsWith("https://")
      ? pathOrUrl
      : `${c.instanceUrl}/services/data/${await resolveApiVersion(c)}${pathOrUrl}`;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${c.accessToken}`,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && attempt === 0 && !hosted) {
      c = await creds(true);
      continue;
    }
    const text = await res.text();
    if (res.status === 401 && hosted) {
      throw new SalesforceApiError(401, "Salesforce session expired or was revoked. Reconnect the Salesforce connector in Claude.");
    }
    if (!res.ok) throw new SalesforceApiError(res.status, text);
    return text ? JSON.parse(text) : null;
  }
}

const get = (pathOrUrl: string) => request("GET", pathOrUrl);

/** Remove Salesforce "attributes" noise and flatten child-relationship results to plain arrays. */
function clean(value: unknown): any {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.records) && "totalSize" in obj) return clean(obj.records);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) if (k !== "attributes") out[k] = clean(v);
    return out;
  }
  return value;
}

async function soql(query: string): Promise<Row[]> {
  const result = await get(`/query?q=${encodeURIComponent(query)}`);
  return clean(result.records) as Row[];
}

/** Escape a value for use inside a SOQL string literal. */
const lit = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
/** Escape a value for use inside a SOQL LIKE pattern (also escapes the % and _ wildcards). */
const like = (s: string) => lit(`%${s.replace(/[%_]/g, (c) => `\\${c}`)}%`);

async function myUserId(): Promise<string> {
  const session = sessionStore.getStore();
  if (session) return session.userId;
  const tokens = await getTokens();
  return tokens.id.split("/").pop()!;
}

/** Run optional sections independently so one missing feature/permission doesn't fail the whole tool. */
async function section<T>(label: string, run: () => Promise<T>): Promise<T | { unavailable: string }> {
  try {
    return await run();
  } catch (err) {
    return { unavailable: `${label}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Shorten long text (case descriptions, email bodies) so one tool result can't flood Claude's context. */
const truncate = (s: unknown, n: number) =>
  typeof s === "string" && s.length > n ? `${s.slice(0, n)}… [truncated, ${s.length} characters in total]` : s;

const recordUrl = async (object: string, id: string) => `${(await creds()).instanceUrl}/lightning/r/${object}/${id}/view`;

// ---------- Cases ----------

const CASE_LIST_FIELDS = [
  "Id", "CaseNumber", "Subject", "Status", "Priority", "Type", "Origin", "IsEscalated",
  "Account.Name", "Contact.Name", "Owner.Name", "CreatedDate", "ClosedDate", "LastModifiedDate",
];
const CASE_DETAIL_FIELDS = [
  ...CASE_LIST_FIELDS, "Description", "Reason", "IsClosed", "AccountId", "ContactId",
  "Contact.Email", "Contact.Title", "ParentId",
];
const caseFields = (base: string[]) => [...new Set([...base, ...config.caseExtraFields])].join(", ");
const CASE_ID = /^500[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;

// ---------- Field metadata (for write validation) ----------

interface FieldInfo {
  name: string;
  label: string;
  type: string;
  createable: boolean;
  updateable: boolean;
  nillable: boolean;
  defaultedOnCreate: boolean;
  picklistValues?: string[];
}

const describeCache = new Map<string, { expires: number; fields: Map<string, FieldInfo> }>();

/** Field metadata for an object as the signed-in user sees it (createable/updateable reflect their permissions). */
async function describeFields(object: string): Promise<Map<string, FieldInfo>> {
  const key = `${(await creds()).instanceUrl}|${await myUserId()}|${object}`;
  const hit = describeCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.fields;
  const d = await get(`/sobjects/${encodeURIComponent(object)}/describe`);
  const fields = new Map<string, FieldInfo>();
  for (const f of d.fields as any[]) {
    fields.set(String(f.name).toLowerCase(), {
      name: f.name,
      label: f.label,
      type: f.type,
      createable: Boolean(f.createable),
      updateable: Boolean(f.updateable),
      nillable: Boolean(f.nillable),
      defaultedOnCreate: Boolean(f.defaultedOnCreate),
      picklistValues: f.picklistValues?.length ? f.picklistValues.filter((p: any) => p.active).map((p: any) => p.value) : undefined,
    });
  }
  describeCache.set(key, { expires: Date.now() + 10 * 60_000, fields });
  return fields;
}

/** Validate requested field values against the object's metadata; returns canonical field names + issues. */
function checkFields(values: FieldValues, info: Map<string, FieldInfo>, mode: "create" | "update") {
  const normalized: FieldValues = {};
  const blockers: string[] = [];
  const warnings: string[] = [];
  const shown: Row = {};
  for (const [rawName, value] of Object.entries(values)) {
    const f = info.get(rawName.toLowerCase());
    if (!f) {
      blockers.push(`Unknown field "${rawName}" (use describe_object to see valid field names).`);
      continue;
    }
    if (mode === "create" ? !f.createable : !f.updateable) {
      blockers.push(`You can't ${mode === "create" ? "set" : "change"} "${f.label}" (${f.name}) — it is read-only or not permitted for your user.`);
      continue;
    }
    if (f.picklistValues && typeof value === "string" && !f.picklistValues.includes(value)) {
      warnings.push(`"${value}" is not one of the active values for ${f.label}: ${f.picklistValues.slice(0, 15).join(", ")}${f.picklistValues.length > 15 ? ", …" : ""}`);
    }
    normalized[f.name] = value;
    shown[`${f.label} (${f.name})`] = value;
  }
  if (mode === "create") {
    for (const f of info.values()) {
      const required = f.createable && !f.nillable && !f.defaultedOnCreate && f.type !== "boolean";
      if (required && !(f.name in normalized)) blockers.push(`Required field missing: ${f.label} (${f.name}).`);
    }
  }
  return { normalized, blockers, warnings, shown };
}

// ---------- Reports (Reports and Dashboards REST API) ----------

const reportUrl = async (id: string) => `${(await creds()).instanceUrl}/lightning/r/Report/${id}/view`;

/** Flatten an Analytics API report run into labelled groups, totals and rows. */
function normalizeReportRun(res: any, maxRows: number): Row {
  const md = res.reportMetadata ?? {};
  const ext = res.reportExtendedMetadata ?? {};
  const columns: string[] = (md.detailColumns ?? []).map((c: string) => ext.detailColumnInfo?.[c]?.label ?? c);
  const aggregates: string[] = (md.aggregates ?? []).map((a: string) => ext.aggregateColumnInfo?.[a]?.label ?? a);
  const flatten = (groups: any[], path: string[] = []): Array<{ key: string; label: string }> =>
    (groups ?? []).flatMap((g) => [
      { key: g.key, label: [...path, g.label].join(" › ") },
      ...flatten(g.groupings ?? [], [...path, g.label]),
    ]);
  const downs = [...flatten(res.groupingsDown?.groupings), { key: "T", label: "Total" }];
  const acrossGroups = flatten(res.groupingsAcross?.groupings);
  const acrosses = [...acrossGroups, { key: "T", label: "Total" }];

  let rowBudget = maxRows;
  let truncated = false;
  const groups: Row[] = [];
  for (const d of downs) {
    for (const a of acrosses) {
      const fact = res.factMap?.[`${d.key}!${a.key}`];
      if (!fact) continue;
      const entry: Row = { group: d.label };
      if (acrossGroups.length) entry.across = a.label;
      entry.totals = Object.fromEntries(aggregates.map((label, i) => [label, fact.aggregates?.[i]?.label ?? null]));
      if (Array.isArray(fact.rows) && fact.rows.length) {
        const take = fact.rows.slice(0, Math.max(rowBudget, 0));
        if (take.length < fact.rows.length) truncated = true;
        rowBudget -= take.length;
        entry.rows = take.map((r: any) => Object.fromEntries(columns.map((label, i) => [label, r.dataCells?.[i]?.label ?? null])));
      }
      groups.push(entry);
    }
  }
  return {
    reportId: md.id,
    name: md.name,
    format: md.reportFormat,
    columns,
    groups,
    truncated: truncated || res.allData === false,
    note: res.allData === false ? "Salesforce returned only the first 2,000 rows; add filters for a complete result." : undefined,
  };
}

/** Columns available in a report type (API name → label). */
async function reportTypeColumns(reportType: string): Promise<Map<string, string>> {
  const res = await get(`/analytics/reportTypes/${encodeURIComponent(reportType)}`);
  const cols = new Map<string, string>();
  for (const cat of res.reportTypeMetadata?.categories ?? []) {
    for (const [name, c] of Object.entries<any>(cat.columns ?? {})) cols.set(name, c.label ?? name);
  }
  return cols;
}

function reportMetadataChanges(spec: ReportSpec): Row {
  const changes: Row = {};
  if (spec.description !== undefined) changes.description = spec.description;
  if (spec.columns?.length) changes.detailColumns = spec.columns;
  if (spec.groupBy?.length) {
    changes.groupingsDown = spec.groupBy.map((name) => ({ name, sortOrder: "Asc", dateGranularity: "None" }));
  }
  if (spec.format) changes.reportFormat = spec.format;
  else if (spec.groupBy?.length) changes.reportFormat = "SUMMARY";
  if (spec.filters) changes.reportFilters = spec.filters;
  if (spec.dateFilter) {
    changes.standardDateFilter = { column: spec.dateFilter.column, durationValue: spec.dateFilter.duration, startDate: null, endDate: null };
  }
  return changes;
}

export const salesforceBackend: CrmBackend = {
  mode: "salesforce",

  async whoami() {
    const session = sessionStore.getStore();
    if (session) {
      return {
        userId: session.userId,
        organizationId: session.orgId,
        username: session.username,
        name: session.name,
        email: session.email,
        instanceUrl: session.instanceUrl,
      };
    }
    const tokens = await getTokens();
    const identity = await get(tokens.id);
    return {
      userId: identity.user_id,
      organizationId: identity.organization_id,
      username: identity.username,
      name: identity.display_name,
      email: identity.email,
      instanceUrl: tokens.instance_url,
    };
  },

  searchAccounts(name) {
    return soql(
      `SELECT Id, Name, Type, Industry, BillingCountry, Owner.Name, LastActivityDate FROM Account ` +
      `WHERE Name LIKE ${like(name)} ORDER BY Name LIMIT 25`,
    );
  },

  async getAccount(accountId) {
    const [account] = await soql(
      `SELECT Id, Name, Type, Industry, AnnualRevenue, NumberOfEmployees, Website, BillingCity, BillingCountry, ` +
      `Owner.Name, Description, CreatedDate, LastActivityDate FROM Account WHERE Id = ${lit(accountId)}`,
    );
    if (!account) throw new Error(`No Account found with Id ${accountId} (or you don't have access to it).`);
    const [opportunities, contacts] = await Promise.all([
      section("opportunities", () => soql(
        `SELECT Id, Name, StageName, Amount, CloseDate, Probability, NextStep, IsClosed, IsWon, Owner.Name ` +
        `FROM Opportunity WHERE AccountId = ${lit(accountId)} ORDER BY IsClosed, CloseDate DESC LIMIT 25`,
      )),
      section("contacts", () => soql(
        `SELECT Id, Name, Title, Email, Phone FROM Contact WHERE AccountId = ${lit(accountId)} ` +
        `ORDER BY LastModifiedDate DESC LIMIT 25`,
      )),
    ]);
    return { ...account, opportunities, contacts };
  },

  async listMyOpportunities({ stage, closingBefore, includeClosed }: OpportunityFilter) {
    const where = [`OwnerId = ${lit(await myUserId())}`];
    if (!includeClosed) where.push("IsClosed = false");
    if (stage) where.push(`StageName = ${lit(stage)}`);
    if (closingBefore) where.push(`CloseDate <= ${closingBefore}`); // validated as YYYY-MM-DD by the tool schema
    return soql(
      `SELECT Id, Name, Account.Name, StageName, Amount, CloseDate, Probability, ForecastCategoryName, NextStep, ` +
      `LastModifiedDate FROM Opportunity WHERE ${where.join(" AND ")} ORDER BY CloseDate LIMIT ${config.maxRows}`,
    );
  },

  async getOpportunity(opportunityId) {
    const [opportunity] = await soql(
      `SELECT Id, Name, Account.Id, Account.Name, Type, LeadSource, StageName, Amount, CloseDate, Probability, ` +
      `ForecastCategoryName, NextStep, Description, Owner.Name, CreatedDate, LastModifiedDate ` +
      `FROM Opportunity WHERE Id = ${lit(opportunityId)}`,
    );
    if (!opportunity) throw new Error(`No Opportunity found with Id ${opportunityId} (or you don't have access to it).`);
    const [contactRoles, lineItems, stageHistory] = await Promise.all([
      section("contact roles", () => soql(
        `SELECT Contact.Name, Contact.Title, Contact.Email, Role, IsPrimary FROM OpportunityContactRole ` +
        `WHERE OpportunityId = ${lit(opportunityId)}`,
      )),
      section("products", () => soql(
        `SELECT Product2.Name, Quantity, UnitPrice, TotalPrice FROM OpportunityLineItem ` +
        `WHERE OpportunityId = ${lit(opportunityId)}`,
      )),
      section("stage history", () => soql(
        `SELECT StageName, Amount, CloseDate, CreatedDate FROM OpportunityHistory ` +
        `WHERE OpportunityId = ${lit(opportunityId)} ORDER BY CreatedDate DESC LIMIT 20`,
      )),
    ]);
    return { ...opportunity, contactRoles, lineItems, stageHistory };
  },

  searchContacts(term) {
    return soql(
      `SELECT Id, Name, Title, Email, Phone, Account.Id, Account.Name FROM Contact ` +
      `WHERE Name LIKE ${like(term)} OR Email LIKE ${like(term)} ORDER BY Name LIMIT 25`,
    );
  },

  async listActivities({ accountId, opportunityId, days }: ActivityFilter) {
    const scope = opportunityId
      ? `WhatId = ${lit(opportunityId)}`
      : accountId
        ? `AccountId = ${lit(accountId)}`
        : `OwnerId = ${lit(await myUserId())}`;
    const [tasks, events] = await Promise.all([
      section("tasks", () => soql(
        `SELECT Id, Subject, Status, Priority, ActivityDate, Who.Name, What.Name, Owner.Name, Description FROM Task ` +
        `WHERE ${scope} AND (ActivityDate = LAST_N_DAYS:${days} OR ActivityDate = NEXT_N_DAYS:${days}) ` +
        `ORDER BY ActivityDate DESC LIMIT 50`,
      )),
      section("events", () => soql(
        `SELECT Id, Subject, StartDateTime, EndDateTime, Location, Who.Name, What.Name, Owner.Name FROM Event ` +
        `WHERE ${scope} AND (StartDateTime = LAST_N_DAYS:${days} OR StartDateTime = NEXT_N_DAYS:${days}) ` +
        `ORDER BY StartDateTime DESC LIMIT 50`,
      )),
    ]);
    return { tasks, events };
  },

  async describeObject(objectName) {
    const d = await get(`/sobjects/${encodeURIComponent(objectName)}/describe`);
    return {
      name: d.name,
      label: d.label,
      fields: d.fields.map((f: any) => ({
        name: f.name,
        label: f.label,
        type: f.type,
        custom: f.custom,
        ...(f.referenceTo?.length ? { referenceTo: f.referenceTo } : {}),
        ...(f.picklistValues?.length ? { picklistValues: f.picklistValues.filter((p: any) => p.active).map((p: any) => p.value) } : {}),
      })),
    };
  },

  async runSoql(query) {
    const q = query.trim().replace(/;+\s*$/, "");
    if (!/^select\s/i.test(q)) throw new Error("Only read-only SELECT queries are allowed.");
    const limited = /\blimit\s+\d+(\s+offset\s+\d+)?\s*$/i.test(q) ? q : `${q} LIMIT ${config.maxRows}`;
    const rows = await soql(limited);
    return rows.slice(0, config.maxRows);
  },

  // ---------- Cases ----------

  async searchCases({ accountId, caseNumber, keyword, status = "open" }: CaseFilter) {
    const where: string[] = [];
    if (accountId) where.push(`AccountId = ${lit(accountId)}`);
    // Case numbers are zero-padded (00001234); match on the ending so "1234" works.
    if (caseNumber) where.push(`CaseNumber LIKE ${lit(`%${caseNumber.replace(/[%_]/g, "")}`)}`);
    if (keyword) where.push(`Subject LIKE ${like(keyword)}`);
    if (status === "open") where.push("IsClosed = false");
    if (status === "closed") where.push("IsClosed = true");
    return soql(
      `SELECT ${caseFields(CASE_LIST_FIELDS)} FROM Case ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ` +
      `ORDER BY LastModifiedDate DESC LIMIT 50`,
    );
  },

  async getCase(idOrNumber) {
    const select = `SELECT ${caseFields(CASE_DETAIL_FIELDS)} FROM Case`;
    let [found] = CASE_ID.test(idOrNumber)
      ? await soql(`${select} WHERE Id = ${lit(idOrNumber)}`)
      : await soql(`${select} WHERE CaseNumber = ${lit(idOrNumber)}`);
    if (!found && !CASE_ID.test(idOrNumber)) {
      const matches = await soql(`${select} WHERE CaseNumber LIKE ${lit(`%${idOrNumber.replace(/[%_]/g, "")}`)} LIMIT 2`);
      if (matches.length === 1) found = matches[0];
      else if (matches.length > 1) throw new Error(`More than one case number ends with "${idOrNumber}"; give the full case number.`);
    }
    if (!found) throw new Error(`No case found for "${idOrNumber}" (or you don't have access to it).`);
    const id = String(found.Id);
    const [comments, emails, history, feed] = await Promise.all([
      section("comments", async () => (await soql(
        `SELECT CommentBody, IsPublished, CreatedBy.Name, CreatedDate FROM CaseComment ` +
        `WHERE ParentId = ${lit(id)} ORDER BY CreatedDate DESC LIMIT 50`,
      )).map((c) => ({ ...c, CommentBody: truncate(c.CommentBody, 2000) }))),
      section("emails", async () => (await soql(
        `SELECT Subject, FromAddress, ToAddress, MessageDate, Incoming, TextBody FROM EmailMessage ` +
        `WHERE ParentId = ${lit(id)} ORDER BY MessageDate DESC LIMIT 20`,
      )).map((e) => ({ ...e, TextBody: truncate(e.TextBody, 2000) }))),
      section("field history", () => soql(
        `SELECT Field, OldValue, NewValue, CreatedBy.Name, CreatedDate FROM CaseHistory ` +
        `WHERE CaseId = ${lit(id)} ORDER BY CreatedDate DESC LIMIT 50`,
      )),
      section("feed posts", async () => (await soql(
        `SELECT Type, Body, CreatedBy.Name, CreatedDate FROM CaseFeed ` +
        `WHERE ParentId = ${lit(id)} AND Type = 'TextPost' ORDER BY CreatedDate DESC LIMIT 30`,
      )).map((p) => ({ ...p, Body: truncate(p.Body, 2000) }))),
    ]);
    return {
      ...found,
      Description: truncate(found.Description, 4000),
      url: await recordUrl("Case", id),
      comments,
      emails,
      history,
      feed,
    };
  },

  // ---------- Reports ----------

  async listReports(term) {
    const rows = await soql(
      `SELECT Id, Name, DeveloperName, FolderName, Format, Description, LastRunDate, LastModifiedDate FROM Report ` +
      `${term ? `WHERE Name LIKE ${like(term)} ` : ""}ORDER BY LastModifiedDate DESC LIMIT 25`,
    );
    return Promise.all(rows.map(async (r) => ({ ...r, url: await reportUrl(String(r.Id)) })));
  },

  async runReport(reportId) {
    const res = await get(`/analytics/reports/${encodeURIComponent(reportId)}?includeDetails=true`);
    return { ...normalizeReportRun(res, config.maxRows), url: await reportUrl(reportId) };
  },

  async listReportTypes(term) {
    const categories = (await get("/analytics/reportTypes")) as any[];
    const all = categories.flatMap((cat) =>
      (cat.reportTypes ?? [])
        .filter((t: any) => !t.isHidden)
        .map((t: any) => ({ category: cat.label, type: t.type, label: t.label, description: t.description || undefined })),
    );
    const t = term?.toLowerCase();
    const matches = t ? all.filter((r) => [r.category, r.type, r.label].some((v) => String(v ?? "").toLowerCase().includes(t))) : all;
    // Standard and custom CRM report types first; Data Cloud ("__dlm") types last — they rarely fit sales questions.
    const isDataCloud = (r: { type: string }) => /__dlm|\$ssot__/i.test(r.type);
    const rank = (r: { type: string; label: string }) =>
      (isDataCloud(r) ? 2 : 0) + (t && !String(r.label).toLowerCase().startsWith(t) ? 1 : 0);
    return [...matches].sort((a, b) => rank(a) - rank(b)).slice(0, 100);
  },

  async describeReportType(reportType, search) {
    const res = await get(`/analytics/reportTypes/${encodeURIComponent(reportType)}`);
    const s = search?.toLowerCase();
    let total = 0;
    const categories = (res.reportTypeMetadata?.categories ?? []).map((cat: any) => {
      const columns = Object.entries<any>(cat.columns ?? {})
        .map(([name, c]) => ({ name, label: c.label, dataType: c.dataType, filterable: c.filterable }))
        .filter((c) => !s || c.name.toLowerCase().includes(s) || String(c.label).toLowerCase().includes(s));
      total += columns.length;
      return { category: cat.label, columns };
    }).filter((c: any) => c.columns.length);
    return {
      reportType,
      label: res.reportMetadata?.reportType?.label ?? reportType,
      columnCount: total,
      categories: total > 300 ? categories.map((c: any) => ({ ...c, columns: c.columns.slice(0, 40) })) : categories,
      note: total > 300 ? "Many columns — showing the first 40 per category. Pass `search` to narrow down." : undefined,
    };
  },

  async planCreateReport(spec) {
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (spec.name.length > 40) blockers.push("Report names can be at most 40 characters.");
    if ((spec.groupBy?.length ?? 0) > 3) blockers.push("Group by at most 3 columns.");

    let reportType = spec.reportType;
    let copyOf: string | undefined;
    if (spec.cloneFromReportId) {
      const src = await get(`/analytics/reports/${encodeURIComponent(spec.cloneFromReportId)}/describe`);
      copyOf = src.reportMetadata?.name;
      reportType = src.reportMetadata?.reportType?.type;
    } else {
      if (!reportType) blockers.push("Give either cloneFromReportId (copy an existing report) or reportType (start from scratch).");
      if (!spec.columns?.length) blockers.push("A new report needs at least one column.");
    }

    const referenced = [
      ...(spec.columns ?? []), ...(spec.groupBy ?? []), ...(spec.filters ?? []).map((f) => f.column),
      ...(spec.dateFilter ? [spec.dateFilter.column] : []),
    ];
    if (reportType && referenced.length) {
      const known = await reportTypeColumns(reportType);
      const unknown = [...new Set(referenced)].filter((c) => !known.has(c));
      if (unknown.length) blockers.push(`Unknown column(s) for report type ${reportType}: ${unknown.join(", ")}. Use describe_report_type to find the right API names.`);
    }
    if (spec.format === "TABULAR" && spec.groupBy?.length) warnings.push("Grouping needs a SUMMARY report; the format will be SUMMARY.");
    if (spec.cloneFromReportId && spec.filters) warnings.push("The given filters replace the copied report's filters.");

    return {
      summary: `Create Salesforce report "${spec.name}"` +
        (copyOf ? ` as a copy of "${copyOf}"` : reportType ? ` from report type ${reportType}` : "") +
        ` in ${spec.folderId ? `folder ${spec.folderId}` : "your private reports folder"}`,
      details: {
        name: spec.name,
        description: spec.description,
        copyOf,
        reportType,
        format: spec.groupBy?.length ? "SUMMARY" : spec.format ?? (copyOf ? "(unchanged)" : "TABULAR"),
        columns: spec.columns,
        groupBy: spec.groupBy,
        filters: spec.filters,
        dateFilter: spec.dateFilter,
        folder: spec.folderId ?? "your private reports",
      },
      blockers,
      warnings,
    } satisfies WritePlan;
  },

  async createReport(spec) {
    // A user's private reports folder has the user's own Id as its folder Id.
    const folderId = spec.folderId ?? await myUserId();
    const changes = reportMetadataChanges(spec);
    if (spec.cloneFromReportId) {
      const res = await request("POST", `/analytics/reports?cloneId=${encodeURIComponent(spec.cloneFromReportId)}`, {
        reportMetadata: { name: spec.name, folderId },
      });
      const id = res?.reportMetadata?.id ?? res?.id;
      if (!id) throw new Error("Salesforce did not return the new report's Id.");
      if (Object.keys(changes).length) {
        try {
          await request("PATCH", `/analytics/reports/${id}`, { reportMetadata: changes });
        } catch (err) {
          return {
            created: true, id, name: spec.name, url: await reportUrl(id),
            warning: `The copy was created, but the changes could not be applied: ${err instanceof Error ? err.message : err}`,
          };
        }
      }
      return { created: true, id, name: spec.name, url: await reportUrl(id) };
    }
    const res = await request("POST", "/analytics/reports", {
      reportMetadata: {
        name: spec.name,
        reportType: { type: spec.reportType },
        reportFormat: "TABULAR",
        folderId,
        ...changes,
      },
    });
    const id = res?.reportMetadata?.id ?? res?.id;
    if (!id) throw new Error("Salesforce did not return the new report's Id.");
    return { created: true, id, name: spec.name, url: await reportUrl(id) };
  },

  // ---------- Accounts (write) ----------

  async planCreateAccount(fields) {
    const { normalized, blockers, warnings, shown } = checkFields(fields, await describeFields("Account"), "create");
    const name = typeof normalized.Name === "string" ? normalized.Name : undefined;
    if (name) {
      const similar = await soql(
        `SELECT Id, Name, Owner.Name, BillingCountry, Website FROM Account WHERE Name LIKE ${like(name)} LIMIT 5`,
      );
      for (const a of similar) {
        warnings.push(`Possible duplicate: "${a.Name}" (${a.Id}, owner ${(a.Owner as Row | undefined)?.Name ?? "unknown"}).`);
      }
    }
    warnings.push("Salesforce's own validation and duplicate rules also run when the account is saved.");
    return { summary: `Create Salesforce account "${name ?? "(no name)"}"`, details: shown, blockers, warnings };
  },

  async createAccount(fields) {
    const { normalized, blockers } = checkFields(fields, await describeFields("Account"), "create");
    if (blockers.length) throw new Error(blockers.join(" "));
    const res = await request("POST", "/sobjects/Account", normalized);
    return { created: true, id: res.id, url: await recordUrl("Account", res.id) };
  },

  async planUpdateAccount(accountId, fields) {
    const { normalized, blockers, warnings } = checkFields(fields, await describeFields("Account"), "update");
    const names = Object.keys(normalized);
    const select = [...new Set(["Id", "Name", ...names])].join(", ");
    const [current] = await soql(`SELECT ${select} FROM Account WHERE Id = ${lit(accountId)}`);
    if (!current) blockers.push(`No Account found with Id ${accountId} (or you don't have access to it).`);
    const info = await describeFields("Account");
    const changes = names.map((n) => ({
      field: `${info.get(n.toLowerCase())?.label ?? n} (${n})`,
      from: current?.[n] ?? null,
      to: normalized[n],
    }));
    if (current && changes.length && changes.every((c) => c.from === c.to)) warnings.push("Nothing would change — the values are already set.");
    if (!names.length && !blockers.length) blockers.push("No fields to update.");
    return {
      summary: `Update Salesforce account "${current?.Name ?? accountId}"`,
      details: { accountId, changes },
      blockers,
      warnings,
    };
  },

  async updateAccount(accountId, fields) {
    const { normalized, blockers } = checkFields(fields, await describeFields("Account"), "update");
    if (blockers.length) throw new Error(blockers.join(" "));
    await request("PATCH", `/sobjects/Account/${encodeURIComponent(accountId)}`, normalized);
    return { updated: true, id: accountId, url: await recordUrl("Account", accountId) };
  },
};
