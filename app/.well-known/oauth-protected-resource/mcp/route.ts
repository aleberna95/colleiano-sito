import { connection } from "next/server";
import { BASE_URL } from "@/lib/mcp/config";
import { protectedResourceMetadata } from "@/lib/mcp/urls";

/** RFC 9728: metadati della risorsa protetta (/mcp). */
export async function GET(): Promise<Response> {
  await connection(); // sempre a richiesta: l'origine arriva dall'ambiente
  return Response.json(protectedResourceMetadata(BASE_URL), {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
