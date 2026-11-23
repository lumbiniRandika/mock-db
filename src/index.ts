#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { config, log } from "./config.js";
import { startHttpServer } from "./http.js";
import { createServer } from "./server.js";

if (config.transport === "http") {
  // Hosted (e.g. Choreo): remote MCP over Streamable HTTP; Claude handles the Salesforce login.
  await startHttpServer();
} else {
  // Local: Claude Desktop/Code launches this process and talks over stdio.
  await createServer().connect(new StdioServerTransport());
  log(config.mock
    ? "Running in MOCK mode with sample data (SF_MOCK=1)."
    : `Running against Salesforce (${config.loginUrl}).${config.clientId ? "" : " WARNING: SF_CLIENT_ID is not set."}`);
}
