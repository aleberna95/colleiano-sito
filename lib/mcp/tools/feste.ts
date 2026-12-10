import { z } from "zod";
import { dataPerInput, giorniAlla } from "@/lib/format";
import { fineAppuntamento } from "@/lib/agenda";
import { leggiAppuntamenti, leggiFesteDiUtente, leggiMembri, leggiMovimenti, leggiTasks } from "@/lib/letture";
import { riepilogo } from "@/lib/spese";
import { aperto, scaduto } from "@/lib/tasks";
import { defineTool } from "./define";
import { voceAppuntamento } from "./agenda";
import { risolviFesta } from "./contesto";

const festaParam = z.string().optional().describe("Festival slug or id. Optional when the user has a single active festival.");

export const listFeste = defineTool({
  name: "list_feste",
  description:
    "List the festivals the connected user can open: id, slug, name, date (YYYY-MM-DD), state and the user's own role " +
    "(superadmin, admin or membro). Call this first when the user has more than one festival.",
  schema: z.object({}),
  async run(_input, { sessione }) {
    const feste = await leggiFesteDiUtente(sessione.db, sessione.uid, sessione.superadmin);
    return Promise.all(
      feste.map(async (f) => {
        const mio = (await leggiMembri(sessione.db, f.id)).find((m) => m.uid === sessione.uid && m.attivo);
        return {
          id: f.id,
          slug: f.slug,
          nome: f.nome,
          data: f.dataFesta ? dataPerInput(f.dataFesta) : null,
          stato: f.stato,
          ruolo: sessione.superadmin ? "superadmin" : (mio?.ruoloFesta ?? "membro"),
        };
      }),
    );
  },
});

export const getFestaOverview = defineTool({
  name: "get_festa_overview",
  description:
    "Overview of a festival: date and days to go; for each committee the open, overdue, blocked, unassigned tasks and pending requests; " +
    "expenses waiting for approval; budget, approved spending, income and balance; the next 3 internal agenda appointments.",
  schema: z.object({ festa: festaParam }),
  async run({ festa }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const [tasks, movimenti, appuntamenti] = await Promise.all([
      leggiTasks(sessione.db, c.festa.id),
      leggiMovimenti(sessione.db, c.festa.id),
      leggiAppuntamenti(sessione.db, c.festa.id),
    ]);
    const ora = new Date();
    const r = riepilogo(movimenti, c.festa.budgetTotaleCents, c.commissioni);
    return {
      festa: { id: c.festa.id, slug: c.festa.slug, nome: c.festa.nome, stato: c.festa.stato, luogo: c.festa.luogo ?? null },
      data: c.festa.dataFesta ? dataPerInput(c.festa.dataFesta) : null,
      giorniMancanti: c.festa.dataFesta ? giorniAlla(c.festa.dataFesta) : null,
      commissioni: c.commissioni.map((k) => {
        const sue = tasks.filter((t) => t.commissioneId === k.id);
        return {
          id: k.id,
          nome: k.nome,
          taskAperti: sue.filter(aperto).length,
          taskScaduti: sue.filter(scaduto).length,
          taskBloccati: sue.filter((t) => t.stato === "bloccato").length,
          taskDaAssegnare: sue.filter((t) => t.stato === "da_fare" && t.responsabileUid === null).length,
          richiesteInAttesa: sue.filter((t) => t.stato === "richiesta").length,
        };
      }),
      speseInAttesa: {
        quante: movimenti.filter((m) => m.tipo === "spesa" && m.stato === "in_attesa").length,
        totaleCents: r.inAttesaCents,
      },
      prossimiAppuntamenti: appuntamenti
        .filter((a) => !a.annullato && fineAppuntamento(a).getTime() > ora.getTime())
        .slice(0, 3)
        .map((a) => voceAppuntamento(c, a, ora, { note: false, titoliTask: new Map(tasks.map((t) => [t.id, t.titolo])) })),
      cassa: { budgetCents: r.budgetCents ?? null, approvatoCents: r.approvatoCents, entrateCents: r.entrateCents, saldoCents: r.saldoCents },
    };
  },
});

export const listCommissioni = defineTool({
  name: "list_commissioni",
  description: "List the committees (commissioni) of a festival with description, referenti and componenti (names) and the user's own role in each.",
  schema: z.object({ festa: festaParam }),
  async run({ festa }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const mio = c.io.membro?.attivo ? c.io.membro : undefined;
    return c.commissioni.map((k) => ({
      id: k.id,
      nome: k.nome,
      descrizione: k.descrizione ?? null,
      generale: k.generale,
      referenti: k.referentiUids.map((u) => c.nomeDi(u)),
      componenti: k.componentiUids.map((u) => c.nomeDi(u)),
      ilMioRuolo: mio?.commissioni[k.id] ?? null,
    }));
  },
});

export const listPersone = defineTool({
  name: "list_persone",
  description:
    "List the active people of a festival: uid, name, role in the festival and committees with role. " +
    "Phone numbers and emails are never returned.",
  schema: z.object({ festa: festaParam }),
  async run({ festa }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    return c.membri
      .filter((m) => m.attivo)
      .map((m) => ({
        uid: m.uid,
        nome: m.nomeVisualizzato,
        ruoloFesta: m.ruoloFesta,
        commissioni: Object.entries(m.commissioni).map(([id, ruolo]) => ({ commissione: c.nomeCommissione(id), ruolo })),
      }));
  },
});

export const feste = [listFeste, getFestaOverview, listCommissioni, listPersone];
