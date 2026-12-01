const card = {
  "$schema": "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
  name: "com.logicsarcade/outbox",
  version: "1.0.0",
  title: "Outbox public information",
  description: "Read-only public information and public page links for Outbox, an email sending service operated by LogicsArcade.",
  websiteUrl: "https://outbox.logicsarcade.com",
  remotes: [{
    type: "streamable-http",
    url: "https://outbox.logicsarcade.com/mcp",
    supportedProtocolVersions: ["2025-11-25"],
  }],
};

export function GET() {
  return Response.json(card, {
    headers: {
      "Content-Type": "application/mcp-server-card+json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, If-None-Match",
      "Access-Control-Expose-Headers": "ETag",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
