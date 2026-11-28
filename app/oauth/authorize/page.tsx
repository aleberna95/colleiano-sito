import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Caricamento } from "@/components/stato";
import { ConsensoClaude } from "@/components/consenso-claude";
import { checkAuthorizeQuery, flattenQuery } from "@/lib/mcp/oauth/authorize";

const ERRORI: Record<string, string> = {
  client_not_allowed: "Questa applicazione non è autorizzata a collegarsi al gestionale.",
  invalid_redirect: "La richiesta di collegamento non è valida. Riprova da Claude.",
  bad_request: "La richiesta di collegamento non è valida. Riprova da Claude.",
};

function Errore({ codice }: { codice: string }) {
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1>Collegamento non possibile</h1>
        </CardTitle>
        <CardDescription>{ERRORI[codice] ?? ERRORI.bad_request}</CardDescription>
      </CardHeader>
    </Card>
  );
}

/** Pagina di consenso OAuth: valida la richiesta sul server, il login Firebase lo fa il browser. */
export default function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<Caricamento />}>
      <Contenuto searchParams={searchParams} />
    </Suspense>
  );
}

async function Contenuto({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = flattenQuery(await searchParams);
  const check = query ? await checkAuthorizeQuery(query) : null;

  if (!query || !check || check.kind === "page_error") {
    return <Errore codice={check && check.kind === "page_error" ? check.code : "bad_request"} />;
  }
  if (check.kind === "redirect") redirect(check.url);

  return (
    <ConsensoClaude
      query={query}
      cliente={{ nome: check.client.displayName, host: check.client.host, soloLoopback: check.client.loopbackOnly }}
    />
  );
}
