// Prints the body of a GitHub contents-API PUT that publishes one file, for
// `| gh api -X PUT <path> --input -` (dev-process-artifacts.md, "Republishing one file").
// Usage: node contents-api-body.mjs <file> <commit message> [sha]
// The sha is the one that GitHub has for the file at that path now. Give it to overwrite the file;
// leave it out, or give an empty string, to create it.
import fs from "node:fs";
import { isMain } from "./is-main.mjs";

export function contentsApiBody(content, message, sha) {
  const body = { message, content: Buffer.from(content).toString("base64") };
  if (sha) body.sha = sha;
  return body;
}

if (isMain(import.meta.url)) {
  const [file, message, sha] = process.argv.slice(2);
  if (!file || !message) {
    console.error("usage: node contents-api-body.mjs <file> <commit message> [sha]");
    process.exit(1);
  }
  process.stdout.write(JSON.stringify(contentsApiBody(fs.readFileSync(file), message, sha)));
}
