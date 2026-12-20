import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { readFileSync } from "node:fs";
import { Budget, usdToAtomic, atomicToUsd } from "../src/budget.js";
import { createServer, loadSettings, TOOL_DESCRIPTIONS, VERSION } from "../src/server.js";

describe("Budget", () => {
  it("drops options over the per-call limit", () => {
    const b = new Budget(usdToAtomic(1), usdToAtomic(0.01));
    expect(b.policy(2, [{ amount: "20000" }, { amount: "5000" }])).toEqual([{ amount: "5000" }]);
  });
  it("counts spend only when settled", () => {
    const b = new Budget(usdToAtomic(0.03), usdToAtomic(0.05));
    b.policy(2, [{ amount: "20000" }]);
    b.commit(false);
    expect(b.spentAtomic).toBe(0n);
    b.policy(2, [{ amount: "20000" }]);
    b.commit(true);
    expect(atomicToUsd(b.spentAtomic)).toBe(0.02);
  });
  it("refuses a payment that would pass the session cap", () => {
    const b = new Budget(usdToAtomic(0.03), usdToAtomic(0.05));
    b.policy(2, [{ amount: "20000" }]);
    b.commit(true);
    expect(b.policy(2, [{ amount: "20000" }])).toEqual([]);
    expect(atomicToUsd(b.remainingAtomic)).toBe(0.01);
  });
});

describe("settings", () => {
  it("defaults to Base mainnet and the public API", () => {
    const s = loadSettings({} as NodeJS.ProcessEnv);
    expect(s.network).toBe("eip155:8453");
    expect(s.apiUrl).toBe("https://x402utility.com");
    expect(s.privateKey).toBeUndefined();
  });
  it("rejects a malformed private key", () => {
    expect(() => loadSettings({ X402_PRIVATE_KEY: "0x123" } as NodeJS.ProcessEnv)).toThrow(/64-hex/);
  });
});

describe("MCP tools", () => {
  async function connect() {
    const { server } = createServer(loadSettings({} as NodeJS.ProcessEnv), (async () => new Response("{}")) as typeof fetch);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1" });
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  }

  it("lists all five tools with their descriptions", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["domain_report", "extract_json", "gas_prices", "list_services", "translate"]);
    for (const t of tools) expect(t.description).toBe(TOOL_DESCRIPTIONS[t.name as keyof typeof TOOL_DESCRIPTIONS]);
    expect(tools.find((t) => t.name === "domain_report")?.inputSchema.required).toEqual(["domain"]);
  });

  it("paid tools explain how to add a wallet when none is set", async () => {
    const client = await connect();
    const r: any = await client.callTool({ name: "gas_prices", arguments: {} });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/X402_PRIVATE_KEY/);
  });
});

describe("release metadata", () => {
  it("package.json, server.json and the server agree on name and version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const srv = JSON.parse(readFileSync(new URL("../server.json", import.meta.url), "utf8"));
    expect(srv.name).toBe(pkg.mcpName);
    expect(srv.version).toBe(pkg.version);
    expect(srv.packages[0].identifier).toBe(pkg.name);
    expect(srv.packages[0].version).toBe(pkg.version);
    expect(VERSION).toBe(pkg.version);
    expect(srv.description.length).toBeLessThanOrEqual(100);
  });
});
