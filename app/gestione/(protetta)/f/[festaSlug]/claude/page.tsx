"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { Link2Off } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { ConfermaAzione, TitoloPagina } from "@/components/comuni";
import { Avviso, Caricamento } from "@/components/stato";
import { CardIndirizzo, CosaPuoiFare, GuideCollegamento } from "@/components/claude-guida";
import { accessoDa, profiloDa } from "@/lib/mcp/profili";
import { isAdmin } from "@/lib/permissions";
import { useUtente } from "@/lib/auth-context";
import { useFesta } from "@/lib/festa-context";
import { formatQuando } from "@/lib/format";

type Collegamento = { id: string; clientName: string; clientHost: string; createdAt: string; lastUsedAt: string; persona?: string };
type Elenco = { miei: Collegamento[]; tutti?: Collegamento[] };

export default function CollegamentiClaudePage() {
  return (
    <Suspense fallback={<Caricamento />}>
      <Collegamenti />
    </Suspense>
  );
}

function Collegamenti() {
  const { festa, io } = useFesta();
  const { user, profilo, superadmin } = useUtente();
  const [elenco, setElenco] = useState<Elenco>();
  const [errore, setErrore] = useState<string>();

  const chiama = useCallback(
    async (metodo: "GET" | "POST", body?: unknown) => {
      const res = await fetch("/api/mcp/collegamenti", {
        method: metodo,
        headers: { Authorization: `Bearer ${await user.getIdToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    [user],
  );

  // `versione` cambia dopo uno scollegamento: l'elenco si ricarica.
  const [versione, setVersione] = useState(0);
  const accesso = !!profilo && accessoDa({ ...profilo, superadmin }, isAdmin(io));

  useEffect(() => {
    if (!accesso) return;
    let attivo = true;
    chiama("GET")
      .then((dati: Elenco) => {
        if (!attivo) return;
        setElenco(dati);
        setErrore(undefined);
      })
      .catch(() => attivo && setErrore("Non riesco a caricare i collegamenti. Controlla la connessione e riprova."));
    return () => {
      attivo = false;
    };
  }, [chiama, accesso, versione]);

  const scollega = async (id: string) => {
    try {
      await chiama("POST", { grantId: id });
      setVersione((v) => v + 1);
    } catch {
      setErrore("Non sono riuscito a scollegare. Riprova.");
    }
  };

  const riga = (c: Collegamento) => (
    <li key={c.id} className="flex flex-col gap-3 py-4">
      <div>
        <p className="font-medium">
          {c.clientName}
          {c.persona ? ` · ${c.persona}` : ""}
        </p>
        <p className="text-muted-foreground">
          Collegato il {c.createdAt ? formatQuando(new Date(c.createdAt)) : "?"}
          {c.lastUsedAt ? ` · ultimo uso il ${formatQuando(new Date(c.lastUsedAt))}` : ""}
        </p>
      </div>
      <ConfermaAzione
        etichetta="Scollega"
        domanda={c.persona ? `Scollegare Claude di ${c.persona}?` : "Vuoi scollegare Claude?"}
        conferma="Sì, scollega"
        icona={<Link2Off aria-hidden />}
        onConferma={() => scollega(c.id)}
      />
    </li>
  );

  return (
    <>
      <TitoloPagina titolo="Collegamenti a Claude" indietro={`/gestione/f/${festa.slug}/altro`} />
      {!profilo || !accesso ? (
        <Avviso tipo="errore">Claude è disponibile per gli admin della festa. Se ti serve, chiedi a chi gestisce il gestionale.</Avviso>
      ) : (
        <>
          <CardIndirizzo />
          <CosaPuoiFare profilo={profiloDa({ profiloClaude: profilo.profiloClaude, superadmin })} />
          <GuideCollegamento />
          <h2 className="font-heading text-xl text-colleiano-forest">I tuoi collegamenti</h2>
          {errore && <Avviso tipo="errore">{errore}</Avviso>}
          {!elenco && !errore && <Caricamento />}
          {elenco && (
            <Card>
              <CardContent>
                {elenco.miei.length ? (
                  <ul className="divide-y">{elenco.miei.map(riga)}</ul>
                ) : (
                  <p>Nessun collegamento ancora. Segui una delle guide qui sopra.</p>
                )}
              </CardContent>
            </Card>
          )}
          {elenco?.tutti && elenco.tutti.length > 0 && (
            <>
              <h2 className="font-heading text-xl text-colleiano-forest">Collegamenti delle altre persone</h2>
              <Card>
                <CardContent>
                  <ul className="divide-y">{elenco.tutti.map(riga)}</ul>
                </CardContent>
              </Card>
            </>
          )}
        </>
      )}
    </>
  );
}
