"use client";

import { useRouter } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { TitoloPagina } from "@/components/comuni";
import { CommissioneForm } from "@/components/commissione-form";
import { Avviso } from "@/components/stato";
import { db } from "@/lib/firebase";
import { creaCommissione } from "@/lib/scritture/commissioni";
import { useFesta } from "@/lib/festa-context";
import { puoCreareCommissione } from "@/lib/permissions";

export default function NuovaCommissionePage() {
  const { festa, festaId, commissioni, io } = useFesta();
  const router = useRouter();
  const base = `/gestione/f/${festa.slug}/commissioni`;

  if (!puoCreareCommissione(io, festa)) return <Avviso tipo="errore">Solo un admin può creare commissioni.</Avviso>;

  return (
    <>
      <TitoloPagina titolo="Nuova commissione" indietro={base} />
      <Card>
        <CardContent>
          <CommissioneForm
            etichetta="Crea la commissione"
            onSalva={async (d) => {
              const id = await creaCommissione(db, festaId, io.uid, d, Math.max(0, ...commissioni.map((c) => c.ordine)) + 1);
              router.push(`${base}/${id}`);
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
