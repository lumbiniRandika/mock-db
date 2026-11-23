// Real backend: Salesforce REST API (/services/data/vXX.X) as the signed-in user.
// Sharing rules and field-level security are enforced by Salesforce.

import { getTokens, refreshTokens } from "./auth.js";
import { config, log } from "./config.js";
import type { ActivityFilter, CrmBackend, OpportunityFilter, Row } from "./backend.js";
import { sessionStore } from "./session.js";

const FALLBACK_API_VERSION = "v62.0";
let apiVersion: string | null = config.apiVersion;

export class SalesforceApiError extends Error {
  constructor(readonly status: number, body: string) {
    super(`Salesforce API returned ${status}: ${body}`);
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

/** GET a Salesforce REST path (relative to /services/data/<version>) or an absolute URL. Local mode retries once after a 401. */
async function get(pathOrUrl: string): Promise<any> {
  let c = await creds();
  const hosted = Boolean(sessionStore.getStore());
  for (let attempt = 0; attempt < 2; attempt++) {
    const url = pathOrUrl.startsWith("https://")
      ? pathOrUrl
      : `${c.instanceUrl}/services/data/${await resolveApiVersion(c)}${pathOrUrl}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${c.accessToken}`, Accept: "application/json" },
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
};
