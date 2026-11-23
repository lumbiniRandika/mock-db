// CLI: sign in ahead of time (npm run login) or sign out (npm run logout).
import { clearTokens, login } from "./auth.js";
import { salesforceBackend } from "./salesforce.js";

if (process.argv.includes("--logout")) {
  await clearTokens();
  console.log("Signed out — cached Salesforce tokens deleted.");
} else {
  await login();
  console.log("Signed in as:", await salesforceBackend.whoami());
}
process.exit(0);
