// Treinar a IA pelo painel. Os marcadores <<FILL: ...>> que `src/prompt.ts` e `src/knowledge.ts` trazem viram
// perguntas no console: a dica dentro do marcador é o enunciado, a resposta mora no D1 (setting `train:<slot>`) e o
// prompt é montado na hora do envio. O dono nunca precisa abrir um arquivo .ts.
//
// Por que derivar do template em vez de uma lista fixa de perguntas: quando o upstream muda o roteiro, o formulário
// acompanha sozinho. O preço é que a chave de cada resposta é a posição do marcador, então uma atualização que
// reordene os marcadores desencontra as respostas — `npm run check` mostra o que ficou em branco depois.
import * as db from "./db";
import { KNOWLEDGE } from "./knowledge";
import { SYSTEM_PROMPT } from "./prompt";

const SLOT = /<<FILL:?([^>]*)>>/g;

export interface Slot {
  key: string; // `p0`, `k3`: a origem e a posição do marcador
  hint: string; // o enunciado, como está escrito no template
  long: boolean; // dicas que pedem várias linhas viram textarea
}

const LONG = /\b(lines?|messages|sentences|one per line|verbatim|list|results)\b/i;

export function slotsOf(text: string, prefix: string): Slot[] {
  return [...text.matchAll(SLOT)].map((m, i) => {
    const hint = m[1].trim().replace(/^\.\.\.$/, "");
    return { key: `${prefix}${i}`, hint, long: LONG.test(hint) || hint.length > 90 };
  });
}

export const slots = (): Slot[] => [...slotsOf(SYSTEM_PROMPT, "p"), ...slotsOf(KNOWLEDGE, "k")];

export async function answers(d1: D1Database): Promise<Record<string, string>> {
  const { results } = await d1.prepare(`SELECT key, value FROM settings WHERE key LIKE 'train:%'`).all<{ key: string; value: string }>();
  return Object.fromEntries(results.map((r) => [r.key.slice(6), r.value]));
}

export async function saveAnswers(d1: D1Database, given: Record<string, string>): Promise<void> {
  const rows = slots()
    .filter((s) => given[s.key] !== undefined)
    .map((s) => d1.prepare(`INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(`train:${s.key}`, given[s.key].trim()));
  if (rows.length) await d1.batch(rows);
}

// Troca cada marcador pela resposta. Um marcador sem resposta fica como está, e é isso que `aiBlocker` enxerga
// para continuar segurando a IA até o roteiro estar inteiro.
export function fill(text: string, prefix: string, given: Record<string, string>): string {
  let i = -1;
  return text.replace(SLOT, (whole) => {
    i++;
    const v = given[`${prefix}${i}`]?.trim();
    return v ? v : whole;
  });
}

export async function script(d1: D1Database): Promise<{ prompt: string; knowledge: string }> {
  const given = await answers(d1);
  return { prompt: fill(SYSTEM_PROMPT, "p", given), knowledge: fill(KNOWLEDGE, "k", given) };
}
