"use client";

import { useEffect } from "react";

type WebMcpContext = {
  registerTool: (
    tool: {
      name: string;
      description: string;
      inputSchema: { type: "object"; properties: Record<string, never> };
      annotations: { readOnlyHint: true };
      execute: () => string;
    },
    options?: { signal?: AbortSignal },
  ) => Promise<unknown> | unknown;
};

export default function WebMcpRegistration() {
  useEffect(() => {
    const context = (document as Document & { modelContext?: WebMcpContext }).modelContext;
    if (!context?.registerTool) return;

    const controller = new AbortController();
    const registration = context.registerTool({
      name: "get_outbox_overview",
      description: "Get a concise overview of Outbox and its supported email providers.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: () => "Outbox is an email sending service operated by LogicsArcade. Connect Gmail, Outlook, or SMTP to send individual emails from your own address. Provider sending limits apply.",
    }, { signal: controller.signal });
    void Promise.resolve(registration).catch(() => {
      // WebMCP is optional; disabled browser implementations should not affect the page.
    });

    return () => controller.abort();
  }, []);

  return null;
}
