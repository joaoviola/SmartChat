// Vários links seus, cada um com um nome. Nas automações e nas respostas da IA, {{LINK:nome}} vira a URL daquele
// link na hora do envio, do mesmo jeito que {{GUIDE_LINK:<id>}} já fazia com os materiais gratuitos.
//
// {{SKOOL_LINK}} continua funcionando exatamente como antes e aponta para o link principal (Configurações → Seu
// link). Automação publicada antes disso não muda de comportamento: o que existia segue válido, isto só acrescenta.
//
// Mora no setting `named_links` como JSON, não em tabela própria: são poucos, lidos junto com o resto das
// Configurações, e assim não é preciso migração.
import * as db from "./db";

export interface NamedLink {
  name: string;
  url: string;
}

export const LINK_TAG = /\{\{LINK:([^}]+)\}\}/g;

const clean = (s: string) => s.trim().replace(/\s+/g, " ");
export const sameName = (a: string, b: string) => clean(a).toLowerCase() === clean(b).toLowerCase();

export async function namedLinks(d1: D1Database): Promise<NamedLink[]> {
  try {
    const raw = JSON.parse((await db.getSetting(d1, "named_links")) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x): x is NamedLink => Boolean(x) && typeof (x as NamedLink).name === "string" && typeof (x as NamedLink).url === "string")
      .map((x) => ({ name: clean(x.name).slice(0, 40), url: x.url.trim().slice(0, 500) }))
      .filter((x) => x.name && /^https:\/\/\S+$/i.test(x.url));
  } catch {
    return [];
  }
}

export async function saveNamedLinks(d1: D1Database, links: NamedLink[]): Promise<void> {
  const out: NamedLink[] = [];
  for (const l of links) {
    const name = clean(l.name).slice(0, 40);
    const url = l.url.trim().slice(0, 500);
    if (!name || !/^https:\/\/\S+$/i.test(url)) continue;
    if (out.some((x) => sameName(x.name, name))) continue; // o primeiro com aquele nome fica
    out.push({ name, url });
  }
  await db.setSetting(d1, "named_links", JSON.stringify(out.slice(0, 50)));
}

// O mapa que fillLink usa: nome em minúsculas -> URL.
export const linkMap = (links: NamedLink[]): Record<string, string> => Object.fromEntries(links.map((l) => [clean(l.name).toLowerCase(), l.url]));

export const mapFor = async (d1: D1Database): Promise<Record<string, string>> => linkMap(await namedLinks(d1));

// Os nomes citados num texto, para o editor avisar quando um {{LINK:...}} não existe.
export const namesIn = (text: string): string[] => [...text.matchAll(LINK_TAG)].map((m) => clean(m[1]));
