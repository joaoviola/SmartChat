// O andamento da captura e o que ela produziu. A conversa é o formulário: cada resposta que chega avança um passo.
//
// Uma captura aberta por pessoa (índice único em `captures`): a resposta que chega pertence à pergunta que está de
// pé. Se a pessoa entrar noutra automação com captura antes de terminar, a anterior é encerrada como abandonada —
// perguntar duas coisas ao mesmo tempo na mesma DM confunde quem responde.
import { cleanName, isEmail, normalizePhone, prettyPhone, wantsToSkip } from "./capture";

export type Step = "name" | "phone" | "email" | "done";

export interface Capture {
  id: number;
  subscriber_id: string;
  trigger_id: number;
  node_id: string;
  step: Step;
  name: string | null;
  phone: string | null;
  email: string | null;
  username: string | null;
  automation: string | null;
  tries: number;
  asked_at: number | null;
  created_at: number;
  done_at: number | null;
  sent_at: number | null;
  send_error: string | null;
}

export const MAX_TRIES = 2; // erra duas vezes e o fluxo segue, em vez de prender a pessoa num laço
const WINDOW_MS = 24 * 60 * 60 * 1000; // fora da janela do Instagram não há como repergunar

export async function openCapture(
  d1: D1Database,
  o: { lead: string; triggerId: number; nodeId: string; automation: string | null; username: string | null; now: number },
): Promise<Capture> {
  // Fecha o que ficou aberto antes: só uma pergunta de pé por pessoa.
  await d1.prepare(`UPDATE captures SET done_at = ?2, step = 'done' WHERE subscriber_id = ?1 AND done_at IS NULL`).bind(o.lead, o.now).run();
  const row = await d1
    .prepare(
      `INSERT INTO captures (subscriber_id, trigger_id, node_id, step, username, automation, asked_at, created_at)
       VALUES (?1, ?2, ?3, 'name', ?4, ?5, ?6, ?6) RETURNING *`,
    )
    .bind(o.lead, o.triggerId, o.nodeId, o.username, o.automation, o.now)
    .first<Capture>();
  return row!;
}

export const openFor = (d1: D1Database, lead: string): Promise<Capture | null> =>
  d1.prepare(`SELECT * FROM captures WHERE subscriber_id = ?1 AND done_at IS NULL`).bind(lead).first<Capture>();

export type Answer =
  | { kind: "ask"; step: Step; retry: boolean } // pergunte (de novo, se retry)
  | { kind: "done"; capture: Capture }; // terminou: o fluxo segue pela porta "capturado"

// Uma resposta da pessoa. `askEmail` decide se o e-mail entra no roteiro (é opcional por configuração do nó).
export async function answer(d1: D1Database, c: Capture, text: string, askEmail: boolean, now: number): Promise<Answer> {
  const finish = async (): Promise<Answer> => {
    await d1.prepare(`UPDATE captures SET step = 'done', done_at = ?2 WHERE id = ?1`).bind(c.id, now).run();
    const fresh = await d1.prepare(`SELECT * FROM captures WHERE id = ?1`).bind(c.id).first<Capture>();
    return { kind: "done", capture: fresh! };
  };
  const save = async (campo: "name" | "phone" | "email", valor: string, proximo: Step): Promise<Answer> => {
    await d1.prepare(`UPDATE captures SET ${campo} = ?2, step = ?3, tries = 0, asked_at = ?4 WHERE id = ?1`).bind(c.id, valor, proximo, now).run();
    return proximo === "done" ? finish() : { kind: "ask", step: proximo, retry: false };
  };
  const again = async (step: Step): Promise<Answer> => {
    const tries = c.tries + 1;
    await d1.prepare(`UPDATE captures SET tries = ?2, asked_at = ?3 WHERE id = ?1`).bind(c.id, tries, now).run();
    // Passou das tentativas: segue sem o dado em vez de insistir. Insistir é o que faz a pessoa bloquear.
    if (tries > MAX_TRIES) return step === "email" ? finish() : skipTo(step);
    return { kind: "ask", step, retry: true };
  };
  const skipTo = async (step: Step): Promise<Answer> => {
    const proximo: Step = step === "name" ? "phone" : step === "phone" ? (askEmail ? "email" : "done") : "done";
    await d1.prepare(`UPDATE captures SET step = ?2, tries = 0, asked_at = ?3 WHERE id = ?1`).bind(c.id, proximo, now).run();
    return proximo === "done" ? finish() : { kind: "ask", step: proximo, retry: false };
  };

  if (c.step === "name") {
    const nome = cleanName(text);
    return nome ? save("name", nome, "phone") : again("name");
  }
  if (c.step === "phone") {
    const tel = normalizePhone(text);
    return tel.ok ? save("phone", tel.e164, askEmail ? "email" : "done") : again("phone");
  }
  if (c.step === "email") {
    // E-mail é opcional: recusar é uma resposta válida e encerra sem insistir.
    if (wantsToSkip(text)) return finish();
    return isEmail(text.trim()) ? save("email", text.trim(), "done") : again("email");
  }
  return finish();
}

// Captura cuja pergunta ficou sem resposta além da janela de 24h: o Instagram não deixa reperguntar, então fecha.
export async function expireStale(d1: D1Database, now: number): Promise<number> {
  const r = await d1
    .prepare(`UPDATE captures SET step = 'done', done_at = ?1 WHERE done_at IS NULL AND asked_at IS NOT NULL AND asked_at < ?2`)
    .bind(now, now - WINDOW_MS)
    .run();
  return r.meta.changes ?? 0;
}

// O que vale guardar: sem telefone a captura não serve para SMS, que é o objetivo dela.
export const isUseful = (c: Capture) => Boolean(c.phone);

export const confirmLine = (c: Capture) => (c.phone ? prettyPhone(c.phone) : "");

// CSV no formato do template do dono: três colunas e nada mais. Sem @ do Instagram, sem nome da automação, sem
// data — isso tudo fica no painel, que é onde serve. O arquivo é para carregar noutra ferramenta, e coluna a mais
// ali vira trabalho de limpeza para quem importa.
//
// O telefone sai SEM o "+" (244923000000), como no template: muitas ferramentas de SMS recusam o sinal. Continua
// entre aspas para a planilha não tratar como número e comer o zero ou virar notação científica.
export function toCsv(rows: Capture[]): string {
  const esc = (v: string | null) => `"${(v ?? "").replace(/"/g, '""')}"`;
  const semMais = (t: string | null) => (t ?? "").replace(/^\+/, "");
  const head = ["nome", "telefone", "email"].join(";");
  const body = rows.map((c) => [esc(c.name), esc(semMais(c.phone)), esc(c.email)].join(";"));
  return `\uFEFF${[head, ...body].join("\r\n")}\r\n`;
}

// Nome do arquivo a partir da automação: "captura-promo-de-natal-2026-12-09.csv".
export function csvName(automation: string | null, now: number): string {
  const slug = (automation ?? "automacao")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "automacao";
  return `captura-${slug}-${new Date(now).toISOString().slice(0, 10)}.csv`;
}

export const capturesOf = async (d1: D1Database, triggerId: number): Promise<Capture[]> =>
  (await d1.prepare(`SELECT * FROM captures WHERE trigger_id = ?1 AND done_at IS NOT NULL AND phone IS NOT NULL ORDER BY done_at`).bind(triggerId).all<Capture>()).results;

// Todos os contatos capturados, mais recentes primeiro. Alimenta a página Contatos capturados e o CSV geral.
export const allCaptures = async (d1: D1Database, limit = 500): Promise<Capture[]> =>
  (await d1.prepare(`SELECT * FROM captures WHERE done_at IS NOT NULL AND phone IS NOT NULL ORDER BY done_at DESC LIMIT ?1`).bind(limit).all<Capture>()).results;

export const captureCounts = async (d1: D1Database): Promise<{ total: number; enviados: number; falhando: number }> => {
  const r = await d1
    .prepare(
      `SELECT count(*) total, SUM(CASE WHEN sent_at IS NOT NULL THEN 1 ELSE 0 END) enviados,
              SUM(CASE WHEN sent_at IS NULL AND send_error IS NOT NULL THEN 1 ELSE 0 END) falhando
       FROM captures WHERE done_at IS NOT NULL AND phone IS NOT NULL`,
    )
    .first<{ total: number; enviados: number | null; falhando: number | null }>();
  return { total: r?.total ?? 0, enviados: r?.enviados ?? 0, falhando: r?.falhando ?? 0 };
};

// O contato que esta pessoa já deu, em qualquer automação. Quem já está na base não é perguntado de novo: pedir o
// WhatsApp a cada visita cansa quem já decidiu, e ainda duplicaria a mesma pessoa no CSV.
export const knownContact = (d1: D1Database, lead: string): Promise<Capture | null> =>
  d1
    .prepare(`SELECT * FROM captures WHERE subscriber_id = ?1 AND done_at IS NOT NULL AND phone IS NOT NULL ORDER BY done_at DESC LIMIT 1`)
    .bind(lead)
    .first<Capture>();

export const hasContact = async (d1: D1Database, lead: string): Promise<boolean> => Boolean(await knownContact(d1, lead));

// Apagar é definitivo: o contato sai da lista, do CSV e da fila do webhook. Serve para limpar testes antes de
// começar a valer, e para atender um pedido de exclusão (a política promete 7 dias).
export const dropCapture = (d1: D1Database, id: number) => d1.prepare(`DELETE FROM captures WHERE id = ?1`).bind(id).run();

// Só o que ainda não foi entregue no webhook: é o que costuma ser teste. O que já saiu fica, porque a sua
// ferramenta já recebeu e apagar aqui não desfaz lá.
export const dropUndelivered = async (d1: D1Database): Promise<number> =>
  (await d1.prepare(`DELETE FROM captures WHERE sent_at IS NULL`).run()).meta.changes ?? 0;

export const dropAllCaptures = async (d1: D1Database): Promise<number> =>
  (await d1.prepare(`DELETE FROM captures`).run()).meta.changes ?? 0;

export const editCapture = (d1: D1Database, id: number, f: { name: string; phone: string; email: string }) =>
  d1.prepare(`UPDATE captures SET name = ?2, phone = ?3, email = ?4 WHERE id = ?1`).bind(id, f.name || null, f.phone || null, f.email || null).run();
