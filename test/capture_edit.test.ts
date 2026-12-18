// Limpar e corrigir contato. O botão existe para zerar os testes antes de a automação valer, e para consertar um
// telefone digitado torto sem precisar abrir o banco.
import { beforeEach, describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { allCaptures, answer, dropAllCaptures, dropCapture, dropUndelivered, editCapture, openCapture, openFor } from "../src/capture_store";

let DB: D1Database;
const T0 = 1_800_000_000_000;

// Uma captura terminada como a conversa deixa: nome, depois telefone.
async function contato(lead: string, tel: string, entregue = false): Promise<number> {
  const c = await openCapture(DB, { lead, triggerId: 1, nodeId: "k1", automation: "Promo", username: lead, now: T0 });
  await answer(DB, c, "Joao Viola", false, T0 + 1);
  await answer(DB, (await openFor(DB, lead))!, tel, false, T0 + 2);
  if (entregue) await DB.prepare(`UPDATE captures SET sent_at = ?2 WHERE id = ?1`).bind(c.id, T0 + 9).run();
  return c.id;
}

beforeEach(async () => {
  DB = makeD1();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS captures (
    id INTEGER PRIMARY KEY AUTOINCREMENT, subscriber_id TEXT NOT NULL, trigger_id INTEGER NOT NULL, node_id TEXT NOT NULL,
    step TEXT NOT NULL DEFAULT 'name', name TEXT, phone TEXT, email TEXT, username TEXT, automation TEXT,
    tries INTEGER NOT NULL DEFAULT 0, asked_at INTEGER, created_at INTEGER NOT NULL, done_at INTEGER, sent_at INTEGER, send_error TEXT)`).run();
});

describe("limpar e corrigir contatos", () => {
  it("clears only what the webhook has not delivered, which is what a test run leaves behind", async () => {
    const teste = await contato("L1", "923000001");
    await contato("L2", "923000002", true); // esse a sua ferramenta já recebeu

    expect(await dropUndelivered(DB)).toBe(1);
    const restam = await allCaptures(DB);
    expect(restam.map((c) => c.id)).not.toContain(teste);
    expect(restam).toHaveLength(1); // o entregue fica: apagar aqui não desfaz lá
  });

  it("empties the whole list when asked, and says how many went", async () => {
    await contato("L1", "923000001");
    await contato("L2", "923000002", true);
    expect(await dropAllCaptures(DB)).toBe(2);
    expect(await allCaptures(DB)).toEqual([]);
  });

  it("drops one contact for good: it leaves the list, the CSV and the webhook queue", async () => {
    const id = await contato("L1", "923000001");
    await dropCapture(DB, id);
    expect(await allCaptures(DB)).toEqual([]);
    expect((await DB.prepare(`SELECT count(*) n FROM captures WHERE id = ?1`).bind(id).first<{ n: number }>())?.n).toBe(0);
  });

  it("corrects a name, a phone and an email in place", async () => {
    const id = await contato("L1", "923000001");
    await editCapture(DB, id, { name: "Ana Silva", phone: "+244923999999", email: "ana@exemplo.com" });
    const [c] = await allCaptures(DB);
    expect([c.name, c.phone, c.email]).toEqual(["Ana Silva", "+244923999999", "ana@exemplo.com"]);
  });

  it("writes an empty email back as nothing, so the CSV keeps an empty cell instead of a blank string", async () => {
    const id = await contato("L1", "923000001");
    await editCapture(DB, id, { name: "Ana", phone: "+244923999999", email: "" });
    expect((await allCaptures(DB))[0].email).toBe(null);
  });

  it("leaves the other contacts alone when one is dropped", async () => {
    const um = await contato("L1", "923000001");
    await contato("L2", "923000002");
    await dropCapture(DB, um);
    expect((await allCaptures(DB)).map((c) => c.subscriber_id)).toEqual(["L2"]);
  });
});
