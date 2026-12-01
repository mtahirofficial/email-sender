const SERVER_INFO = { name: "com.logicsarcade/outbox", version: "1.0.0" };
const TOOLS = [
  {
    name: "get_outbox_overview",
    description: "Get public information about Outbox and its supported email providers.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_outbox_pages",
    description: "List public Outbox pages, including about, contact, privacy, and terms.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

function jsonRpc(id: unknown, result: unknown) {
  return Response.json({ jsonrpc: "2.0", id, result }, {
    headers: { "MCP-Protocol-Version": "2025-11-25", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" },
  });
}

export async function POST(request: Request) {
  let body: { id?: unknown; method?: string; params?: { name?: string } };
  try {
    body = await request.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: { "Access-Control-Allow-Origin": "*" } });
  }
  if (body.method === "notifications/initialized" || body.method?.startsWith("notifications/")) {
    return new Response(null, { status: 202, headers: { "Access-Control-Allow-Origin": "*" } });
  }
  if (body.method === "initialize") {
    return jsonRpc(body.id, {
      protocolVersion: "2025-11-25",
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
      instructions: "This server only returns public Outbox information. It cannot send email or access user accounts.",
    });
  }
  if (body.method === "ping") return jsonRpc(body.id, {});
  if (body.method === "tools/list") return jsonRpc(body.id, { tools: TOOLS });
  if (body.method === "tools/call") {
    const name = body.params?.name;
    const base = "https://outbox.logicsarcade.com";
    const value = name === "get_outbox_overview"
      ? "Outbox is an email sending service operated by LogicsArcade. It connects Gmail, Outlook, or SMTP and sends individual messages from the user's own address. Provider sending limits apply."
      : name === "list_outbox_pages"
        ? `Home: ${base}/\nAbout: ${base}/about\nContact: ${base}/contact\nBlog: ${base}/blog\nPrivacy: ${base}/privacy\nTerms: ${base}/terms`
        : null;
    if (!value) {
      return jsonRpc(body.id, { isError: true, content: [{ type: "text", text: `Unknown tool: ${name ?? "(missing)"}` }] });
    }
    return jsonRpc(body.id, { content: [{ type: "text", text: value }] });
  }
  return Response.json({ jsonrpc: "2.0", id: body.id ?? null, error: { code: -32601, message: "Method not found" } }, { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version, MCP-Session-Id",
      "Access-Control-Expose-Headers": "MCP-Protocol-Version",
    },
  });
}
