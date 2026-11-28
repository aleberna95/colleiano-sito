import { connection } from "next/server";
import { BASE_URL } from "@/lib/mcp/config";
import { authorizationServerMetadata } from "@/lib/mcp/urls";

/** RFC 8414: metadati dell'authorization server. */
export async function GET(): Promise<Response> {
  await connection(); // sempre a richiesta: l'origine arriva dall'ambiente
  return Response.json(authorizationServerMetadata(BASE_URL), {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
