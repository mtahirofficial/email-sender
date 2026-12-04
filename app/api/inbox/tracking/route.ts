import { NextRequest } from "next/server";
import { inboxRoute } from "@/lib/inbox-route";
import { getMessageOpenCounts, InboxError } from "@/lib/inbox";

export const dynamic = "force-dynamic";

export const GET = (request: NextRequest) => inboxRoute(({ supabase, user }) => {
  const query = request.nextUrl.searchParams;
  const account = query.get("account") ?? "";
  const ids = query.getAll("id");
  if (!/^[0-9a-fA-F-]{36}$/.test(account) || ids.length > 100 || ids.some((id) => !/^[A-Za-z0-9_-]{6,64}$/.test(id))) {
    throw new InboxError("Choose a valid conversation.", 400);
  }
  return getMessageOpenCounts(supabase, user.id, account, ids);
}, request);
