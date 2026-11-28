import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { euroInCents, giornoValido, normalizza, proposta, scegliFesta, trovaPerNome } from "@/lib/mcp/tools/contesto";
import { ALL_TOOLS } from "@/lib/mcp/tools/registry";

const persone = [
  { uid: "u1", nome: "Álvaro Rossi" },
  { uid: "u2", nome: "Maria Bianchi" },
  { uid: "u3", nome: "Maria Verdi" },
];
const trova = (r: string) => trovaPerNome(persone, r, (p) => p.uid, (p) => p.nome, "persona");

describe("risoluzione dei nomi", () => {
  it("normalizza accenti, maiuscole e spazi", () => {
    expect(normalizza("  Álvaro   ROSSI ")).toBe("alvaro rossi");
  });

  it("per id, per nome intero o per nome di battesimo se unico", () => {
    expect(trova("u2").uid).toBe("u2");
    expect(trova("maria verdi").uid).toBe("u3");
    expect(trova("alvaro").uid).toBe("u1");
    expect(trova("ROSSI").uid).toBe("u1");
  });

  it("ambiguo: errore con i candidati", () => {
    expect(() => trova("maria")).toThrow(/AMBIGUO.*Maria Bianchi \(u2\).*Maria Verdi \(u3\)/);
  });

  it("inesistente: errore con l'elenco", () => {
    expect(() => trova("luigi")).toThrow(/NON_TROVATO.*Álvaro Rossi, Maria Bianchi, Maria Verdi/);
  });
});

describe("festa", () => {
  const feste = [
    { id: "f1", slug: "2026", nome: "Festa 2026", stato: "archiviata" },
    { id: "f2", slug: "2027", nome: "Festa 2027", stato: "preparazione" },
  ];
  it("una sola attiva: si usa quella; per slug, id o nome si sceglie", () => {
    expect(scegliFesta(feste).id).toBe("f2");
    expect(scegliFesta(feste, "2026").id).toBe("f1");
    expect(scegliFesta(feste, "f2").id).toBe("f2");
    expect(scegliFesta(feste, "festa 2027").id).toBe("f2");
  });
  it("più attive o nessuna corrispondenza: errore con l'elenco", () => {
    expect(() => scegliFesta([...feste, { id: "f3", slug: "2028", nome: "Festa 2028", stato: "in_corso" }])).toThrow(/FESTA_DA_SCEGLIERE.*2027.*2028/);
    expect(() => scegliFesta(feste, "1999")).toThrow(/NON_TROVATO.*2026, 2027/);
    expect(() => scegliFesta([])).toThrow(/NESSUNA_FESTA/);
  });
});

describe("importi e date", () => {
  it("euro → centesimi interi, senza errori di virgola mobile", () => {
    expect(euroInCents(12.5)).toBe(1250);
    expect(euroInCents(0.29)).toBe(29);
    expect(euroInCents(1.005)).toBe(101);
    expect(() => euroInCents(0)).toThrow(/IMPORTO_NON_VALIDO/);
  });
  it("giorno valido solo se esiste", () => {
    expect(giornoValido("2027-07-10").toISOString()).toBe("2027-07-10T12:00:00.000Z");
    expect(() => giornoValido("2027-02-30")).toThrow(/DATA_NON_VALIDA/);
  });
});

describe("WhatsApp", () => {
  it("il telefono sta solo nel link, mai nel testo", () => {
    const w = proposta({ nomeVisualizzato: "Dora", telefono: "333 1234567" }, "Ciao Dora");
    expect(w).toEqual({ a: "Dora", link: "https://wa.me/393331234567?text=Ciao%20Dora" });
    expect(JSON.stringify({ ...w, link: undefined })).not.toMatch(/333/);
  });
});

describe("registro dei tool", () => {
  const nomi = ALL_TOOLS.map((t) => t.definition.name);
  it("nomi unici, nessun tool di cancellazione, descrizioni in inglese", () => {
    expect(new Set(nomi).size).toBe(nomi.length);
    expect(nomi.filter((n) => /delete|remove|elimina|cancella/.test(n))).toEqual([]);
    for (const t of ALL_TOOLS) expect(t.definition.description.length).toBeGreaterThan(20);
  });
  it("i tool che toccano il sito pubblico o i soldi hanno confirm nello schema", () => {
    for (const n of ["decide_spese", "register_entrata", "publish_avviso", "set_modalita_festa", "update_pagina_festa", "update_testi_sito"]) {
      const t = ALL_TOOLS.find((x) => x.definition.name === n)!;
      expect(t.write, n).toBe(true);
      expect(Object.keys(t.definition.inputSchema.properties ?? {}), n).toContain("confirm");
    }
  });
  it("i tool di sola lettura non sono marcati come scrittura", () => {
    for (const n of nomi.filter((x) => /^(list|get)_/.test(x))) expect(ALL_TOOLS.find((t) => t.definition.name === n)!.write, n).toBeFalsy();
  });
});

describe("regola di ingaggio: nessun Admin SDK nei tool", () => {
  const cartella = join(process.cwd(), "lib/mcp/tools");
  const files = readdirSync(cartella).filter((f) => f.endsWith(".ts"));
  it.each(files)("%s non importa lib/server/admin né firebase-admin", (f) => {
    const src = readFileSync(join(cartella, f), "utf8");
    expect(src).not.toMatch(/server\/admin/);
    expect(src).not.toMatch(/firebase-admin/);
  });
});
