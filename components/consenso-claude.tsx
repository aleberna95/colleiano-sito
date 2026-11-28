"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { Check, LogIn, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Campo } from "@/components/campo";
import { Avviso, Caricamento } from "@/components/stato";
import { auth, db } from "@/lib/firebase";
import { messaggioErrore } from "@/lib/auth-errors";

type Cliente = { nome: string; host: string; soloLoopback: boolean };
type Utente = { user: User; nome: string };

/**
 * Consenso al collegamento di Claude. Il login è lato client (come in Zero Garage): se la persona è già dentro al gestionale
 * (stessa origine) basta un tocco, altrimenti email e password. La decisione la valida il server con l'ID token.
 */
export function ConsensoClaude({ query, cliente }: { query: Record<string, string>; cliente: Cliente }) {
  const [utente, setUtente] = useState<Utente | null | undefined>(undefined); // undefined = sto controllando
  const [errore, setErrore] = useState<string>();
  const [inCorso, setInCorso] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  useEffect(
    () =>
      onAuthStateChanged(auth, async (user) => {
        if (!user) return setUtente(null);
        const profilo = await getDoc(doc(db, "users", user.uid)).catch(() => null);
        setUtente({ user, nome: (profilo?.get("nomeVisualizzato") as string | undefined) ?? user.email ?? "te" });
      }),
    [],
  );

  async function accedi(e: React.FormEvent) {
    e.preventDefault();
    setErrore(undefined);
    setInCorso(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      setErrore(messaggioErrore(err));
    } finally {
      setInCorso(false);
    }
  }

  async function decidi(azione: "consenti" | "annulla") {
    setErrore(undefined);
    setInCorso(true);
    try {
      const idToken = azione === "consenti" && utente ? await utente.user.getIdToken(true) : undefined;
      const res = await fetch("/oauth/authorize/decisione", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, azione, idToken }),
      });
      const json = (await res.json().catch(() => ({}))) as { redirect?: string; errore?: string };
      if (res.ok && json.redirect) {
        window.location.assign(json.redirect);
        return; // la pagina cambia: i pulsanti restano fermi
      }
      setErrore(json.errore ?? "Qualcosa è andato storto. Riprova.");
    } catch {
      setErrore("Non riesco a collegarmi. Controlla la connessione e riprova.");
    }
    setInCorso(false);
  }

  if (utente === undefined) return <Caricamento />;

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1>Collega {cliente.nome}</h1>
        </CardTitle>
        <CardDescription>
          <strong>{cliente.nome}</strong> vuole usare il gestionale di Colleiano con il tuo account. Potrà vedere e fare{" "}
          <strong>solo quello che puoi fare tu</strong> nell&apos;app.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {cliente.soloLoopback && (
          <p className="rounded-md bg-muted p-3">
            La richiesta arriva da <strong>Claude Code</strong> sul tuo computer. Vai avanti solo se l&apos;hai avviata tu adesso.
          </p>
        )}

        {utente ? (
          <>
            <p>
              Entri come <strong>{utente.nome}</strong>.{" "}
              <button type="button" className="min-h-12 underline" onClick={() => void signOut(auth)}>
                Non sei tu? Esci
              </button>
            </p>
            {errore && <Avviso tipo="errore">{errore}</Avviso>}
            <Button size="lg" disabled={inCorso} onClick={() => decidi("consenti")}>
              <Check aria-hidden />
              Consenti
            </Button>
            <Button size="lg" variant="outline" disabled={inCorso} onClick={() => decidi("annulla")}>
              <X aria-hidden />
              Annulla
            </Button>
          </>
        ) : (
          <form onSubmit={accedi} className="flex flex-col gap-4" noValidate>
            <p>Per continuare entra con la tua email e la tua password del gestionale.</p>
            <Campo id="oauth-email" label="Email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Campo id="oauth-password" label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {errore && <Avviso tipo="errore">{errore}</Avviso>}
            <Button type="submit" size="lg" disabled={inCorso || !email || !password}>
              <LogIn aria-hidden />
              {inCorso ? "Accesso in corso..." : "Entra"}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={inCorso} onClick={() => decidi("annulla")}>
              <X aria-hidden />
              Annulla
            </Button>
            <p className="text-muted-foreground">
              Hai dimenticato la password? Usa il link nella <Link href="/gestione/login" className="underline">pagina di accesso del gestionale</Link>.
            </p>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
