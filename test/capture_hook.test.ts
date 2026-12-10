// A entrega no webhook da ferramenta do dono. O que importa: assinar, não perder contato numa falha, e desistir
// depois de tentar o bastante em vez de martelar um endereço morto para sempre.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import * as db from "../src/db";
import { deliver, flushHooks, HOOK_SECRET, HOOK_URL, payloadOf, testHook } from "../src/capture_hook";
import type { Capture } from "../src/capture_store";

let DB: D1Database;
let calls: { url: string; headers: Record<string, string>; body: string }[];
const T0 = 1_800_000_000_000;

const linha = (over: Partial<Capture> = {}): Capture =>
  ({ id: 1, subscriber_id: "L1", trigger_id: 4, node_id: "c1", step: "done", name: "João", phone: "+244923000000", email: null, username: "jv", automation: "Promo", tries: 0, asked_at: null, created_at: T0, done_at: T0, sent_at: null, send_error: null, ...over }) as Capture;

const responder = (status = 200) =>
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string>, body: String(init?.body ?? "") });
    return new Response("", { status });
  }));

beforeEach(async () => {
  calls = [];
  DB = makeD1();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS captures (
    id INTEGER PRIMARY KEY AUTOINCREMENT, subscriber_id TEXT NOT NULL, trigger_id INTEGER NOT NULL, node_id TEXT NOT NULL,
    step TEXT NOT NULL DEFAULT 'name', name TEXT, phone TEXT, email TEXT, username TEXT, automation TEXT,
    tries INTEGER NOT NULL DEFAULT 0, asked_at INTEGER, created_at INTEGER NOT NULL, done_at INTEGER, sent_at INTEGER, send_error TEXT)`).run();
  await DB.prepare(`DELETE FROM captures`).run();
  await DB.prepare(`DELETE FROM settings`).run();
});
afterEach(() => vi.unstubAllGlobals());

const guardar = async (c: Capture) =>
  DB.prepare(`INSERT INTO captures (subscriber_id, trigger_id, node_id, step, name, phone, email, username, automation, tries, created_at, done_at) VALUES (?1,?2,?3,'done',?4,?5,?6,?7,?8,?9,?10,?10)`)
    .bind(c.subscriber_id, c.trigger_id, c.node_id, c.name, c.phone, c.email, c.username, c.automation, c.tries, T0)
    .run();

describe("webhook da captura", () => {
  it("posts the contact as JSON and signs it when there is a secret", async () => {
    responder();
    const erro = await deliver("https://sms.exemplo/hook", "segredo", payloadOf(linha()));
    expect(erro).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].headers["X-SmartChat-Signature"]).toMatch(/^sha256=[0-9a-f]{64}$/);
    const corpo = JSON.parse(calls[0].body);
    expect(corpo).toMatchObject({ event: "contato.capturado", nome: "João", telefone: "+244923000000", automacao: "Promo" });
  });

  it("sends no signature when no secret is set, instead of signing with an empty one", async () => {
    responder();
    await deliver("https://sms.exemplo/hook", "", payloadOf(linha()));
    expect(calls[0].headers["X-SmartChat-Signature"]).toBeUndefined();
  });

  it("marks the contact delivered, and never sends it twice", async () => {
    await guardar(linha());
    await db.setSetting(DB, HOOK_URL, "https://sms.exemplo/hook");
    responder();

    expect(await flushHooks(DB, T0)).toBe(1);
    expect(calls).toHaveLength(1);
    // Segunda rodada do cron: já foi, não repete.
    expect(await flushHooks(DB, T0 + 60_000)).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("keeps a failed delivery in the queue with the reason, instead of losing the contact", async () => {
    await guardar(linha());
    await db.setSetting(DB, HOOK_URL, "https://sms.exemplo/hook");
    responder(500);

    expect(await flushHooks(DB, T0)).toBe(0);
    const c = await DB.prepare(`SELECT tries, send_error, sent_at FROM captures WHERE id = 1`).first<{ tries: number; send_error: string; sent_at: number | null }>();
    expect(c).toMatchObject({ tries: 1, send_error: "HTTP 500", sent_at: null });

    // Volta a funcionar: a próxima rodada entrega e limpa o erro.
    responder(200);
    expect(await flushHooks(DB, T0 + 60_000)).toBe(1);
    expect((await DB.prepare(`SELECT send_error, sent_at FROM captures WHERE id = 1`).first<{ send_error: string | null; sent_at: number | null }>())?.send_error).toBeNull();
  });

  it("gives up after enough tries instead of hammering a dead endpoint forever", async () => {
    await guardar(linha({ tries: 6 })); // já esgotou
    await db.setSetting(DB, HOOK_URL, "https://sms.exemplo/hook");
    responder(500);
    expect(await flushHooks(DB, T0)).toBe(0);
    expect(calls).toHaveLength(0); // nem tenta
  });

  it("does nothing at all when no webhook is configured", async () => {
    await guardar(linha());
    responder();
    expect(await flushHooks(DB, T0)).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("explains a test that can't go out, instead of failing silently", async () => {
    expect(await testHook(DB)).toContain("Nenhum webhook"); // nada configurado
    await db.setSetting(DB, HOOK_URL, "http://sem-tls.exemplo");
    expect(await testHook(DB)).toContain("https://"); // sem TLS não sai
  });
});

