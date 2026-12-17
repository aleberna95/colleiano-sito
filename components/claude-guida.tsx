"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Avviso } from "@/components/stato";
import { MCP_BASE_URL_DEFAULT, MCP_RESOURCE_PATH } from "@/lib/mcp/constants";
import type { ProfiloClaude } from "@/lib/mcp/profili";

export const INDIRIZZO_MCP = MCP_BASE_URL_DEFAULT + MCP_RESOURCE_PATH;
const COMANDO_CLAUDE_CODE = `claude mcp add --transport http colleiano ${INDIRIZZO_MCP}`;

/** Testo in un riquadro selezionabile con il pulsante per copiarlo. */
export function IndirizzoDaCopiare({ testo, etichetta }: { testo: string; etichetta: string }) {
  const [stato, setStato] = useState<"idle" | "copiato" | "errore">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copia = async () => {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(testo);
      setStato("copiato");
      timer.current = setTimeout(() => setStato("idle"), 2000);
    } catch {
      setStato("errore");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="select-all break-all rounded-md border bg-white p-3 font-mono text-base">{testo}</p>
      <Button type="button" variant="outline" onClick={copia}>
        {stato === "copiato" ? <Check aria-hidden /> : <Copy aria-hidden />}
        <span aria-live="polite">{stato === "copiato" ? "Copiato" : etichetta}</span>
      </Button>
      {stato === "errore" && <Avviso tipo="errore">Non riesco a copiare: tieni premuto sull&apos;indirizzo e scegli Copia.</Avviso>}
    </div>
  );
}

export function CardIndirizzo() {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <h2 className="font-heading text-xl text-colleiano-forest">Indirizzo del connettore</h2>
        <p>Per collegare Claude al gestionale serve questo indirizzo:</p>
        <IndirizzoDaCopiare testo={INDIRIZZO_MCP} etichetta="Copia indirizzo" />
        <p className="text-muted-foreground">Accederai con la stessa email e password del gestionale.</p>
      </CardContent>
    </Card>
  );
}

export function CosaPuoiFare({ profilo }: { profilo: ProfiloClaude }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <h2 className="font-heading text-xl text-colleiano-forest">Cosa puoi fare da Claude</h2>
        <p>
          {profilo === "completo"
            ? "Hai l'accesso completo: task, agenda, verbali, spese (anche approvazioni ed entrate) e sito pubblico."
            : "Puoi leggere, creare e assegnare task, cambiarne lo stato, accettare o rifiutare le richieste e commentare. Puoi anche consultare l'agenda e i verbali delle riunioni (gli admin li possono scrivere). Le spese e la cassa le puoi solo consultare. Per segnare o approvare spese e per il sito pubblico usa il gestionale."}
        </p>
        <p>
          Claude agisce con i tuoi permessi: non può fare niente che tu non possa fare nel gestionale. Prima di scrivere ti chiede conferma. I messaggi
          WhatsApp te li propone, non li manda mai da solo.
        </p>
      </CardContent>
    </Card>
  );
}

function Guida({ titolo, children }: { titolo: string; children: ReactNode }) {
  return (
    <details className="group rounded-lg bg-white shadow-sm ring-1 ring-colleiano-forest/10">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 p-4 font-heading text-lg font-bold text-colleiano-forest [&::-webkit-details-marker]:hidden">
        {titolo}
        <ChevronDown className="size-5 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="flex flex-col gap-3 px-4 pb-4">{children}</div>
    </details>
  );
}

const lista = "flex list-decimal flex-col gap-3 pl-6";

export function GuideCollegamento() {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-heading text-xl text-colleiano-forest">Come collegarsi</h2>
      <Guida titolo="Claude (sito, app per computer e telefono)">
        <ol className={lista}>
          <li>
            Apri <strong>claude.ai</strong> dal browser del computer ed entra con il tuo account Claude. (Il collegamento si aggiunge dal sito o dall&apos;app
            per computer; poi funziona anche sull&apos;app del telefono.)
          </li>
          <li>
            Vai in <strong>Personalizza → Connettori</strong> (in inglese <em>Customize → Connectors</em>). Link diretto:{" "}
            <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener noreferrer" className="break-all font-medium underline">
              https://claude.ai/customize/connectors
            </a>
          </li>
          <li>
            Tocca <strong>+ Aggiungi</strong> e scegli <strong>Aggiungi connettore personalizzato</strong> (<em>Add custom connector</em>).
          </li>
          <li>
            Come nome scrivi <strong>Colleiano</strong>. Come indirizzo incolla quello copiato sopra (<span className="break-all font-mono">{INDIRIZZO_MCP}</span>),
            poi <strong>Continua</strong> e <strong>Aggiungi</strong>.
          </li>
          <li>
            Tocca <strong>Collega</strong> (<em>Connect</em>): si apre la pagina di Colleiano. Entra con email e password del gestionale e conferma.
          </li>
          <li>
            In una chat nuova attiva il connettore Colleiano dal pulsante <strong>+</strong> → Connettori, e chiedi per esempio: &ldquo;Quali task ho in
            scadenza questa settimana?&rdquo;
          </li>
        </ol>
        <ul className="flex flex-col gap-2 text-muted-foreground">
          <li>Con il piano gratuito di Claude puoi aggiungere un solo connettore personalizzato.</li>
          <li>
            Se usi Claude con un account aziendale (piano Team o Enterprise), il connettore lo deve aggiungere l&apos;amministratore della tua azienda:
            chiedi a lui, o usa un account personale.
          </li>
          <li>Le voci dei menu possono cambiare leggermente con gli aggiornamenti di Claude.</li>
        </ul>
      </Guida>
      <Guida titolo="Claude Code (terminale)">
        <ol className={lista}>
          <li className="flex flex-col gap-3">
            Nel terminale lancia:
            <IndirizzoDaCopiare testo={COMANDO_CLAUDE_CODE} etichetta="Copia comando" />
          </li>
          <li>
            Apri Claude Code e scrivi <span className="font-mono">/mcp</span>, scegli <strong>colleiano</strong> e poi <strong>Authenticate</strong>: si apre il
            browser con la pagina di Colleiano. Entra con email e password del gestionale e conferma.
          </li>
          <li>Torna nel terminale: il connettore è collegato. Prova con &ldquo;Elenca i task aperti della festa&rdquo;.</li>
        </ol>
      </Guida>
    </section>
  );
}
