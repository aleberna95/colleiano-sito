import { handleTokenRequest } from "@/lib/mcp/oauth/token-endpoint";
import { oauthHeaders, readForm } from "@/lib/mcp/oauth/http";

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: oauthHeaders() });
}

/** Token endpoint: code + PKCE e refresh rotante. Client pubblici, form-urlencoded. */
export async function POST(req: Request): Promise<Response> {
  const body = await readForm(req);
  if (!body) {
    return Response.json(
      { error: "invalid_request", error_description: "use application/x-www-form-urlencoded" },
      { status: 415, headers: oauthHeaders() },
    );
  }
  const { status, body: out } = await handleTokenRequest(body);
  return Response.json(out, { status, headers: oauthHeaders() });
}
