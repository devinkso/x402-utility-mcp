<img src="https://raw.githubusercontent.com/devinkso/x402-utility-mcp/main/assets/logo.png" alt="x402 Utility logo" width="96" align="right">

# x402 utility MCP server

Lets Claude (Desktop, Code), Cursor and any other MCP client use the x402 utility API. Each paid tool call is paid in USDC on Base from the user's own wallet, with a spending cap.

| Tool | Price | What it does |
| --- | --- | --- |
| `list_services` | free | Prices, the wallet in use, and how much of the cap is left |
| `gas_prices` | $0.001 | Gas price and block number for Ethereum, Base, Arbitrum, Optimism, Polygon |
| `translate` | $0.005 | Translate text, detect the source language |
| `extract_json` | $0.01 | Pull JSON matching your JSON Schema out of text, HTML or Markdown |
| `domain_report` | $0.01 | One-call domain trust check: DNS, SPF/DMARC, registration and expiry dates, TLS certificate and an AI risk rating, for vetting a link, sender or vendor |

Calls that fail are not charged. AI outputs carry a notice that they may contain mistakes.

## Settings (environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `X402_PRIVATE_KEY` | none | Key of a wallet holding a little USDC on Base. Use a separate small wallet, never your main one. Without it only `list_services` works. |
| `X402_MAX_SPEND_USD` | `1` | Most this server will spend before it is restarted |
| `X402_MAX_PER_CALL_USD` | `0.05` | Most it will pay for any single call |
| `X402_API_URL` | `https://x402utility.com` | The API address |
| `X402_NETWORK` | `eip155:8453` (Base) | Use `eip155:84532` for the Base Sepolia test network |

## Add it to a client

Nothing to install: clients run it with `npx -y x402-utility-mcp` (needs Node.js 20 or newer).

Claude Desktop (`claude_desktop_config.json`) and Cursor (`~/.cursor/mcp.json`) use the same shape:

```json
{
  "mcpServers": {
    "x402-utility": {
      "command": "npx",
      "args": ["-y", "x402-utility-mcp"],
      "env": { "X402_PRIVATE_KEY": "0x...", "X402_MAX_SPEND_USD": "1" }
    }
  }
}
```

Claude Code:

```bash
claude mcp add x402-utility --env X402_PRIVATE_KEY=0x... --env X402_MAX_SPEND_USD=1 -- npx -y x402-utility-mcp
```

To run from a local copy instead: `npm ci && npm run build`, then use `node /full/path/to/dist/index.js` as the command.

## Tests

`npm test` runs the spending-cap tests and checks that every tool is registered with its description and input schema. No network or wallet needed.

## Releasing

Bump `version` in both `package.json` and `server.json`, commit, then push a tag such as `v0.1.2`. The Publish workflow tests and builds the package, publishes it to npm through npm trusted publishing (set up once on npmjs.com under the package's Settings > Trusted publishing; no token needed) and publishes `server.json` to the official MCP Registry as `io.github.devinkso/x402-utility-mcp`. If a step fails, open Actions > Publish > Run workflow on `main` to finish it; a version already on npm is skipped.

## License

MIT
