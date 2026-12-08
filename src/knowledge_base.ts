// Base de conhecimento: documentos que a IA lê junto com o roteiro para responder dúvidas sobre o negócio.
// Três origens — texto colado, arquivo .txt/.md, ou uma página do seu site buscada pela URL.
//
// Mora no D1 em settings, uma linha por documento (`kdoc:<id>`), como named_links faz. Sem migração nova: migração
// é justamente o que costuma conflitar no `npm run update`.
//
// O limite de caracteres não é capricho. Tudo isto entra no prompt de CADA resposta, e a Meta espera resposta
// automática em até 30 segundos. Base grande demais = resposta lenta e cara. BUDGET corta o excedente e avisa.
import * as db from "./db";

export const DOC_MAX_CHARS = 20_000; // por documento
export const BUDGET_CHARS = 60_000; // soma de tudo que vai para o prompt
export const DOC_TYPES = /^(text\/plain|text\/markdown|text\/html)$/i;

export interface Doc {
  id: string;
  title: string;
  source: string; // "colado", "arquivo: x.md" ou a URL
  text: string;
  at: number;
}

const KEY = "kdoc:";

export async function docs(d1: D1Database): Promise<Doc[]> {
  const { results } = await d1.prepare(`SELECT key, value FROM settings WHERE key LIKE 'kdoc:%' ORDER BY key`).all<{ key: string; value: string }>();
  const out: Doc[] = [];
  for (const r of results) {
    try {
      const d = JSON.parse(r.value) as Doc;
      if (d && typeof d.text === "string") out.push({ ...d, id: r.key.slice(KEY.length) });
    } catch {
      // uma linha corrompida nunca derruba o envio: ela some da lista e as outras seguem
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

export async function addDoc(d1: D1Database, title: string, source: string, text: string): Promise<Doc> {
  const clean = text.replace(/\r\n/g, "\n").trim().slice(0, DOC_MAX_CHARS);
  const doc: Doc = { id: crypto.randomUUID().slice(0, 12), title: title.trim().slice(0, 80) || "Sem título", source: source.slice(0, 300), text: clean, at: Date.now() };
  await db.setSetting(d1, `${KEY}${doc.id}`, JSON.stringify(doc));
  return doc;
}

export async function removeDoc(d1: D1Database, id: string): Promise<void> {
  if (!/^[A-Za-z0-9-]{1,40}$/.test(id)) return;
  await d1.prepare(`DELETE FROM settings WHERE key = ?1`).bind(`${KEY}${id}`).run();
}

// Tira marcação e deixa o texto legível. Serve tanto para HTML buscado de um site quanto para um .html enviado.
export function readable(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type FetchResult = { ok: true; title: string; text: string } | { ok: false; why: string };

// Busca uma página do seu site. Só https, e o que volta é texto: nada é executado.
export async function fetchPage(url: string): Promise<FetchResult> {
  if (!/^https:\/\/\S+$/i.test(url.trim())) return { ok: false, why: "Cole um endereço que comece com https://" };
  let res: Response;
  try {
    res = await fetch(url.trim(), { headers: { "User-Agent": "FewChat/1.0" }, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    return { ok: false, why: `Não deu para abrir essa página (${String(e).slice(0, 80)}).` };
  }
  if (!res.ok) return { ok: false, why: `A página respondeu ${res.status}.` };
  const type = res.headers.get("Content-Type") ?? "";
  if (/pdf/i.test(type)) return { ok: false, why: "PDF ainda não dá: abra o arquivo, copie o texto e cole aqui." };
  const body = await res.text();
  const text = /html/i.test(type) ? readable(body) : body.trim();
  if (!text) return { ok: false, why: "Essa página não trouxe texto nenhum." };
  const title = body.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ?? new URL(url).hostname;
  return { ok: true, title: title.slice(0, 80), text: text.slice(0, DOC_MAX_CHARS) };
}

// O bloco que vai no prompt, cortado no orçamento. O corte é por documento inteiro, nunca no meio de uma frase,
// e o que ficou de fora é dito em voz alta para o dono poder enxugar a base.
export function block(all: Doc[]): { text: string; dropped: string[] } {
  const parts: string[] = [];
  const dropped: string[] = [];
  let used = 0;
  for (const d of all) {
    const piece = `## ${d.title}\n${d.text}`;
    if (used + piece.length > BUDGET_CHARS) {
      dropped.push(d.title);
      continue;
    }
    parts.push(piece);
    used += piece.length;
  }
  return { text: parts.length ? `# Sobre o negócio (responda a partir daqui, nunca invente)\n${parts.join("\n\n")}` : "", dropped };
}

export async function knowledgeBlock(d1: D1Database): Promise<string> {
  return block(await docs(d1)).text;
}
