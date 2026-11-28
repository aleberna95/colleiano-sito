import { afterAll, beforeAll, describe, it } from "vitest";
import { assertFails, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, setDoc } from "firebase/firestore";
import { creaAmbiente } from "./setup";

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await creaAmbiente();
});

afterAll(async () => {
  await env.cleanup();
});

describe("regole di base", () => {
  // Server MCP: solo l'Admin SDK le usa, per tutti gli altri restano chiuse (nessuna regola da aggiungere).
  it.each(["oauthCodes/c1", "oauthGrants/g1", "oauthTokens/t1", "mcp/uso/giorni/2027-01-01", "mcp/log/voci/v1"])(
    "%s è chiusa a tutti, anche al superadmin",
    async (percorso) => {
      await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), percorso), { uid: "u1" }));
      for (const db of [
        env.unauthenticatedContext().firestore(),
        env.authenticatedContext("mario").firestore(),
        env.authenticatedContext("super", { superadmin: true, proprietario: true }).firestore(),
      ]) {
        await assertFails(getDoc(doc(db, percorso)));
        await assertFails(setDoc(doc(db, percorso), { uid: "u2" }));
        await assertFails(deleteDoc(doc(db, percorso)));
      }
    },
  );

  it("chi non ha fatto l'accesso non legge nulla", async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, "feste/festa-1")));
    await assertFails(getDoc(doc(db, "users/u1")));
  });

  it("chi non ha fatto l'accesso non scrive nulla", async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(setDoc(doc(db, "feste/festa-1"), { nome: "x" }));
  });
});
