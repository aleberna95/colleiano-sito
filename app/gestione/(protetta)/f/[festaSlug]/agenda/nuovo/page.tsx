"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AppuntamentoFormView } from "@/components/appuntamento-form";
import { TitoloPagina } from "@/components/comuni";
import { Avviso, Caricamento } from "@/components/stato";
import { useFesta } from "@/lib/festa-context";
import { puoGestireAppuntamenti } from "@/lib/permissions";

export default function NuovoAppuntamentoPage() {
  return (
    <Suspense fallback={<Caricamento />}>
      <Nuovo />
    </Suspense>
  );
}

function Nuovo() {
  const { festa, io } = useFesta();
  const params = useSearchParams();
  // Il controllo si fa all'apertura: se il ruolo si perde dopo, il salvataggio lo rifiutano le regole.
  const [consentito] = useState(() => puoGestireAppuntamenti(io, festa));
  const indietro = `/gestione/f/${festa.slug}/agenda`;

  return (
    <>
      <TitoloPagina titolo="Nuovo appuntamento" indietro={indietro} />
      {consentito ? (
        <AppuntamentoFormView iniziali={{ taskId: params.get("taskId") ?? undefined, commissioneId: params.get("commissioneId") ?? undefined }} />
      ) : (
        <Avviso tipo="errore">
          Solo gli admin della festa possono gestire l&apos;agenda.{" "}
          <Link href={indietro} className="underline">
            Torna all&apos;agenda
          </Link>
        </Avviso>
      )}
    </>
  );
}
