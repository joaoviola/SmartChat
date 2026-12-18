// A conversa como formulário: cada resposta avança um passo, erro repergunta uma vez, e teimar não prende ninguém.
import { beforeEach, describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { answer, expireStale, hasContact, isUseful, knownContact, MAX_TRIES, openCapture, openFor, type Capture } from "../src/capture_store";

let DB: D1Database;
const T0 = 1_800_000_000_000;

beforeEach(async () => {
  DB = makeD1();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS captures (
    id INTEGER PRIMARY KEY AUTOINCREMENT, subscriber_id TEXT NOT NULL, trigger_id INTEGER NOT NULL, node_id TEXT NOT NULL,
    step TEXT NOT NULL DEFAULT 'name', name TEXT, phone TEXT, email TEXT, username TEXT, automation TEXT,
    tries INTEGER NOT NULL DEFAULT 0, asked_at INTEGER, created_at INTEGER NOT NULL, done_at INTEGER, sent_at INTEGER, send_error TEXT)`).run();
  await DB.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS captures_open ON captures (subscriber_id) WHERE done_at IS NULL`).run();
  await DB.prepare(`DELETE FROM captures`).run();
});

const abrir = (lead = "L1", now = T0) =>
  openCapture(DB, { lead, triggerId: 7, nodeId: "c1", automation: "Promo de Natal", username: "fulano", now });

const responder = async (c: Capture, texto: string, email = false, now = T0) => answer(DB, c, texto, email, now);
const atual = async (lead = "L1") => (await openFor(DB, lead))!;

describe("captura pela conversa", () => {
  it("walks name then phone, storing the normalized number", async () => {
    let c = await abrir();
    expect(c.step).toBe("name");

    let r = await responder(c, "meu nome é João Viola");
    expect(r).toEqual({ kind: "ask", step: "phone", retry: false });
    expect((await atual()).name).toBe("João Viola");

    r = await responder(await atual(), "923 000 000");
    expect(r.kind).toBe("done");
    if (r.kind !== "done") return;
    expect(r.capture.phone).toBe("+244923000000");
    expect(isUseful(r.capture)).toBe(true);
    expect(r.capture.automation).toBe("Promo de Natal"); // é o que nomeia o CSV
    expect(await openFor(DB, "L1")).toBeNull(); // fechou
  });

  it("asks the phone again once, then moves on instead of trapping the person", async () => {
    const c = await abrir();
    await responder(c, "João");

    for (let i = 1; i <= MAX_TRIES; i++) {
      const r = await responder(await atual(), "não sei");
      expect(r).toEqual({ kind: "ask", step: "phone", retry: true });
    }
    // Passou do limite: encerra sem o telefone, e o fluxo segue pela porta "desistiu".
    const fim = await responder(await atual(), "não sei");
    expect(fim.kind).toBe("done");
    if (fim.kind !== "done") return;
    expect(fim.capture.phone).toBeNull();
    expect(isUseful(fim.capture)).toBe(false);
  });

  it("only asks for the email when the node is set to, and takes a refusal as an answer", async () => {
    // Sem e-mail configurado: termina no telefone.
    let c = await abrir();
    await responder(c, "Ana");
    expect((await responder(await atual(), "923111222", false)).kind).toBe("done");

    // Com e-mail: pergunta, e "pular" encerra sem insistir.
    c = await abrir("L2");
    await responder(c, "Ana", true);
    const r = await responder((await openFor(DB, "L2"))!, "923111222", true);
    expect(r).toEqual({ kind: "ask", step: "email", retry: false });
    const fim = await responder((await openFor(DB, "L2"))!, "prefiro não", true);
    expect(fim.kind).toBe("done");
    if (fim.kind !== "done") return;
    expect(fim.capture.email).toBeNull();
    expect(isUseful(fim.capture)).toBe(true); // tem telefone: serve
  });

  it("keeps one open capture per person, closing the previous one", async () => {
    await abrir("L3");
    await openCapture(DB, { lead: "L3", triggerId: 9, nodeId: "c9", automation: "Outra", username: null, now: T0 + 1000 });
    const { results } = await DB.prepare(`SELECT trigger_id, done_at FROM captures WHERE subscriber_id = 'L3' ORDER BY id`).all<{ trigger_id: number; done_at: number | null }>();
    expect(results).toHaveLength(2);
    expect(results[0].done_at).not.toBeNull(); // a antiga foi encerrada
    expect(results[1].trigger_id).toBe(9);
    expect((await atual("L3")).trigger_id).toBe(9);
  });

  it("expires a question left unanswered past Instagram's 24h window", async () => {
    await abrir("L4");
    expect(await expireStale(DB, T0 + 23 * 3600_000)).toBe(0); // ainda dentro
    expect(await expireStale(DB, T0 + 25 * 3600_000)).toBe(1); // fora: não há como reperguntar
    expect(await openFor(DB, "L4")).toBeNull();
  });

  // Quem já deu o contato não é perguntado de novo: cansa quem já decidiu e duplicaria a mesma pessoa no CSV.
  it("knows who already gave a contact, and who did not", async () => {
    expect(await hasContact(DB, "L9")).toBe(false);

    const c = await abrir("L9");
    await responder(c, "Osvaldo");
    await responder(await atual("L9"), "923 000 000");
    expect(await hasContact(DB, "L9")).toBe(true);

    const guardado = await knownContact(DB, "L9");
    expect(guardado?.name).toBe("Osvaldo");
    expect(guardado?.phone).toBe("+244923000000");
  });

  it("does not count someone who gave up without a phone", async () => {
    const c = await abrir("L10");
    await responder(c, "Ana");
    for (let i = 0; i <= MAX_TRIES; i++) await responder(await atual("L10"), "não sei");
    // Fechou sem telefone: para o sistema essa pessoa ainda não deu o contato, e será perguntada de novo.
    expect(await hasContact(DB, "L10")).toBe(false);
  });
});
