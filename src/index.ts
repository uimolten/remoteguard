#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runCli } from "./cli.js";
import { createServer, VERSION } from "./server.js";

const args = process.argv.slice(2);
if (args.length > 0) {
  const code = runCli(args, { out: (s) => process.stdout.write(s + "\n"), err: (s) => process.stderr.write(s + "\n"), stdin: () => readFileSync(0, "utf8") }, VERSION);
  process.exitCode = code;
} else {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  console.error("RemoteGuard MCP server running on stdio");
}
