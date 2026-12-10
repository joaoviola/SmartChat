// Entrega de cada contato capturado no webhook da sua ferramenta (SMS, CRM, planilha, o que for).
//
// Assinado com HMAC-SHA256 no cabeçalho `X-SmartChat-Signature` (`sha256=<hex>`), como a Meta faz com os webhooks
// dela: quem recebe confere a assinatura e sabe que o POST veio de você, não de alguém que descobriu o endereço.
// O segredo é opcional; sem ele o cabeçalho não vai, e aí a sua ferramenta deve pelo menos manter o endereço secreto.
//
// A entrega não trava a conversa: ela acontece depois, pelo cron, lendo as capturas terminadas que ainda não foram
// enviadas. Se a sua ferramenta estiver fora do ar, a captura fica na fila e é tentada de novo — o contato nunca se
// perde por causa de uma indisponibilidade do outro lado.
import * as db from "./db";
import { hmacHex } from "./meta";
import type { Capture } from "./capture_store";

export const HOOK_URL = "capture_hook_url";
export const HOOK_SECRET = "capture_hook_secret";
export const HOOK_ON = "capture_hook_on"; // desligar não apaga o endereço: você volta a ligar sem redigitar
const MAX_TRIES = 6; // ~6 tentativas espaçadas pelo cron; depois fica marcado com o erro, para você ver na lista
const BATCH = 10; // por rodada do cron, para não estourar o limite de subrequisições do Worker

export interface Payload {
  event: "contato.capturado";
  nome: string | null;
  telefone: string | null;
  email: string | null;
  instagram: string | null;
  automacao: string | null;
  automacao_id: number;
  capturado_em: string; // ISO
}

export const payloadOf = (c: Capture): Payload => ({
  event: "contato.capturado",
  nome: c.name,
  telefone: c.phone,
  email: c.email,
  instagram: c.username,
  automacao: c.automation,
  automacao_id: c.trigger_id,
  capturado_em: new Date(c.done_at ?? Date.now()).toISOString(),
});

// Um POST. Devolve o erro em texto, ou null quando a ferramenta aceitou.
export async function deliver(url: string, secret: string, p: Payload): Promise<string | null> {
  const body = JSON.stringify(p);
  const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "SmartChat/1.0" };
  if (secret) headers["X-SmartChat-Signature"] = `sha256=${await hmacHex(secret, body)}`;
  try {
    const res = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
    // 2xx = aceito. Qualquer outra coisa volta para a fila: pode ser indisponibilidade momentânea.
    return res.ok ? null : `HTTP ${res.status}`;
  } catch (e) {
    return String(e).slice(0, 200);
  }
}

// Chamada pelo cron: entrega o que terminou e ainda não foi enviado.
export async function flushHooks(d1: D1Database, now: number): Promise<number> {
  if ((await db.getSetting(d1, HOOK_ON)) === "false") return 0; // desligado pelo dono
  const url = (await db.getSetting(d1, HOOK_URL))?.trim();
  if (!url || /^https:\/\/\S+$/i.test(url) === false) return 0; // sem webhook configurado não há o que fazer
  const secret = (await db.getSetting(d1, HOOK_SECRET))?.trim() ?? "";
  const { results } = await d1
    .prepare(
      `SELECT * FROM captures WHERE done_at IS NOT NULL AND sent_at IS NULL AND phone IS NOT NULL AND tries < ?2
       ORDER BY done_at LIMIT ?1`,
    )
    .bind(BATCH, MAX_TRIES)
    .all<Capture>();
  let ok = 0;
  for (const c of results) {
    const erro = await deliver(url, secret, payloadOf(c));
    if (erro) {
      // `tries` volta a servir de contador depois que a captura fecha: aqui conta tentativas de entrega.
      await d1.prepare(`UPDATE captures SET tries = tries + 1, send_error = ?2 WHERE id = ?1`).bind(c.id, erro).run();
    } else {
      await d1.prepare(`UPDATE captures SET sent_at = ?2, send_error = NULL WHERE id = ?1`).bind(c.id, now).run();
      ok++;
    }
  }
  return ok;
}

// Um POST de teste, para o dono conferir a integração sem esperar um contato real.
export async function testHook(d1: D1Database): Promise<string | null> {
  const url = (await db.getSetting(d1, HOOK_URL))?.trim();
  if (!url) return "Nenhum webhook configurado.";
  if (!/^https:\/\/\S+$/i.test(url)) return "O endereço precisa começar com https://";
  const secret = (await db.getSetting(d1, HOOK_SECRET))?.trim() ?? "";
  return deliver(url, secret, {
    event: "contato.capturado",
    nome: "Teste SmartChat",
    telefone: "+244900000000",
    email: null,
    instagram: "teste",
    automacao: "Teste de integração",
    automacao_id: 0,
    capturado_em: new Date().toISOString(),
  });
}
