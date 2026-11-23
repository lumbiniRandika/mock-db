// The data operations the MCP tools need. Implemented by the real Salesforce client
// (salesforce.ts) and by the sample-data backend (mock.ts).

export type Row = Record<string, unknown>;

export interface OpportunityFilter {
  stage?: string;
  /** YYYY-MM-DD — only opportunities closing on or before this date. */
  closingBefore?: string;
  includeClosed?: boolean;
}

export interface ActivityFilter {
  accountId?: string;
  opportunityId?: string;
  /** Look this many days back and forward. */
  days: number;
}

export interface CrmBackend {
  readonly mode: "salesforce" | "mock";
  whoami(): Promise<Row>;
  searchAccounts(name: string): Promise<Row[]>;
  getAccount(accountId: string): Promise<Row>;
  listMyOpportunities(filter: OpportunityFilter): Promise<Row[]>;
  getOpportunity(opportunityId: string): Promise<Row>;
  searchContacts(term: string): Promise<Row[]>;
  listActivities(filter: ActivityFilter): Promise<Row>;
  describeObject(objectName: string): Promise<Row>;
  runSoql(query: string): Promise<Row[]>;
}

/** Salesforce record IDs are 15 or 18 alphanumeric characters. */
export const SF_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
