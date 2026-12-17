// Tutti i testi dei messaggi WhatsApp (SPEC 6.6). Nessuna email, nessuna notifica push.

/** Numero nel formato di wa.me: solo cifre, con prefisso internazionale (39 se manca). */
export function normalizzaTelefono(telefono: string): string {
  let n = telefono.replace(/[^\d+]/g, "");
  if (n.startsWith("+")) n = n.slice(1);
  else if (n.startsWith("00")) n = n.slice(2);
  else if (/^3\d{8,9}$/.test(n) || /^0\d{5,10}$/.test(n)) n = `39${n}`;
  return n;
}

/** Link che apre WhatsApp con il messaggio pronto. Senza telefono: si sceglie a chi mandarlo. */
export function linkWhatsApp(testo: string, telefono?: string): string {
  const destinatario = telefono ? normalizzaTelefono(telefono) : "";
  return `https://wa.me/${destinatario}?text=${encodeURIComponent(testo)}`;
}

/** In produzione sempre https://colleiano.it (apphosting.yaml), anche se si apre dall'indirizzo di App Hosting. */
function origine(): string {
  return process.env.NEXT_PUBLIC_SITO_URL ?? (typeof window === "undefined" ? "" : window.location.origin);
}

export function indirizzoGestionale(): string {
  return `${origine()}/gestione`;
}

/** Indirizzo completo di una pagina del gestionale, da mettere nei messaggi. */
export function linkPagina(percorso: string): string {
  return `${origine()}${percorso}`;
}

const conScadenza = (scadenza?: string) => (scadenza ? `\nEntro: ${scadenza}` : "");

export const testi = {
  invito: (p: { nome: string; email: string }) =>
    `Ciao ${p.nome}! Ti ho aggiunto al gestionale della festa di Colleiano.\n\n` +
    `Ti è arrivata un'email a ${p.email} con un link per scegliere la tua password ` +
    `(se non la trovi, guarda nella cartella spam).\n\n` +
    `Poi entri da qui: ${indirizzoGestionale()}`,

  aggiuntoAllaFesta: (p: { nome: string; festa: string }) =>
    `Ciao ${p.nome}! Ti ho aggiunto alla festa "${p.festa}" nel gestionale di Colleiano.\n` +
    `Entra con le tue solite credenziali: ${indirizzoGestionale()}`,

  nuovaPassword: (p: { nome: string; email: string; password: string }) =>
    `Ciao ${p.nome}! Ecco una nuova password temporanea per il gestionale di Colleiano.\n\n` +
    `Entra da qui: ${indirizzoGestionale()}\n` +
    `Email: ${p.email}\n` +
    `Password temporanea: ${p.password}\n\n` +
    `Appena entri ti chiederà di sceglierne una tua.`,

  taskAssegnato: (p: { nome: string; titolo: string; scadenza?: string; link: string }) =>
    `Ciao ${p.nome}! Ti ho dato un task nel gestionale di Colleiano:\n\n` +
    `"${p.titolo}"${conScadenza(p.scadenza)}\n\n` +
    `Lo trovi qui: ${p.link}`,

  richiestaInviata: (p: { nome: string; commissione: string; titolo: string; link: string }) =>
    `Ciao ${p.nome}! Ho fatto una richiesta alla commissione ${p.commissione}:\n\n` +
    `"${p.titolo}"\n\n` +
    `Puoi accettarla e assegnarla, oppure rifiutarla, da qui: ${p.link}`,

  richiestaAccettata: (p: { nome: string; titolo: string; responsabile: string; link: string }) =>
    `Ciao ${p.nome}! La tua richiesta "${p.titolo}" è stata accettata: se ne occupa ${p.responsabile}.\n\n` +
    `La segui da qui: ${p.link}`,

  richiestaRifiutata: (p: { nome: string; titolo: string; motivo: string; link: string }) =>
    `Ciao ${p.nome}! La tua richiesta "${p.titolo}" non è stata accettata.\n` +
    `Motivo: ${p.motivo}\n\n` +
    `Dettagli: ${p.link}`,

  condividiTask: (p: { titolo: string; commissione: string; stato: string; responsabile: string; scadenza?: string; link: string }) =>
    `${p.titolo}\n` +
    `Commissione: ${p.commissione}\n` +
    `Stato: ${p.stato}\n` +
    `Chi se ne occupa: ${p.responsabile}${conScadenza(p.scadenza)}\n\n` +
    `${p.link}`,

  spesaInviata: (p: { nome: string; descrizione: string; importo: string; link: string }) =>
    `Ciao ${p.nome}! Ho segnato una spesa da approvare:\n\n` +
    `${p.descrizione}: ${p.importo}\n\n` +
    `La trovi qui: ${p.link}`,

  spesaApprovata: (p: { nome: string; descrizione: string; importo: string; anticipata: boolean; link: string }) =>
    `Ciao ${p.nome}! La spesa "${p.descrizione}" (${p.importo}) è stata approvata.` +
    (p.anticipata ? `\nTi verrà rimborsata appena possibile.` : "") +
    `\n\n${p.link}`,

  spesaRifiutata: (p: { nome: string; descrizione: string; importo: string; motivo: string; link: string }) =>
    `Ciao ${p.nome}! La spesa "${p.descrizione}" (${p.importo}) non è stata approvata.\n` +
    `Motivo: ${p.motivo}\n\n` +
    `Puoi correggerla e rimandarla da qui: ${p.link}`,

  rimborsoFatto: (p: { nome: string; importo: string; modalita: string; spese: number }) =>
    `Ciao ${p.nome}! Ti ho rimborsato ${p.importo} (${p.modalita}) per ${p.spese === 1 ? "1 spesa" : `${p.spese} spese`} della festa. Grazie!`,

  condividiSpesa: (p: { descrizione: string; importo: string; commissione: string; stato: string; link: string }) =>
    `${p.descrizione}: ${p.importo}\n` +
    `Commissione: ${p.commissione}\n` +
    `Stato: ${p.stato}\n\n` +
    `${p.link}`,

  // Agenda interna (docs/specs/calendario-interno.md §5): si mandano al gruppo, senza destinatario.
  promemoriaAppuntamento: (p: { titolo: string; quando: string; luogo?: string; linkCall?: string; note?: string; link: string }) =>
    `Promemoria: ${p.titolo}\n` +
    `${p.quando}` +
    (p.luogo ? `\nDove: ${p.luogo}` : "") +
    (p.linkCall ? `\nCall: ${p.linkCall}` : "") +
    (p.note ? `\n\n${p.note}` : "") +
    `\n\nDettagli: ${p.link}`,

  appuntamentoAnnullato: (p: { titolo: string; quando: string }) => `Annullato: ${p.titolo} (${p.quando}).`,

  appuntamentoSpostato: (p: { titolo: string; quando: string; luogo?: string; link: string }) =>
    `Cambio di programma: ${p.titolo}\nOra è ${p.quando.charAt(0).toLowerCase() + p.quando.slice(1)}` +
    (p.luogo ? `\nDove: ${p.luogo}` : "") +
    `\n\nDettagli: ${p.link}`,

  // Verbali (docs/specs/verbali.md §4): si mandano al gruppo, senza destinatario.
  verbaleCondiviso: (p: { titolo: string; giorno: string; decisioni: string[]; puntiAperti: number; link: string }) => {
    const MAX = 10;
    const mostrate = p.decisioni.slice(0, MAX).map((d) => `• ${d}`);
    if (p.decisioni.length > MAX) mostrate.push(`…e altre ${p.decisioni.length - MAX}`);
    return (
      `📋 Verbale: ${p.titolo} (${p.giorno})\n\n` +
      (mostrate.length ? `Decisioni:\n${mostrate.join("\n")}\n\n` : "") +
      `Punti aperti: ${p.puntiAperti}\n` +
      `Leggi tutto: ${p.link}`
    );
  },
};
