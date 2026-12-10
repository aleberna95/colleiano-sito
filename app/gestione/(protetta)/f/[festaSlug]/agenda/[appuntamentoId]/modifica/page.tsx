"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppuntamentoFormView } from "@/components/appuntamento-form";
import { TitoloPagina } from "@/components/comuni";
import { Avviso, Caricamento } from "@/components/stato";
import { useAppuntamento } from "@/lib/data/appuntamenti";
import { useFesta } from "@/lib/festa-context";
import { puoGestireAppuntamenti } from "@/lib/permissions";

export default function ModificaAppuntamentoPage() {
  return (
    <Suspense fallback={<Caricamento />}>
      <Modifica />
    </Suspense>
  );
}

function Modifica() {
  const { appuntamentoId } = useParams<{ appuntamentoId: string }>();
  const { festa, festaId, io } = useFesta();
  const stato = useAppuntamento(festaId, appuntamentoId);
  // Il controllo si fa all'apertura: se il ruolo si perde dopo, il salvataggio lo rifiutano le regole.
  const [consentito] = useState(() => puoGestireAppuntamenti(io, festa));
  const agenda = `/gestione/f/${festa.slug}/agenda`;

  if (!consentito) {
    return (
      <>
        <TitoloPagina titolo="Modifica appuntamento" indietro={agenda} />
        <Avviso tipo="errore">
          Solo gli admin della festa possono gestire l&apos;agenda.{" "}
          <Link href={agenda} className="underline">
            Torna all&apos;agenda
          </Link>
        </Avviso>
      </>
    );
  }
  if (stato.stato === "caricamento") return <Caricamento />;
  if (stato.stato === "errore") return <Avviso tipo="errore">Non riesco a caricare l&apos;appuntamento. Controlla la connessione e riprova.</Avviso>;
  if (!stato.dati) {
    return (
      <>
        <TitoloPagina titolo="Modifica appuntamento" indietro={agenda} />
        <Avviso tipo="errore">Questo appuntamento non esiste più.</Avviso>
      </>
    );
  }
  return (
    <>
      <TitoloPagina titolo="Modifica appuntamento" indietro={`${agenda}/${stato.dati.id}`} />
      <AppuntamentoFormView esistente={stato.dati} />
    </>
  );
}
