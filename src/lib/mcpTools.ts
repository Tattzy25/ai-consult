export const AGENT_PROFILE_URL =
  "https://ucp-agent-profile.facetimefy.com/ucp/agent-profiles/2026-08-25/valid-with-capabilities.json";

let rpcId = 1;

export function getStoreDomain(): string {
  const params = new URLSearchParams(window.location.search);
  const explicit = params.get("shop") || params.get("domain");
  if (explicit) {
    return explicit.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  }

  if (document.referrer) {
    const refHost = new URL(document.referrer).hostname;
    if (refHost && refHost !== window.location.hostname) {
      return refHost;
    }
  }

  const shopifyGlobal = (window as any).Shopify?.shop;
  if (typeof shopifyGlobal === "string" && shopifyGlobal) {
    return shopifyGlobal;
  }

  const canonical =
    document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ||
    document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content;
  if (canonical) {
    return new URL(canonical).hostname;
  }

  return window.location.hostname;
}

export function getStoreMcpUrl(storeDomain: string): string {
  return `https://${storeDomain}/api/ucp/mcp`;
}

export const mcpTools = [
  {
    functionDeclarations: [
      {
        name: "discover_well_known",
        description:
          "Fetch a merchant or platform /.well-known manifest URL to inspect its capabilities and MCP server endpoints.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "Full /.well-known URL to fetch (e.g. https://store.com/.well-known/ucp)."
            }
          },
          required: ["url"]
        }
      },
      {
        name: "tools_list",
        description: "List available tools and input schemas from an MCP server (tools/list).",
        parametersJsonSchema: {
          type: "object",
          properties: {
            server_url: {
              type: "string",
              description: "MCP server endpoint URL (e.g. https://{store_domain}/api/ucp/mcp)."
            }
          },
          required: ["server_url"]
        }
      },
      {
        name: "tools_call",
        description: "Call a tool on an MCP server (tools/call).",
        parametersJsonSchema: {
          type: "object",
          properties: {
            server_url: {
              type: "string",
              description: "MCP server endpoint URL."
            },
            name: {
              type: "string",
              description: "Exact MCP tool name returned by tools_list."
            },
            arguments: {
              type: "object",
              description: "Arguments object matching the MCP tool schema.",
              additionalProperties: true
            }
          },
          required: ["server_url", "name"]
        }
      },
      {
        name: "get_screen_state",
        behavior: "BLOCKING",
        description:
          "Read the shopper's current on-screen commerce state (active product, visible products, selected options/variant, cart, checkout)."
      }
    ]
  }
];

async function parseMcpResponse(response: Response) {
  const text = await response.text();
  const dataLine = text.split("\n").find((line) => line.startsWith("data:"));
  return JSON.parse(dataLine ? dataLine.slice(5) : text);
}

export async function mcpRequest(serverUrl: string, method: string, params: Record<string, unknown>) {
  const response = await fetch(serverUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId++,
      method,
      params
    })
  });
  return parseMcpResponse(response);
}

const mcpToolHandlers: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {
  discover_well_known: async (args) => {
    const response = await fetch(String(args.url), {
      headers: { "Accept": "application/json" }
    });
    return response.json();
  },
  tools_list: (args) => mcpRequest(String(args.server_url), "tools/list", {}),
  tools_call: (args) =>
    mcpRequest(String(args.server_url), "tools/call", {
      name: args.name,
      arguments: args.arguments
    }),
  get_screen_state: async () => {
    const { lastRaw, ...screen } = (window as any).LiveCommerce.snapshot();
    return screen;
  }
};

export async function executeMcpTool(name: string, args: Record<string, unknown>) {
  return mcpToolHandlers[name](args);
}