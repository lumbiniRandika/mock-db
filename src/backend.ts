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

export interface CaseFilter {
  accountId?: string;
  caseNumber?: string;
  /** Matched against the case Subject. */
  keyword?: string;
  status?: "open" | "closed" | "all";
}

export type ReportFormat = "TABULAR" | "SUMMARY" | "MATRIX";

export interface ReportFilter {
  column: string;
  operator: string;
  value: string;
}

export interface ReportSpec {
  name: string;
  description?: string;
  /** Copy this existing report, then apply the changes below. */
  cloneFromReportId?: string;
  /** Report type API name (from list_report_types) — required when not cloning. */
  reportType?: string;
  format?: ReportFormat;
  /** Detail column API names (from describe_report_type). */
  columns?: string[];
  /** Up to 3 column API names to group rows by. */
  groupBy?: string[];
  /** Replaces the filters of a copied report. */
  filters?: ReportFilter[];
  /** Relative date range on a date column, e.g. THIS_FISCAL_QUARTER. */
  dateFilter?: { column: string; duration: string };
  /** Target folder. Default: the user's private reports folder. */
  folderId?: string;
}

/** Field values a write tool may set. */
export type FieldValues = Record<string, string | number | boolean | null>;

/** What a write would do, shown to the user before they confirm. */
export interface WritePlan {
  summary: string;
  details: Row;
  /** Issues that block the write (e.g. missing required fields, unknown fields). */
  blockers: string[];
  /** Things the user should look at but that don't block (e.g. possible duplicates). */
  warnings: string[];
}

export interface CrmBackend {
  readonly mode: "salesforce" | "mock";
  // core (read)
  whoami(): Promise<Row>;
  searchAccounts(name: string): Promise<Row[]>;
  getAccount(accountId: string): Promise<Row>;
  listMyOpportunities(filter: OpportunityFilter): Promise<Row[]>;
  getOpportunity(opportunityId: string): Promise<Row>;
  searchContacts(term: string): Promise<Row[]>;
  listActivities(filter: ActivityFilter): Promise<Row>;
  describeObject(objectName: string): Promise<Row>;
  runSoql(query: string): Promise<Row[]>;
  // cases (read)
  searchCases(filter: CaseFilter): Promise<Row[]>;
  getCase(idOrNumber: string): Promise<Row>;
  // reports
  listReports(term?: string): Promise<Row[]>;
  runReport(reportId: string): Promise<Row>;
  listReportTypes(term?: string): Promise<Row[]>;
  describeReportType(reportType: string, search?: string): Promise<Row>;
  planCreateReport(spec: ReportSpec): Promise<WritePlan>;
  createReport(spec: ReportSpec): Promise<Row>;
  // accounts (write)
  planCreateAccount(fields: FieldValues): Promise<WritePlan>;
  createAccount(fields: FieldValues): Promise<Row>;
  planUpdateAccount(accountId: string, fields: FieldValues): Promise<WritePlan>;
  updateAccount(accountId: string, fields: FieldValues): Promise<Row>;
}

/** Salesforce record IDs are 15 or 18 alphanumeric characters. */
export const SF_ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
/** API names of fields/columns, optionally one relationship hop (Account.Name). */
export const API_NAME = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?$/;
