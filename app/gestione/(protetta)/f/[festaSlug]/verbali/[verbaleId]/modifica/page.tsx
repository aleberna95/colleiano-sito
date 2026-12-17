"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { TitoloPagina } from "@/components/comuni";
import { VerbaleFormView } from "@/components/verbale-form";
import { Avviso, Caricamento } from "@/components/stato";
import { useVerbale } from "@/lib/data/verbali";
import { useFesta } from "@/lib/festa-context";
import { puoGestireVerbali } from "@/lib/permissions";

export default function ModificaVerbalePage() {
  return (
    <Suspense fallback={<Caricamento />}>
      <Modifica />
    </Suspense>
  );
}

function Modifica() {
  const { verbaleId } = useParams<{ verbaleId: string }>();
  const { festa, festaId, io } = useFesta();
  const stato = useVerbale(festaId, verbaleId);
  // Il controllo si fa all'apertura: se il ruolo si perde dopo, il salvataggio lo rifiutano le regole.
  const [consentito] = useState(() => puoGestireVerbali(io, festa));
  const elenco = `/gestione/f/${festa.slug}/verbali`;

  if (!consentito) {
    return (
      <>
        <TitoloPagina titolo="Modifica verbale" indietro={elenco} />
        <Avviso tipo="errore">
          Solo gli admin della festa possono scrivere i verbali.{" "}
          <Link href={elenco} className="underline">
            Torna ai verbali
          </Link>
        </Avviso>
      </>
    );
  }
  if (stato.stato === "caricamento") return <Caricamento />;
  if (stato.stato === "errore") return <Avviso tipo="errore">Non riesco a caricare il verbale. Controlla la connessione e riprova.</Avviso>;
  if (!stato.dati) {
    return (
      <>
        <TitoloPagina titolo="Modifica verbale" indietro={elenco} />
        <Avviso tipo="errore">Questo verbale non c&apos;è più.</Avviso>
      </>
    );
  }
  return (
    <>
      <TitoloPagina titolo="Modifica verbale" indietro={`${elenco}/${stato.dati.id}`} />
      <VerbaleFormView esistente={stato.dati} />
    </>
  );
}
