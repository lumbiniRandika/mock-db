# Read parity: Salesforce hosted "SObject Reads" MCP server on `digiops-sales`

**Date:** 2026-11-29
**Question:** Which MCP tools can the sales MCP server build on the **current** `wso2-enterprise/digiops-sales` sales entity service, which can't it, and what has to be added to the sales entity service to close the gap with Salesforce's hosted **SObject Reads** MCP server?

**At a glance**

| | Count | Where |
|---|---|---|
| Tools that **can** be built on today's endpoints | 15 (4 already exist in `sales-mcp-server`) | [Section 3](#3-can-be-built-on-current-endpoints) |
| Capabilities that **can't** be built on today's endpoints | 8 | [Section 4](#4-cannot-be-built-on-current-endpoints) |
| Items to build in the sales entity service | 6 required, 2 recommended | [Section 5](#5-what-to-build-in-the-sales-entity-service) |

---

## 1. The Salesforce server being compared

`platform/sobject-reads` ([reference](https://developer.salesforce.com/docs/platform/hosted-mcp-servers/references/reference/sobject-reads.html)) gives read-only access to all standard and custom objects, as the **signed-in user**.

| Tool | Inputs | What it does |
|---|---|---|
| `getObjectSchema` | `object-name` (optional) | Index of all queryable objects, or one object's fields, picklists and relationships |
| `soqlQuery` | `query` | Any SOQL SELECT |
| `find` | `search` | Any SOSL search across objects |
| `getUserInfo` | none | User id, name, email, username, profile, role, manager, local time, timezone |
| `listRecentSobjectRecords` | `sobject-name` | Records of one type the user recently viewed or modified |
| `getRelatedRecords` | `sobject-name`, `id`, `relationship-path` | Child records through a relationship |

## 2. Ground rules for this analysis

- **Whose access.** The entity service calls Salesforce as **one integration user**, so Salesforce sharing rules aren't applied per caller. The MCP server's scope and `REQUIRED_GROUPS` checks decide who may call a tool. "My" records are matched on the **email in the Asgardeo access token**, so Asgardeo must release `email` (and `name`) to the MCP client app.
- **"Can be built"** means the existing endpoints return the data the tool needs. The MCP server may combine several calls, filter, sort and page; any cost or limit of doing that is stated.
- **"Can't be built"** means no existing endpoint returns the data, or the data can't be filtered the way the tool needs it.

---

## 3. Can be built on current endpoints

### 3.1 Already in `sales-mcp-server`

| # | Tool | Endpoint |
|---|---|---|
| 1 | `search_customers` | `POST /customer-search` |
| 2 | `search_opportunities` | `POST /opportunities/search` |
| 3 | `search_contacts` | `POST /contacts/search` |
| 4 | `get_opportunity_stage_history` | `POST /opportunities/stage-history/search` |

### 3.2 New tools

| # | Tool | SObject Reads equivalent | Endpoint(s) | Limit with today's endpoints |
|---|---|---|---|---|
| 5 | `whoami` | `getUserInfo` | none (Asgardeo token claims) | Name and email only (see 4.3) |
| 6 | `describe_resources` | `getObjectSchema` | `GET /field-structure/customer`, `GET /field-structure/lead`; a field list bundled from `openapi.yaml` for the other resources | Live picklists for customer and lead only (see 4.6) |
| 7 | `find` | `find` | In parallel: `/customer-search` (`customerNameLike`), `/opportunities/search` (`nameContains`), `/campaigns/search` (`nameLike`), `/contacts/search` (`name` or `email`), `/leads/search` (`email`) | Contacts and leads only by an exact name or email (see 4.2) |
| 8 | `get_related_records` | `getRelatedRecords` | Account → opportunities (`/opportunities/search` `customerIds`), contacts (`/contacts/search` `accountId`), projects (`/projects/search` `customerId`), cloud organizations (`/organizations/search` `customerId`). Opportunity → line items (`/opportunity-line-items/search`), contact roles (`/opportunity-contacts/search`), invoices (`/invoices/search`), stage history, activities (`/opportunities/activities/search`), linked opportunities (`/linked-opportunities/search`). Project → project contacts, linked opportunities, cloud organizations | These 13 paths only. No account → activities (4.4) or cases (4.7) |
| 9 | `get_account` | `soqlQuery` with subqueries | `/customer-search` (`ids`) + `/opportunities/search` (`customerIds`) + `/contacts/search` (`accountId`) | none |
| 10 | `get_opportunity` | `soqlQuery` with subqueries | `/opportunities/search` (`ids`) + `/opportunity-contacts/search` + `/opportunity-line-items/search` + `/opportunities/stage-history/search` | none |
| 11 | `list_my_opportunities` | `soqlQuery` filtered by owner, stage, close date | `/opportunities/search` (`isClosed: false`, `limit: 1000`, keyset paging with `minLastModifiedDate` + `minId`); filter by `owner.email`, stage and close date, and sort by close date, in the MCP server | Reads **every open opportunity** on each call. Fine for a few thousand; slow beyond that (see 5.7). Stop after a set maximum number of pages. |
| 12 | `top_opportunities` | `soqlQuery` `ORDER BY Amount DESC LIMIT n` | Same paging as #11, sorted by `amount` in the MCP server | Same as #11 |
| 13 | `get_opportunity_activity` | `soqlQuery` on Task, Event, EmailMessage | `/opportunities/activities/search` (`opportunityIds`, up to 200); date window and owner filter applied to `occurredAt` and `ownerEmail` in the MCP server | Only activity reachable through an opportunity (see 4.4). Subjects only. |
| 14 | `search_leads` | `soqlQuery` on Lead | `/leads/search` (`status`, `leadSource`, `dateField` + `dateFrom`/`dateTo`, `email`) | No search by name or company (see 4.2) |
| 15 | `search_campaigns` | `soqlQuery` on Campaign | `/campaigns/search` (`nameLike`, `isActive`) | none |
| 16 | `list_reports` | `soqlQuery` on Report | `GET /reports`; name filter applied in the MCP server | The integration user's visible reports |
| 17 | `run_report` | `soqlQuery` aggregates | `GET /reports/{id}/run` | Only totals that a saved report already defines (see 4.5). Up to 2,000 rows. Runs as the integration user. |

That's 13 new tools (#5–#17) next to the 4 existing ones. #9 and #10 are shortcuts over `get_related_records`. Counting only one tool per SObject Reads capability, it's 11 new tools.

**Optional, same endpoints:** `search_invoices`, `search_projects`, `search_project_contacts`, `search_cloud_organizations`, `search_certifications`, `get_meddpicc`. Build them only if users ask; they need no entity-service work.

---

## 4. Cannot be built on current endpoints

| # | Capability | SObject Reads tool | Why today's endpoints can't | Fix |
|---|---|---|---|---|
| 4.1 | Free-form SOQL and SOSL | `soqlQuery`, `find` | No passthrough exists. Adding one would expose every object and field to every caller through the integration user. | **Don't build.** The tools in section 3 plus 5.5 cover the common questions. |
| 4.2 | Search contacts and leads by **part of** a name, email or company | `find`, `soqlQuery` | `ContactFilter.name` and `.email` match exactly (`Name = '…'`). `LeadFilter` has no name or company filter. | 5.1 |
| 4.3 | Salesforce user details: user id, username, title, role, profile, manager, timezone | `getUserInfo` | No user endpoint | 5.2 |
| 4.4 | Activities by **account** or by **owner**, not through an opportunity | `soqlQuery` on Task and Event, `getRelatedRecords` (Account → Tasks) | `/opportunities/activities/search` takes only `opportunityIds` | 5.3 |
| 4.5 | Totals and groupings that no saved report covers (e.g. pipeline by stage or quarter) | `soqlQuery` aggregates | No aggregate endpoint | 5.5 |
| 4.6 | Live field metadata for opportunity and contact | `getObjectSchema` | `field-structure` accepts only `customer` and `lead` | 5.4 |
| 4.7 | Cases: search, detail, account → cases | `soqlQuery`, `getRelatedRecords` | `digiops-sales` has no Case endpoints; it is the sales domain | 5.6, **outside `digiops-sales`** |
| 4.8 | Recently viewed records | `listRecentSobjectRecords` | "Recently viewed" is stored per Salesforce user, and every call runs as the integration user | **Not achievable** with a shared integration user, even with new endpoints. It needs per-user Salesforce access. |

---

## 5. What to build in the sales entity service

All items are **additive**: new endpoints or new optional filter fields, so existing clients are unaffected. Each follows `sales-entity-service/CLAUDE.md` and `.claude/docs/` (`API-CONTRACT.md`, `MIGRATION-STATUS.md`, `openapi.yaml`, golden tests). SOQL values go through the existing escaping helpers (`escapeSOQLString`, `escapeSOQLLike`).

### Required, to close the gaps in section 4

#### 5.1 Partial name search for contacts and leads (closes 4.2) — size S

| Change | Detail |
|---|---|
| `ContactFilter` | New optional `nameLike`, `emailLike` → `Name LIKE '%…%'`, `Email LIKE '%…%'`. Reuse `filterNameLike`; add `filterEmailLike`. |
| `LeadFilter` | New optional `nameLike`, `companyLike` → `Name LIKE '%…%'`, `Company LIKE '%…%'` |
| Validation | Minimum 2 characters; existing `limit` cap applies |
| Unlocks | Full `find` (#7); fragment `search_contacts` (#3) and `search_leads` (#14) |

#### 5.2 `POST /users/search` (closes 4.3) — size S

| | |
|---|---|
| Request | `{ "emails": ["a@wso2.com"], "ids": [] }`: one of them required, at most 50 |
| SOQL | `SELECT Id, Name, Username, Email, Title, IsActive, UserRole.Name, Profile.Name, Manager.Name, Manager.Email, TimeZoneSidKey FROM User WHERE Email IN (…)` |
| Response | `[{ id, name, username, email, title, isActive, role, profile, manager: { name, email }, timeZone }]`, with unset values as `null` |
| Unlocks | Full `whoami` (#5); lets the MCP server filter "my" records by Salesforce user id |

#### 5.3 `POST /activities/search` (closes 4.4) — size M

| | |
|---|---|
| Request | At least one of `accountIds[]`, `opportunityIds[]`, `ownerEmails[]` (each at most 200); optional `from`, `to` (UTC date-times); optional `types` (`TASK`, `EVENT`, `EMAIL`); `limit` (default 100, max 1000) |
| Backing | `Task` and `Event` filtered by `AccountId`/`WhatId`, `Owner.Email` and `ActivityDate`/`StartDateTime`; `EmailMessage` filtered by `RelatedToId` and `MessageDate` |
| Response | The existing `OpportunityActivity` shape (`id, type, subtype, subject, occurredAt, open, relatedTo, ownerName, ownerEmail, contactName, direction`) plus `accountId`, `opportunityId`. Subjects only, never bodies, matching today's rule. |
| Unlocks | Account → activities in `get_related_records` (#8); "my activities"; #13 without the opportunity detour |

#### 5.4 `field-structure` for opportunity and contact (closes 4.6) — size S

| | |
|---|---|
| Change | Extend the `entity` enum of `GET /field-structure/{entity}` with `opportunity` and `contact`, using the existing describe-and-map code (`salesforce/describe.go`) |
| Unlocks | Live picklists (stages, types) in `describe_resources` (#6) |

#### 5.5 `POST /opportunities/summary` (closes 4.5) — size M

| | |
|---|---|
| Request | `groupBy`: one or two of `stage`, `owner`, `closeQuarter`, `closeMonth`, `businessUnit`, `customerSalesRegion`. `measure`: `amount`, `arr` or `count`. Filters: the same as `OpportunityFilter` plus those in 5.7 |
| SOQL | Aggregate query, e.g. `SELECT StageName, SUM(Amount) total, COUNT(Id) n FROM Opportunity WHERE … GROUP BY StageName`; `CALENDAR_QUARTER(CloseDate)` for quarters. Use the same fields the service already maps for business unit and region. |
| Response | `[{ group: { stage: "…", … }, total, count }]` |
| Note | The older Ballerina `entity-service` already has `opportunities/arr-summary` and `opportunities/booking-summary`. Check whether porting those covers the need first. |
| Unlocks | The main uses of SOQL aggregates without a passthrough |

#### 5.6 Cases (closes 4.7) — size M, **outside `digiops-sales`**

| | |
|---|---|
| Where | The entity service that owns support data, not the sales entity service |
| Endpoints | `POST /cases/search` (`accountIds`, `caseNumber`, `subjectLike`, `status`, `createdFrom`/`createdTo`); `GET /cases/{idOrNumber}` (with comments; email bodies only after a data-classification decision) |
| Unlocks | Example questions 2 and 3 on the Salesforce page; account → cases in `get_related_records` |

### Recommended, to remove workarounds in section 3

#### 5.7 Owner, stage, close-date and amount filters on opportunities — size S

| | |
|---|---|
| `OpportunityFilter` | New optional `ownerEmails[]` (`Owner.Email IN`), `stageNames[]` (`StageName IN`), `closeDateFrom`/`closeDateTo` (`CloseDate >= / <=`), `minAmount` (`Amount >=`) |
| `sortBy` | Add `closeDate` and `amount` to the enum `[id, createdDate]` |
| Why | #11 and #12 currently read **every open opportunity** on each call. With these filters, each is a single call. |

#### 5.8 More fields on account and opportunity — size S

| | |
|---|---|
| `Customer` | `description`, `annualRevenue`, `lastActivityDate` |
| `OpportunityData` | `forecastCategoryName` |
| Why | Fields that SOQL users commonly read in account and deal briefs (#9, #10) |

### Suggested order

| Step | Entity service | Result |
|---|---|---|
| 1 | none | Build the 13 new tools in section 3 |
| 2 | 5.7, 5.1 | `list_my_opportunities` and `top_opportunities` become single calls; `find` and contact/lead search match part of a name |
| 3 | 5.2, 5.3, 5.4 | Full `whoami`; account and "my" activities; live picklists |
| 4 | 5.5, 5.8 | Totals without saved reports; richer briefs |
| 5 | 5.6 (other repo) | Cases |

---

## 6. Decisions needed

1. **Who may see what.** With one integration user, does every allowed caller see every account, deal and report? If not, which filter does the MCP server enforce (owner, region, group)?
2. **Reports run as the integration user.** Is it acceptable that a report can return figures the caller couldn't see in Salesforce?
3. **Email claim.** Confirm that Asgardeo releases `email` in the access token issued to the MCP client app.
4. **No free-form SOQL or SOSL, and no "recently viewed".** Confirm that specific tools plus reports are acceptable in their place.
5. **Case data.** Which entity service owns cases, and may case email bodies reach an AI assistant?
