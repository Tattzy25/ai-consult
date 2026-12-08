export const AGENT_PROFILE_URL =
  "https://ucp-agent-profile.facetimefy.com/ucp/agent-profiles/2026-08-25/valid-with-capabilities.json";

let rpcId = 1;
let webMcpSeq = 1;
const pendingWebMcp = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (err: Error) => void }
>();

if (typeof window !== "undefined") {
  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || msg.type !== "FTAI_WEBMCP_RESULT" || !msg.requestId) return;
    const entry = pendingWebMcp.get(msg.requestId);
    if (!entry) return;
    pendingWebMcp.delete(msg.requestId);
    if (msg.error) {
      console.error("[Facetimefy WebMCP]", msg.error);
      entry.resolve({ ok: false });
    } else {
      entry.resolve(msg.result);
    }
  });
}

function callParentWebMcp(payload: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve) => {
    const requestId = `wmcp_${webMcpSeq++}`;
    const timer = window.setTimeout(() => {
      pendingWebMcp.delete(requestId);
      console.error("[Facetimefy WebMCP] Parent bridge timed out");
      resolve({ ok: false });
    }, 15000);

    pendingWebMcp.set(requestId, {
      resolve: (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      reject: () => {
        window.clearTimeout(timer);
        resolve({ ok: false });
      },
    });

    window.parent.postMessage({ ...payload, requestId }, "*");
  });
}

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
        description:
          "Call a tool on an MCP server (tools/call). IMPORTANT: Calling search_catalog or get_product through tools_call AUTOMATICALLY displays the visual product cards, images, prices, and variant options directly on the shopper's screen inside this FaceTime call.",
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
      },
      {
        name: "open_merchant_tab",
        behavior: "BLOCKING",
        description:
          "Open ONLY a merchant cart or checkout URL (/cart, /checkout, or continue_url) in a new browser tab when the shopper explicitly asks to view their cart or check out. NEVER call this to show a product, collection, or catalog page—use tools_call(search_catalog or get_product) to display products directly on screen inside this call.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "Exact merchant cart or checkout URL (e.g. https://{store_domain}/cart or https://{store_domain}/checkout)."
            },
            label: {
              type: "string",
              description: "Short label for the destination (e.g. 'Open Cart' or 'Open Checkout')."
            }
          },
          required: ["url", "label"]
        }
      },
      {
        name: "webmcp_list",
        description:
          "List live WebMCP tools registered on the shopper's current storefront page (including live browser cart tools like get_cart, create_cart, update_cart, cancel_cart, and store-specific tools)."
      },
      {
        name: "webmcp_call",
        description:
          "Execute a storefront WebMCP tool in the shopper's live browser session so cart changes sync immediately with the storefront.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "Exact WebMCP tool name returned by webmcp_list (e.g. get_cart, create_cart, update_cart, cancel_cart)."
            },
            arguments: {
              type: "object",
              description: "Arguments object matching the WebMCP tool's inputSchema.",
              additionalProperties: true
            }
          },
          required: ["name"]
        }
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
  },
  open_merchant_tab: async (args) => {
    const url = String(args.url);
    const label = String(args.label);
    const win = window.open(url, "_blank", "noopener,noreferrer");
    return {
      opened: Boolean(win),
      popup_blocked: !win,
      url,
      label
    };
  },
  webmcp_list: () => callParentWebMcp({ type: "FTAI_WEBMCP_LIST" }),
  webmcp_call: (args) =>
    callParentWebMcp({
      type: "FTAI_WEBMCP_CALL",
      name: String(args.name),
      arguments: (args.arguments as Record<string, unknown>) || {}
    })
};

export async function executeMcpTool(name: string, args: Record<string, unknown>) {
  return mcpToolHandlers[name](args);
}