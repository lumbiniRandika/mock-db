// Per-request Salesforce identity for HTTP (hosted) mode.
// In HTTP mode Claude performs the Salesforce OAuth login itself and sends the user's
// access token on every request; the verifier in http.ts resolves it to a session,
// and tool calls run inside sessionStore.run(session, ...).

import { AsyncLocalStorage } from "node:async_hooks";

export interface SfSession {
  accessToken: string;
  instanceUrl: string;
  userId: string;
  orgId: string;
  username?: string;
  name?: string;
  email?: string;
}

export const sessionStore = new AsyncLocalStorage<SfSession>();
