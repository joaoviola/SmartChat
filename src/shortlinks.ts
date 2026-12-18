// O encurtador: links curtos no seu próprio domínio, criados por você, com o clique registrado.
//
// É outra coisa do que `src/links.ts`. Lá o link curto é gerado por pessoa, para saber quem clicou no
// `{{SKOOL_LINK}}` de uma DM; os códigos são descartáveis e ninguém os lê. Aqui o código é seu, escolhido por você
// (`chat.joberv.online/promo`), vai na bio, no story, num cartão impresso, e o destino pode mudar sem reimprimir
// nada. Por isso são tabelas separadas: misturar as duas faria a lista encher de códigos automáticos.
//
// O código mora na raiz do domínio, que é o que faz um encurtador valer a pena. A rota é a última do roteador: só
// chega aqui o que nada mais atendeu. Ainda assim há uma lista de palavras reservadas, porque criar o código
// "admin" tiraria o console do ar para quem digitasse o endereço sem a barra.
import { CRAWLER } from "./links";

export interface ShortLink {
  code: string;
  url: string;
  title: string | null;
  folder: string | null;
  created_at: number;
  updated_at: number | null;
  archived_at: number | null;
}

export interface ShortLinkRow extends ShortLink {
  clicks: number;
  last_click: number | null;
}

// Tudo que o Worker atende na raiz. Um código igual a um destes nunca é criado: o roteador atenderia o outro
// primeiro e o link simplesmente não funcionaria, sem dizer por quê. "l", "f" e "m" são os prefixos internos.
export const RESERVED = new Set([
  "admin",
  "api",
  "auth",
  "data-deletion",
  "deauthorize",
  "f",
  "favicon.ico",
  "l",
  "login",
  "logout",
  "m",
  "manifest.webmanifest",
  "manychat",
  "meta",
  "privacy",
  "privacidade",
  "robots.txt",
  "s",
  "sw.js",
  "terms",
  "termos",
  "well-known",
]);

const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem l/I/0/O/1: o código é lido em voz alta

// Um código sorteado, para quem não quer escolher. 7 caracteres deste alfabeto dão ~3,5 bilhões de combinações.
export function newCode(len = 7, rnd: () => number = Math.random): string {
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHABET[Math.floor(rnd() * ALPHABET.length)];
  return s;
}

// O que vale como código: letras, números, hífen e sublinhado, 2 a 40 caracteres, começando por letra ou número.
// Sem ponto e sem barra, que confundiriam o roteador, e sem maiúscula obrigatória: a busca é sensível à caixa,
// como em todo encurtador, porque `/Promo` e `/promo` são endereços diferentes para o navegador.
export function codeProblem(code: string): string | null {
  const c = code.trim();
  if (!c) return "Escolha um código ou deixe em branco para sortear um.";
  if (c.length < 2) return "O código precisa de pelo menos 2 caracteres.";
  if (c.length > 40) return "O código não pode passar de 40 caracteres.";
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(c)) return "Use só letras, números, hífen e sublinhado, começando por letra ou número.";
  if (RESERVED.has(c.toLowerCase())) return `"${c}" é um endereço do próprio app e não pode virar link.`;
  return null;
}

// O destino. Sem esquema vira https, que é o que a pessoa quis dizer ao colar "exemplo.com/pagina".
export function cleanUrl(raw: string): { ok: true; url: string } | { ok: false; why: string } {
  const t = raw.trim();
  if (!t) return { ok: false, why: "Cole o endereço de destino." };
  if (t.length > 2000) return { ok: false, why: "Esse endereço é longo demais." };
  const comEsquema = /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
  let u: URL;
  try {
    u = new URL(comEsquema);
  } catch {
    return { ok: false, why: "Esse endereço não parece válido." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, why: "O destino precisa ser http ou https." };
  if (!u.hostname.includes(".")) return { ok: false, why: "Falta o domínio no endereço de destino." };
  return { ok: true, url: u.toString() };
}

// Aparelho, navegador e sistema a partir do User-Agent. É o bastante para a página de análise e não guarda o
// texto inteiro, que identificaria a pessoa com mais detalhe do que o número de cliques precisa.
export function deviceOf(ua: string): "celular" | "tablet" | "computador" {
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua)) return "tablet";
  if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) return "celular";
  return "computador";
}

export function browserOf(ua: string): string {
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "Facebook";
  if (/\bEdg\//i.test(ua)) return "Edge";
  if (/OPR\/|Opera/i.test(ua)) return "Opera";
  if (/SamsungBrowser/i.test(ua)) return "Samsung";
  if (/Firefox\//i.test(ua)) return "Firefox";
  if (/Chrome\//i.test(ua)) return "Chrome";
  if (/Safari\//i.test(ua)) return "Safari";
  return "Outro";
}

export function osOf(ua: string): string {
  if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "Outro";
}

// De onde veio o clique. O Instagram não manda referer no app, então na prática a origem mais comum aparece pelo
// navegador ("Instagram"); quando o referer vem, guarda só o domínio.
export function sourceOf(referer: string | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).hostname.replace(/^www\./, "").slice(0, 80);
  } catch {
    return null;
  }
}

export const linkByCode = (d1: D1Database, code: string): Promise<ShortLink | null> =>
  d1.prepare(`SELECT * FROM short_links WHERE code = ?1`).bind(code).first<ShortLink>();

// A lista com o número de cliques junto, numa consulta só: uma por link estouraria o limite de subrequisições.
export const listLinks = async (d1: D1Database, arquivados = false): Promise<ShortLinkRow[]> =>
  (
    await d1
      .prepare(
        `SELECT s.*, (SELECT count(*) FROM short_clicks c WHERE c.code = s.code) clicks,
                (SELECT max(c.at) FROM short_clicks c WHERE c.code = s.code) last_click
         FROM short_links s WHERE s.archived_at IS ${arquivados ? "NOT" : ""} NULL ORDER BY s.created_at DESC LIMIT 500`,
      )
      .all<ShortLinkRow>()
  ).results;

export const countLinks = async (d1: D1Database): Promise<{ ativos: number; arquivados: number; cliques: number }> => {
  const r = await d1
    .prepare(
      `SELECT (SELECT count(*) FROM short_links WHERE archived_at IS NULL) ativos,
              (SELECT count(*) FROM short_links WHERE archived_at IS NOT NULL) arquivados,
              (SELECT count(*) FROM short_clicks) cliques`,
    )
    .first<{ ativos: number; arquivados: number; cliques: number }>();
  return { ativos: r?.ativos ?? 0, arquivados: r?.arquivados ?? 0, cliques: r?.cliques ?? 0 };
};

// Cria. Devolve o erro em texto para a página mostrar, ou o link criado.
export async function createLink(
  d1: D1Database,
  o: { code: string; url: string; title: string; folder: string; now: number },
): Promise<{ ok: true; link: ShortLink } | { ok: false; why: string }> {
  const alvo = cleanUrl(o.url);
  if (!alvo.ok) return alvo;
  const code = o.code.trim() || newCode();
  const ruim = codeProblem(code);
  if (ruim) return { ok: false, why: ruim };
  if (await linkByCode(d1, code)) return { ok: false, why: `O código "${code}" já está em uso.` };
  const link = await d1
    .prepare(`INSERT INTO short_links (code, url, title, folder, created_at) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING *`)
    .bind(code, alvo.url, o.title.trim().slice(0, 120) || null, o.folder.trim().slice(0, 60) || null, o.now)
    .first<ShortLink>();
  return { ok: true, link: link! };
}

// Edita. O código não muda: quem já imprimiu o cartão não pode ver o link morrer. O destino, sim — é para isso
// que o encurtador serve.
export async function updateLink(
  d1: D1Database,
  code: string,
  o: { url: string; title: string; folder: string; now: number },
): Promise<{ ok: true } | { ok: false; why: string }> {
  const alvo = cleanUrl(o.url);
  if (!alvo.ok) return alvo;
  if (!(await linkByCode(d1, code))) return { ok: false, why: "Esse link não existe mais." };
  await d1
    .prepare(`UPDATE short_links SET url = ?2, title = ?3, folder = ?4, updated_at = ?5 WHERE code = ?1`)
    .bind(code, alvo.url, o.title.trim().slice(0, 120) || null, o.folder.trim().slice(0, 60) || null, o.now)
    .run();
  return { ok: true };
}

// Arquivar em vez de apagar: o link para de redirecionar mas os cliques que ele já teve continuam na análise.
export const archiveLink = (d1: D1Database, code: string, now: number) =>
  d1.prepare(`UPDATE short_links SET archived_at = ?2 WHERE code = ?1`).bind(code, now).run();

export const restoreLink = (d1: D1Database, code: string) =>
  d1.prepare(`UPDATE short_links SET archived_at = NULL WHERE code = ?1`).bind(code).run();

// Apagar leva os cliques junto: é o que um pedido de exclusão exige, e o que limpa um teste.
export async function deleteLink(d1: D1Database, code: string): Promise<void> {
  await d1.batch([
    d1.prepare(`DELETE FROM short_clicks WHERE code = ?1`).bind(code),
    d1.prepare(`DELETE FROM short_links WHERE code = ?1`).bind(code),
  ]);
}

// O redirecionamento. Devolve null quando o código não existe ou está arquivado, e aí quem decide é o roteador
// (hoje manda para a porta da frente do app): daqui não sai tela de erro nenhuma.
export async function handleShort(req: Request, d1: D1Database, code: string, now: number): Promise<Response | null> {
  const link = await linkByCode(d1, code);
  if (!link || link.archived_at) return null;
  const ua = req.headers.get("User-Agent") ?? "";
  // O robô de prévia do Instagram e do WhatsApp abre todo link colado numa conversa: contar isso inflaria tudo.
  if (!CRAWLER.test(ua)) {
    const cf = (req as Request & { cf?: { country?: string; city?: string } }).cf;
    await d1
      .prepare(`INSERT INTO short_clicks (code, at, country, city, referer, device, browser, os) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
      .bind(code, now, cf?.country ?? null, cf?.city ?? null, sourceOf(req.headers.get("Referer")), deviceOf(ua), browserOf(ua), osOf(ua))
      .run();
  }
  // 302 e nunca em cache: o destino pode mudar a qualquer momento e o navegador tem de voltar a perguntar.
  return new Response(null, { status: 302, headers: { Location: link.url, "Cache-Control": "no-store, no-cache, must-revalidate" } });
}
