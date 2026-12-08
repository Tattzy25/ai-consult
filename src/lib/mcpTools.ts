export const MCP_SERVER_URL = "https://mcp-agents.tattty.com/mcp";
export const AGENT_PROFILE_URL =
  "https://ucp-agent-profile.facetimefy.com/ucp/agent-profiles/2026-08-25/valid-with-capabilities.json";

let rpcId = 1;

export const mcpTools = [
  {
    functionDeclarations: [
      {
        name: "discover_well_known",
        description: "Fetch a merchant or platform /.well-known manifest URL to inspect its capabilities and MCP server endpoints.",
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
              description: "MCP server endpoint URL."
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
        description: "Read the shopper's current on-screen commerce state (active product, selected options/variant, page, cart, checkout)."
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
      "Accept": "application/json, text/event-stream",
      "UCP-Agent": `profile="${AGENT_PROFILE_URL}"`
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
  get_screen_state: async () => (window as any).LiveCommerce?.snapshot()
};

export async function executeMcpTool(name: string, args: Record<string, unknown>) {
  return mcpToolHandlers[name](args);
}