import { z } from "zod";
import { dataPerInput, formatEuro } from "@/lib/format";
import { leggiMovimenti, type ConId } from "@/lib/letture";
import { isAdmin, puoDecidereSpesa, puoGestireCassa, puoInserireSpesa, scrivibile } from "@/lib/permissions";
import type { Movimento, PagatoDa } from "@/lib/schemas";
import { inviaSpesa } from "@/lib/scritture/spese";
import { crediti, destinatarioSpesa, NOMI_STATO_SPESA, pagatoDaTesto, riepilogo } from "@/lib/spese";
import { testi } from "@/lib/whatsapp";
import { defineTool, requireConfirm, ToolError, ymd } from "./define";
import { euroInCents, giornoValido, linkSpesa, nonPermesso, oggi, proposta, risolviFesta, type Contesto, type Whatsapp } from "./contesto";

const festaParam = z.string().optional().describe("Festival slug or id. Optional when the user has a single active festival.");
const MAX_SPESE = 100;

function riga(c: Contesto, m: ConId<Movimento>) {
  return {
    id: m.id,
    tipo: m.tipo,
    descrizione: m.descrizione,
    importoCents: m.importoCents,
    categoria: m.categoria,
    commissione: c.nomeCommissione(m.commissioneId),
    data: dataPerInput(m.dataSpesa),
    pagatoDa: pagatoDaTesto(m, c.nomeDi),
    inseritoDa: c.nomeDi(m.createdBy),
    stato: m.stato,
    statoInParole: NOMI_STATO_SPESA[m.stato],
    ...(m.motivo ? { motivo: m.motivo } : {}),
    link: linkSpesa(c, m.id),
  };
}

export const listSpese = defineTool({
  name: "list_spese",
  description:
    "List expenses and income of a festival, most recent first, at most 100. Optional filters: stato (in_attesa, approvata, rifiutata, rimborsata, annullata) and commissione (id or name).",
  schema: z.object({
    festa: festaParam,
    stato: z.enum(["in_attesa", "approvata", "rifiutata", "rimborsata", "annullata"]).optional(),
    commissione: z.string().optional(),
  }),
  async run({ festa, stato, commissione }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const commId = commissione ? c.commissione(commissione).id : undefined;
    const tutti = (await leggiMovimenti(sessione.db, c.festa.id))
      .filter((m) => (!stato || m.stato === stato) && (!commId || m.commissioneId === commId))
      .sort((a, b) => b.dataSpesa.toMillis() - a.dataSpesa.toMillis());
    return { totale: tutti.length, spese: tutti.slice(0, MAX_SPESE).map((m) => riga(c, m)) };
  },
});

export const getCassa = defineTool({
  name: "get_cassa",
  description:
    "Cash summary of a festival: budget, approved spending, pending expenses, income, balance, per-committee budgets, and who is owed how much (advanced expenses to reimburse).",
  schema: z.object({ festa: festaParam }),
  async run({ festa }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    const movimenti = await leggiMovimenti(sessione.db, c.festa.id);
    const r = riepilogo(movimenti, c.festa.budgetTotaleCents, c.commissioni);
    return {
      budgetCents: r.budgetCents ?? null,
      approvatoCents: r.approvatoCents,
      inAttesaCents: r.inAttesaCents,
      entrateCents: r.entrateCents,
      saldoCents: r.saldoCents,
      perCommissione: r.perCommissione.map((p) => ({ commissione: c.nomeCommissione(p.commissioneId), budgetCents: p.budgetCents, approvatoCents: p.approvatoCents })),
      chiDeveRicevere: crediti(movimenti, c.membri)
        .filter((k) => k.daRimborsareCents > 0)
        .map((k) => ({ nome: k.nome, anticipatoCents: k.anticipatoCents, rimborsatoCents: k.rimborsatoCents, daRimborsareCents: k.daRimborsareCents })),
    };
  },
});

const pagatoDaSchema = z.union([
  z.literal("cassa"),
  z.literal("io"),
  z.object({ persona: z.string().min(1) }),
  z.object({ nome: z.string().trim().min(1).max(80) }),
]);

export const createSpesa = defineTool({
  name: "create_spesa",
  description:
    "Record an expense (always created as in_attesa, waiting for an admin). importo is in euros. categoria must be one of the festival's categories (the error lists them). " +
    "pagatoDa: \"cassa\" (paid from the common fund), \"io\" (advanced by the connected user), {persona} (advanced by a member) or {nome} (advanced by someone outside the app). " +
    "No receipt can be attached from here: the photo is added from the app (the response has the link). Returns a WhatsApp proposal for each admin.",
  schema: z.object({
    festa: festaParam,
    commissione: z.string().min(1),
    descrizione: z.string().trim().min(1).max(200),
    importo: z.number().positive().max(100000),
    categoria: z.string().min(1),
    data: ymd.optional(),
    pagatoDa: pagatoDaSchema,
  }),
  write: true,
  async run(i, { sessione }) {
    const c = await risolviFesta(sessione, i.festa);
    const comm = c.commissione(i.commissione);
    if (!puoInserireSpesa(c.io, c.festa, comm)) throw nonPermesso(`non puoi segnare spese sulla commissione ${comm.nome}.`);
    const categoria = c.festa.categorieSpesa.find((x) => x.toLowerCase() === i.categoria.trim().toLowerCase());
    if (!categoria) throw new ToolError(`CATEGORIA_NON_VALIDA: "${i.categoria}". Categorie: ${c.festa.categorieSpesa.join(", ")}.`);
    const importoCents = euroInCents(i.importo);
    let pagatoDa: PagatoDa = { tipo: "cassa" };
    if (i.pagatoDa === "io") pagatoDa = { tipo: "anticipata", beneficiarioUid: sessione.uid };
    else if (typeof i.pagatoDa === "object" && "persona" in i.pagatoDa) pagatoDa = { tipo: "anticipata", beneficiarioUid: c.persona(i.pagatoDa.persona).uid };
    else if (typeof i.pagatoDa === "object") pagatoDa = { tipo: "anticipata", beneficiarioNome: i.pagatoDa.nome };

    const id = await inviaSpesa(sessione.db, c.festa.id, sessione.uid, {
      commissioneId: comm.id,
      descrizione: i.descrizione,
      importoCents,
      categoria,
      dataSpesa: giornoValido(i.data ?? oggi()),
      pagatoDa,
    });
    const link = linkSpesa(c, id);
    const importo = formatEuro(importoCents);
    return {
      id,
      stato: "in_attesa",
      importoCents,
      link,
      nota: "Lo scontrino non si può allegare da qui: aggiungi la foto dall'app con il link.",
      whatsapp: c.membri
        .filter((m) => m.attivo && m.ruoloFesta === "admin" && m.uid !== sessione.uid)
        .map((m) => proposta(m, testi.spesaInviata({ nome: m.nomeVisualizzato, descrizione: i.descrizione, importo, link }))),
    };
  },
});

export const decideSpese = defineTool({
  name: "decide_spese",
  description:
    "Approve or refuse pending expenses (admins only; never your own, unless you are the only admin). decisione \"rifiuta\" needs a motivo. " +
    "Without confirm: true it only returns a preview (what would be decided and what cannot, with the reason) and writes nothing.",
  schema: z.object({
    festa: festaParam,
    spese: z.array(z.string().min(1)).min(1).max(50),
    decisione: z.enum(["approva", "rifiuta"]),
    motivo: z.string().trim().max(500).optional(),
    confirm: z.boolean().optional(),
  }),
  write: true,
  async run({ festa, spese, decisione, motivo, confirm }, { sessione }) {
    const c = await risolviFesta(sessione, festa);
    if (!isAdmin(c.io) || !scrivibile(c.io, c.festa)) throw nonPermesso("solo un admin può approvare o rifiutare le spese.");
    if (decisione === "rifiuta" && (motivo?.trim().length ?? 0) < 3) throw new ToolError("MOTIVO_RICHIESTO: per rifiutare serve il motivo (almeno 3 caratteri).");
    const movimenti = await leggiMovimenti(sessione.db, c.festa.id);
    const unicoAdmin = c.io.superadmin && !c.membri.some((x) => x.attivo && x.ruoloFesta === "admin" && x.uid !== sessione.uid);
    const voci = [...new Set(spese)].map((id) => {
      const m = movimenti.find((x) => x.id === id);
      if (!m) return { id, m: undefined, perche: "spesa non trovata" };
      if (m.tipo !== "spesa") return { id, m, perche: "è un'entrata" };
      if (m.stato !== "in_attesa") return { id, m, perche: `non è in attesa (${NOMI_STATO_SPESA[m.stato]})` };
      if (!puoDecidereSpesa(c.io, c.festa, m, unicoAdmin)) return { id, m, perche: "è una tua spesa: deve decidere un altro admin" };
      return { id, m, perche: undefined };
    });
    const decidibili = voci.filter((v) => v.m && !v.perche);
    const descrivi = (v: (typeof voci)[number]) => ({
      id: v.id,
      ...(v.m ? { descrizione: v.m.descrizione, importoCents: v.m.importoCents, inseritoDa: c.nomeDi(v.m.createdBy) } : {}),
    });
    if (!decidibili.length) {
      throw nonPermesso(`nessuna delle spese si può decidere: ${voci.map((v) => `${v.id} (${v.perche})`).join("; ")}.`);
    }
    const anteprima = requireConfirm(confirm, {
      azione: decisione === "approva" ? "approvare" : "rifiutare",
      ...(decisione === "rifiuta" ? { motivo: motivo?.trim() } : {}),
      daDecidere: decidibili.map(descrivi),
      nonDecidibili: voci.filter((v) => v.perche).map((v) => ({ ...descrivi(v), perche: v.perche })),
      totaleCents: decidibili.reduce((s, v) => s + v.m!.importoCents, 0),
    });
    if (anteprima) return anteprima;

    await sessione.callable.decidiSpese({
      festaId: c.festa.id,
      movimentiIds: decidibili.map((v) => v.id),
      azione: decisione,
      ...(decisione === "rifiuta" ? { motivo: motivo!.trim() } : {}),
    });
    const whatsapp: Whatsapp[] = [];
    for (const v of decidibili) {
      const m = v.m!;
      const dest = destinatarioSpesa(m, c.membri, sessione.uid);
      if (!dest) continue;
      const link = linkSpesa(c, v.id);
      const importo = formatEuro(m.importoCents);
      whatsapp.push(
        proposta(
          dest,
          decisione === "approva"
            ? testi.spesaApprovata({ nome: dest.nomeVisualizzato, descrizione: m.descrizione, importo, anticipata: m.pagatoDa.tipo === "anticipata", link })
            : testi.spesaRifiutata({ nome: dest.nomeVisualizzato, descrizione: m.descrizione, importo, motivo: motivo!.trim(), link }),
        ),
      );
    }
    return {
      decise: decidibili.length,
      esito: decisione === "approva" ? "approvate" : "rifiutate",
      nonDecise: voci.filter((v) => v.perche).map((v) => ({ id: v.id, perche: v.perche })),
      whatsapp,
    };
  },
});

export const registerEntrata = defineTool({
  name: "register_entrata",
  description:
    "Record income (sponsor, contribution, takings); admins only. importo in euros; commissione defaults to the general committee; categoria defaults to Altro. " +
    "Without confirm: true it only returns a preview and writes nothing.",
  schema: z.object({
    festa: festaParam,
    descrizione: z.string().trim().min(1).max(200),
    importo: z.number().positive().max(100000),
    data: ymd.optional(),
    commissione: z.string().optional(),
    categoria: z.string().optional(),
    confirm: z.boolean().optional(),
  }),
  write: true,
  async run(i, { sessione }) {
    const c = await risolviFesta(sessione, i.festa);
    if (!puoGestireCassa(c.io, c.festa)) throw nonPermesso("solo un admin registra le entrate.");
    const comm = i.commissione ? c.commissione(i.commissione) : (c.commissioni.find((k) => k.generale) ?? c.commissioni[0]);
    if (!comm) throw new ToolError("NON_TROVATO: la festa non ha commissioni.");
    const categoria = i.categoria
      ? c.festa.categorieSpesa.find((x) => x.toLowerCase() === i.categoria!.trim().toLowerCase())
      : c.festa.categorieSpesa.includes("Altro") ? "Altro" : c.festa.categorieSpesa[0];
    if (!categoria) throw new ToolError(`CATEGORIA_NON_VALIDA: "${i.categoria ?? ""}". Categorie: ${c.festa.categorieSpesa.join(", ")}.`);
    const importoCents = euroInCents(i.importo);
    const data = i.data ?? oggi();
    giornoValido(data);
    const anteprima = requireConfirm(i.confirm, { azione: "registrare un'entrata", descrizione: i.descrizione, importoCents, commissione: comm.nome, categoria, data });
    if (anteprima) return anteprima;
    const r = await sessione.callable.registraEntrata({
      festaId: c.festa.id,
      commissioneId: comm.id,
      descrizione: i.descrizione,
      importoCents,
      categoria,
      dataSpesa: data,
    });
    return { registrata: true, id: r.movimentoId, importoCents, link: linkSpesa(c, r.movimentoId) };
  },
});

export const spese = [listSpese, getCassa, createSpesa, decideSpese, registerEntrata];
