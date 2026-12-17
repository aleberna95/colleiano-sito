"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { TitoloPagina } from "@/components/comuni";
import { VerbaleFormView } from "@/components/verbale-form";
import { Avviso, Caricamento } from "@/components/stato";
import { useFesta } from "@/lib/festa-context";
import { puoGestireVerbali } from "@/lib/permissions";

export default function NuovoVerbalePage() {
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
  const [consentito] = useState(() => puoGestireVerbali(io, festa));
  const indietro = `/gestione/f/${festa.slug}/verbali`;

  return (
    <>
      <TitoloPagina titolo="Nuovo verbale" indietro={indietro} />
      {consentito ? (
        <VerbaleFormView iniziali={{ appuntamentoId: params.get("appuntamento") ?? undefined }} />
      ) : (
        <Avviso tipo="errore">
          Solo gli admin della festa possono scrivere i verbali.{" "}
          <Link href={indietro} className="underline">
            Torna ai verbali
          </Link>
        </Avviso>
      )}
    </>
  );
}
