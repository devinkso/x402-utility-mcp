import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { Budget, atomicToUsd, usdToAtomic } from "./budget.js";

const BASE_MAINNET = "eip155:8453";
export const VERSION = "0.1.1";

export interface Settings {
  apiUrl: string;
  privateKey?: `0x${string}`;
  network: `${string}:${string}`;
  maxSpendUsd: number;
  maxPerCallUsd: number;
}

export function loadSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const key = env.X402_PRIVATE_KEY?.trim();
  if (key && !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("X402_PRIVATE_KEY must be a 0x-prefixed 64-hex-character private key");
  const num = (v: string | undefined, d: number, name: string) => {
    if (v === undefined || v === "") return d;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number`);
    return n;
  };
  return {
    apiUrl: (env.X402_API_URL || "https://x402utility.com").replace(/\/+$/, ""),
    privateKey: key as `0x${string}` | undefined,
    network: (env.X402_NETWORK || BASE_MAINNET) as `${string}:${string}`,
    maxSpendUsd: num(env.X402_MAX_SPEND_USD, 1, "X402_MAX_SPEND_USD"),
    maxPerCallUsd: num(env.X402_MAX_PER_CALL_USD, 0.05, "X402_MAX_PER_CALL_USD"),
  };
}

type ToolResult = { content: { type: "text"; text: string }[]; isError?: true };

const text = (obj: unknown, isError = false): ToolResult => ({
  content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }],
  ...(isError ? { isError: true as const } : {}),
});

/** Tool descriptions, written for the agent that picks a tool. Prices match the defaults at x402utility.com. */
export const TOOL_DESCRIPTIONS = {
  list_services:
    "Free. Lists the paid utilities with their current prices, the wallet in use and how much of this session's spending cap is left.",
  gas_prices:
    "Paid ($0.001 USDC on Base). Live gas price in gwei and latest block number for Ethereum, Base, Arbitrum, Optimism and Polygon in one call, " +
    "for picking the cheapest chain or timing a transaction.",
  domain_report:
    "Paid ($0.02 USDC on Base). One call returns a domain's trust signals: A/AAAA/MX/NS/CAA records, SPF and DMARC, registration and expiry dates, " +
    "registrar, the live TLS certificate and a short AI risk rating (low, medium or high) with flags. " +
    "Useful for vetting a link, email sender, vendor or counterparty before paying, clicking or replying. Not charged if the domain is not found.",
  translate:
    "Paid ($0.005 USDC on Base). Translates text into a target language (BCP 47 code such as en, es, ja, zh-Hans) and detects the source language. " +
    "Output is AI-generated. Not charged on errors.",
  extract_json:
    "Paid ($0.01 USDC on Base). Turns text, HTML or Markdown (invoices, receipts, emails, product or job pages) into JSON matching a JSON Schema you supply. " +
    "Output is AI-generated. Not charged if extraction fails.",
} as const;

export function createServer(settings: Settings, baseFetch: typeof fetch = fetch) {
  const budget = new Budget(usdToAtomic(settings.maxSpendUsd), usdToAtomic(settings.maxPerCallUsd));
  const account = settings.privateKey ? privateKeyToAccount(settings.privateKey) : undefined;
  const pay = account
    ? wrapFetchWithPaymentFromConfig(baseFetch, {
        schemes: [{ network: settings.network, client: new ExactEvmScheme(account) }],
        policies: [budget.policy],
        spendControls: { maxAmountPerPayment: `$${settings.maxPerCallUsd}` },
      } as Parameters<typeof wrapFetchWithPaymentFromConfig>[1])
    : undefined;

  const capNote = () =>
    `spent $${atomicToUsd(budget.spentAtomic)} of $${atomicToUsd(budget.capAtomic)} this session, max $${settings.maxPerCallUsd} per call`;

  async function paidCall(path: string, init?: RequestInit): Promise<ToolResult> {
    if (!pay) {
      return text("No wallet configured. Set X402_PRIVATE_KEY in this MCP server's environment to a wallet holding a little USDC on Base.", true);
    }
    let res: Response;
    try {
      res = await pay(`${settings.apiUrl}${path}`, init);
    } catch (err: any) {
      budget.commit(false);
      return text(`Payment not made (${capNote()}): ${err?.message ?? err}`, true);
    }
    const receipt = res.headers.get("payment-response");
    let settlement: ReturnType<typeof decodePaymentResponseHeader> | undefined;
    if (receipt) {
      try {
        settlement = decodePaymentResponseHeader(receipt);
      } catch {
        /* malformed receipt */
      }
    }
    budget.commit(settlement ? settlement.success !== false : false);
    const raw = await res.text();
    let body: unknown = raw;
    try {
      body = JSON.parse(raw);
    } catch {
      /* not JSON */
    }
    if (!res.ok) return text({ status: res.status, error: body, charged: false, note: res.status === 402 ? capNote() : undefined }, true);
    return text({
      result: body,
      payment: settlement ? { transaction: settlement.transaction, network: settlement.network, payer: settlement.payer } : undefined,
      sessionSpendUsd: atomicToUsd(budget.spentAtomic),
      sessionRemainingUsd: atomicToUsd(budget.remainingAtomic),
    });
  }

  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const server = new McpServer({ name: "x402-utility", version: VERSION });

  server.registerTool(
    "list_services",
    { title: "List services and prices", description: TOOL_DESCRIPTIONS.list_services, annotations: { readOnlyHint: true, openWorldHint: true } },
    async () => {
      try {
        const res = await baseFetch(`${settings.apiUrl}/`);
        return text({
          catalog: await res.json(),
          wallet: account?.address ?? null,
          network: settings.network,
          sessionSpendUsd: atomicToUsd(budget.spentAtomic),
          sessionCapUsd: settings.maxSpendUsd,
          maxPerCallUsd: settings.maxPerCallUsd,
        });
      } catch (err: any) {
        return text(`Could not reach ${settings.apiUrl}: ${err?.message ?? err}`, true);
      }
    },
  );

  server.registerTool(
    "gas_prices",
    { title: "Multi-chain gas prices", description: TOOL_DESCRIPTIONS.gas_prices, annotations: { readOnlyHint: true, openWorldHint: true } },
    async () => paidCall("/v1/gas"),
  );

  server.registerTool(
    "domain_report",
    {
      title: "Domain trust report",
      description: TOOL_DESCRIPTIONS.domain_report,
      inputSchema: { domain: z.string().min(1).describe("Domain name, e.g. example.com") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ domain }) => paidCall(`/v1/domain-report?domain=${encodeURIComponent(domain)}`),
  );

  server.registerTool(
    "translate",
    {
      title: "Translate text",
      description: TOOL_DESCRIPTIONS.translate,
      inputSchema: {
        text: z.string().min(1),
        targetLanguage: z.string().min(2).describe("BCP 47 language code, e.g. en"),
        sourceLanguage: z.string().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => paidCall("/v1/translate", json(args)),
  );

  server.registerTool(
    "extract_json",
    {
      title: "Extract structured JSON",
      description: TOOL_DESCRIPTIONS.extract_json,
      inputSchema: {
        content: z.string().min(1).describe("Text, HTML or Markdown to extract from"),
        schema: z.record(z.string(), z.unknown()).describe("JSON Schema the output must match"),
        instructions: z.string().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => paidCall("/v1/extract", json(args)),
  );

  return { server, budget, account };
}
