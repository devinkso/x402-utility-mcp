#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, loadSettings } from "./server.js";

const settings = loadSettings();
const { server, account } = createServer(settings);
await server.connect(new StdioServerTransport());
// stdout carries the MCP protocol, so log to stderr only.
console.error(
  `x402-utility MCP ready: ${settings.apiUrl} on ${settings.network}, wallet ${account?.address ?? "(none, paid tools disabled)"}, cap $${settings.maxSpendUsd} per session`,
);
