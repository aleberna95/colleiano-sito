import { handleRevoke } from "@/lib/mcp/oauth/token-endpoint";
import { oauthHeaders, readForm } from "@/lib/mcp/oauth/http";

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: oauthHeaders() });
}

/** Revoca RFC 7009: risponde sempre 200. */
export async function POST(req: Request): Promise<Response> {
  const body = await readForm(req);
  if (body) await handleRevoke(body);
  return new Response(null, { status: 200, headers: oauthHeaders() });
}
