import { z } from "zod";
import { dataPerInput } from "@/lib/format";
import { leggiFesteDiUtente, leggiMembri } from "@/lib/letture";
import { defineTool } from "./define";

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

export const feste = [listFeste];
