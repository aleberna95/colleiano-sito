"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { BottoneWhatsApp, ConfermaAzione, Etichetta, StatoVuoto } from "@/components/comuni";
import { Avviso, Caricamento } from "@/components/stato";
import { ListaTask } from "@/components/task-riga";
import { eliminaVerbale, useTasksDelVerbale, useVerbale, type VerbaleConId } from "@/lib/data/verbali";
import { useFesta } from "@/lib/festa-context";
import { formatData } from "@/lib/format";
import { puoGestireVerbali } from "@/lib/permissions";
import { bloccaMinuta, datiCondivisione } from "@/lib/verbali";
import { linkPagina, testi } from "@/lib/whatsapp";

export default function VerbalePage() {
  return (
    <Suspense fallback={<Caricamento />}>
      <Dettaglio />
    </Suspense>
  );
}

function Dettaglio() {
  const { verbaleId } = useParams<{ verbaleId: string }>();
  const { festa, festaId } = useFesta();
  const stato = useVerbale(festaId, verbaleId);
  const indietro = `/gestione/f/${festa.slug}/verbali`;

  const Indietro = (
    <Link href={indietro} className="inline-flex min-h-12 items-center gap-2 self-start text-colleiano-forest underline-offset-4 hover:underline">
      <ArrowLeft className="size-5" aria-hidden />
      Indietro
    </Link>
  );

  if (stato.stato === "caricamento") return <Caricamento />;
  if (stato.stato === "errore") {
    return (
      <>
        {Indietro}
        <Avviso tipo="errore">Non riesco a caricare il verbale. Controlla la connessione e riprova.</Avviso>
      </>
    );
  }
  if (!stato.dati) {
    return (
      <>
        {Indietro}
        <StatoVuoto titolo="Questo verbale non c'è più">
          <Link href={indietro} className="underline">
            Torna ai verbali
          </Link>
        </StatoVuoto>
      </>
    );
  }
  return (
    <>
      {Indietro}
      <Verbale v={stato.dati} />
    </>
  );
}

function Verbale({ v }: { v: VerbaleConId }) {
  const { festa, festaId, commissioni, membri, io } = useFesta();
  const tasks = useTasksDelVerbale(festaId, v.id);
  const router = useRouter();
  const [errore, setErrore] = useState<string>();
  const [inCorso, setInCorso] = useState(false);
  const base = `/gestione/f/${festa.slug}`;
  const puoGestire = puoGestireVerbali(io, festa);
  const comm = commissioni.find((c) => c.id === v.commissioneId);
  const presenti = [
    ...v.presentiUids.map((uid) => membri.find((m) => m.uid === uid)?.nomeVisualizzato ?? "Ex membro"),
    ...(v.altriPresenti ? [v.altriPresenti] : []),
  ];
  const minuta = bloccaMinuta(v.testo);
  const fatte = tasks.stato === "ok" ? tasks.dati.filter((t) => t.stato === "fatto").length : 0;

  async function elimina() {
    setInCorso(true);
    setErrore(undefined);
    try {
      await eliminaVerbale(festaId, v.id, io.uid);
      router.push(`${base}/verbali`);
    } catch (e) {
      setErrore(
        (e as { code?: string })?.code === "permission-denied"
          ? "Non hai il permesso di eliminare verbali in questa festa."
          : "Non sono riuscito a eliminare il verbale. Controlla la connessione e riprova.",
      );
      setInCorso(false);
    }
  }

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl">{v.titolo}</h1>
        <p className="text-lg first-letter:uppercase">{formatData(v.giorno)}</p>
        <div>
          <Etichetta colore={comm?.colore}>{comm ? comm.nome : "Tutto il comitato"}</Etichetta>
        </div>
        {presenti.length > 0 && (
          <p>
            <span className="text-muted-foreground">Presenti: </span>
            {presenti.join(", ")}
          </p>
        )}
        {v.appuntamentoId && (
          <Link href={`${base}/agenda/${v.appuntamentoId}`} className="inline-flex min-h-12 items-center gap-2 self-start text-colleiano-forest underline underline-offset-4">
            <CalendarDays className="size-5" aria-hidden />
            Riunione in agenda
          </Link>
        )}
      </header>

      {v.decisioni.length > 0 && (
        <section aria-labelledby="titolo-decisioni" className="flex flex-col gap-3 rounded-lg border-2 border-colleiano-forest bg-white p-4">
          <h2 id="titolo-decisioni" className="text-xl">
            Decisioni
          </h2>
          <ul className="flex list-disc flex-col gap-2 pl-6">
            {v.decisioni.map((d) => (
              <li key={d.id}>{d.testo}</li>
            ))}
          </ul>
        </section>
      )}

      {v.puntiAperti.length > 0 && (
        <section aria-labelledby="titolo-punti" className="flex flex-col gap-3">
          <h2 id="titolo-punti" className="text-xl">
            Punti aperti
          </h2>
          <ul className="flex list-disc flex-col gap-2 pl-6">
            {v.puntiAperti.map((p) => (
              <li key={p.id}>{p.testo}</li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="titolo-task" className="flex flex-col gap-3">
        <h2 id="titolo-task" className="text-xl">
          Task nate da questa riunione
        </h2>
        {tasks.stato === "caricamento" && <Caricamento />}
        {tasks.stato === "errore" && <Avviso tipo="errore">Non riesco a caricare le task collegate.</Avviso>}
        {tasks.stato === "ok" && (
          <>
            {tasks.dati.length > 0 ? (
              <>
                <p className="text-muted-foreground">
                  {tasks.dati.length === 1 ? "1 task" : `${tasks.dati.length} task`} · {fatte === 1 ? "1 fatta" : `${fatte} fatte`}
                </p>
                <ListaTask tasks={tasks.dati} />
              </>
            ) : (
              <p className="text-muted-foreground">Nessuna task collegata.</p>
            )}
          </>
        )}
        {puoGestire && (
          <Button asChild variant="outline" size="lg">
            <Link href={`${base}/task/nuovo?verbale=${v.id}`}>
              <Plus aria-hidden />
              Nuovo task da questo verbale
            </Link>
          </Button>
        )}
      </section>

      {minuta.length > 0 && (
        <section aria-labelledby="titolo-minuta" className="flex flex-col gap-3">
          <h2 id="titolo-minuta" className="text-xl">
            Minuta
          </h2>
          <Card>
            <CardContent className="flex flex-col gap-3 break-words">
              {minuta.map((b, i) =>
                b.tipo === "elenco" ? (
                  <ul key={i} className="flex list-disc flex-col gap-1 pl-6">
                    {b.voci.map((voce, j) => (
                      <li key={j} className="whitespace-pre-wrap">
                        {voce}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p key={i} className="whitespace-pre-wrap">
                    {b.testo}
                  </p>
                ),
              )}
            </CardContent>
          </Card>
        </section>
      )}

      {errore && <Avviso tipo="errore">{errore}</Avviso>}

      {puoGestire && (
        <div className="flex flex-col gap-3">
          <Button asChild variant="outline" size="lg">
            <Link href={`${base}/verbali/${v.id}/modifica`}>
              <Pencil aria-hidden />
              Modifica
            </Link>
          </Button>
          <BottoneWhatsApp testo={testi.verbaleCondiviso(datiCondivisione(v, linkPagina(`${base}/verbali/${v.id}`)))}>Condividi nel gruppo</BottoneWhatsApp>
          <ConfermaAzione
            etichetta="Elimina verbale"
            domanda="Il verbale sparisce dall'elenco. Le task collegate restano."
            conferma="Sì, elimina"
            icona={<Trash2 aria-hidden />}
            disabled={inCorso}
            onConferma={elimina}
          />
        </div>
      )}
    </>
  );
}
