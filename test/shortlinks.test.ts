// O encurtador. O código mora na raiz do domínio, então o risco real não é o redirecionamento — é um código
import { readFileSync } from "node:fs";
// criado com o nome de uma página do próprio app, que mataria o console para quem digitasse o endereço.
import { beforeEach, describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import {
  archiveLink,
  clicksByDay,
  clicksCsv,
  clickRows,
  groupTotals,
  topBy,
  browserOf,
  cleanUrl,
  codeProblem,
  countLinks,
  createLink,
  deleteLink,
  deviceOf,
  handleShort,
  linkByCode,
  listLinks,
  newCode,
  osOf,
  RESERVED,
  restoreLink,
  sourceOf,
  updateLink,
} from "../src/shortlinks";

let DB: D1Database;
const T0 = 1_800_000_000_000;
const BOM = "﻿";

const pedir = (code: string, h: Record<string, string> = {}) =>
  new Request(`https://chat.joberv.online/${code}`, { headers: { "User-Agent": "Mozilla/5.0 (iPhone) Safari/605", ...h } });

beforeEach(async () => {
  DB = makeD1();
});

describe("o código do link", () => {
  it("refuses every path the app itself answers, which would otherwise shadow a page", () => {
    for (const r of RESERVED) expect(codeProblem(r), `"${r}" devia ser recusado`).not.toBe(null);
    // As que parecem um código comum são recusadas por nome, inclusive disfarçadas de maiúscula.
    for (const r of ["admin", "login", "logout", "auth", "meta", "termos", "privacidade", "manychat"]) {
      expect(codeProblem(r)).toContain("endereço do próprio app");
      expect(codeProblem(r.toUpperCase())).toContain("endereço do próprio app");
    }
    // As com ponto caem antes disso, no formato: ponto nenhum vira código.
    expect(codeProblem("sw.js")).toContain("começando por letra ou número");
    // E as de uma letra ("l", "f", "m") caem no tamanho mínimo, então também nunca chegam a existir.
    expect(codeProblem("l")).toContain("2 caracteres");
  });

  // A trava: uma rota nova no roteador sem a palavra em RESERVED deixaria o dono criar um link que a tapa.
  it("has every first path segment of the router in RESERVED", () => {
    const idx = readFileSync("src/index.ts", "utf8");
    const segmentos = new Set<string>();
    for (const m of idx.matchAll(/pathname (?:===|\.startsWith\()\s*"\/([A-Za-z0-9_.-]+)/g)) segmentos.add(m[1]);
    const faltando = [...segmentos].filter((s) => !RESERVED.has(s.toLowerCase()));
    expect(faltando, `estas rotas podem ser tapadas por um link curto: adicione a RESERVED em src/shortlinks.ts`).toEqual([]);
  });

  it("asks for letters, numbers, hyphen and underscore, and a sane length", () => {
    expect(codeProblem("promo-natal_2")).toBe(null);
    expect(codeProblem("a")).toContain("2 caracteres");
    expect(codeProblem("a".repeat(41))).toContain("40 caracteres");
    expect(codeProblem("-promo")).toContain("começando por letra ou número");
    expect(codeProblem("pro mo")).toContain("começando por letra ou número");
    expect(codeProblem("promo.html")).toContain("começando por letra ou número"); // o ponto confundiria o roteador
    expect(codeProblem("")).toContain("deixe em branco para sortear");
  });

  it("sorteia um código que dá para ditar ao telefone: sem l, I, 0, O nem 1", () => {
    const c = newCode(200);
    expect(c).toHaveLength(200);
    expect(c).not.toMatch(/[lI0O1]/);
    expect(codeProblem(newCode())).toBe(null);
  });
});

describe("o destino", () => {
  it("assumes https when the owner pastes a bare domain", () => {
    expect(cleanUrl("exemplo.com/pagina")).toEqual({ ok: true, url: "https://exemplo.com/pagina" });
  });

  it("keeps the query string, which is where a campaign tag lives", () => {
    const r = cleanUrl("https://exemplo.com/p?utm_source=insta&x=1");
    expect(r.ok && r.url).toBe("https://exemplo.com/p?utm_source=insta&x=1");
  });

  it("refuses what is not a web address", () => {
    expect(cleanUrl("javascript:alert(1)").ok).toBe(false); // nada de esquema que executa
    expect(cleanUrl("mailto:eu@exemplo.com").ok).toBe(false);
    expect(cleanUrl("localhost").ok).toBe(false); // sem domínio não leva a lugar nenhum
    expect(cleanUrl("").ok).toBe(false);
  });
});

describe("criar, editar e arquivar", () => {
  it("creates a link that answers on its code", async () => {
    const r = await createLink(DB, { code: "promo", url: "exemplo.com/promo", title: "Promo", folder: "", now: T0 });
    expect(r.ok).toBe(true);
    expect((await linkByCode(DB, "promo"))?.url).toBe("https://exemplo.com/promo");
  });

  it("refuses a code already taken, instead of overwriting someone's printed card", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    const r = await createLink(DB, { code: "promo", url: "exemplo.com/b", title: "", folder: "", now: T0 });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.why).toContain("já está em uso");
  });

  it("changes the destination and keeps the code, which is the whole point", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/antigo", title: "", folder: "", now: T0 });
    expect(await updateLink(DB, "promo", { url: "exemplo.com/novo", title: "Novo", folder: "", now: T0 + 1 })).toEqual({ ok: true });
    const l = await linkByCode(DB, "promo");
    expect([l?.code, l?.url, l?.title]).toEqual(["promo", "https://exemplo.com/novo", "Novo"]);
  });

  it("archives without losing the clicks, and restores", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await handleShort(pedir("promo"), DB, "promo", T0 + 1);

    await archiveLink(DB, "promo", T0 + 2);
    expect(await handleShort(pedir("promo"), DB, "promo", T0 + 3)).toBe(null); // parou de redirecionar
    expect(await listLinks(DB)).toEqual([]);
    expect((await listLinks(DB, true)).map((l) => l.code)).toEqual(["promo"]);
    expect((await listLinks(DB, true))[0].clicks).toBe(1); // o clique continua lá

    await restoreLink(DB, "promo");
    expect((await handleShort(pedir("promo"), DB, "promo", T0 + 4))?.status).toBe(302);
  });

  it("takes the clicks with it when the link is deleted", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await handleShort(pedir("promo"), DB, "promo", T0 + 1);
    await deleteLink(DB, "promo");
    expect(await countLinks(DB)).toEqual({ ativos: 0, arquivados: 0, cliques: 0 });
  });

  it("counts the clicks of each link in the list, in one query", async () => {
    await createLink(DB, { code: "aa", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await createLink(DB, { code: "bb", url: "exemplo.com/b", title: "", folder: "", now: T0 + 1 });
    await handleShort(pedir("aa"), DB, "aa", T0 + 2);
    await handleShort(pedir("aa"), DB, "aa", T0 + 3);

    const linhas = await listLinks(DB);
    expect(linhas.map((l) => [l.code, l.clicks])).toEqual([
      ["bb", 0],
      ["aa", 2],
    ]); // mais novo primeiro
    expect(linhas[1].last_click).toBe(T0 + 3);
  });
});

describe("o redirecionamento", () => {
  it("sends a 302 that is never cached, because the destination can change", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    const r = (await handleShort(pedir("promo"), DB, "promo", T0 + 1))!;
    expect(r.status).toBe(302);
    expect(r.headers.get("Location")).toBe("https://exemplo.com/a");
    expect(r.headers.get("Cache-Control")).toContain("no-store");
  });

  it("hands an unknown code back to the router instead of answering a 404 of its own", async () => {
    expect(await handleShort(pedir("nada"), DB, "nada", T0)).toBe(null);
  });

  it("does not count the preview Instagram and WhatsApp fetch by themselves", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await handleShort(pedir("promo", { "User-Agent": "facebookexternalhit/1.1" }), DB, "promo", T0 + 1);
    expect((await listLinks(DB))[0].clicks).toBe(0);
    expect((await handleShort(pedir("promo", { "User-Agent": "facebookexternalhit/1.1" }), DB, "promo", T0 + 2))?.status).toBe(302); // mas redireciona
  });

  it("records where the click came from, without keeping the whole User-Agent", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await handleShort(
      new Request("https://chat.joberv.online/promo", {
        headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Instagram 300.0", Referer: "https://www.instagram.com/p/abc" },
      }),
      DB,
      "promo",
      T0 + 1,
    );
    const c = await DB.prepare(`SELECT * FROM short_clicks`).first<{ device: string; browser: string; os: string; referer: string }>();
    expect([c?.device, c?.browser, c?.os, c?.referer]).toEqual(["celular", "Instagram", "iOS", "instagram.com"]);
  });
});

describe("de onde veio o clique", () => {
  it("tells a phone from a tablet from a computer", () => {
    expect(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148")).toBe("celular");
    expect(deviceOf("Mozilla/5.0 (Linux; Android 13; SM-S918B) Mobile Safari")).toBe("celular");
    expect(deviceOf("Mozilla/5.0 (iPad; CPU OS 17_0) Safari")).toBe("tablet");
    expect(deviceOf("Mozilla/5.0 (Linux; Android 13; SM-X700) Safari")).toBe("tablet"); // Android sem "Mobile"
    expect(deviceOf("Mozilla/5.0 (Windows NT 10.0; Win64) Chrome/120")).toBe("computador");
  });

  it("names the in-app browsers, which is where most of your traffic is", () => {
    expect(browserOf("Mozilla/5.0 (iPhone) Instagram 300.0.0.0")).toBe("Instagram");
    expect(browserOf("Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/400]")).toBe("Facebook");
    expect(browserOf("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537")).toBe("Chrome");
    expect(browserOf("Mozilla/5.0 (Macintosh) Version/17 Safari/605")).toBe("Safari");
    expect(osOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macOS");
  });

  it("keeps only the domain of the referer", () => {
    expect(sourceOf("https://www.instagram.com/p/abc?x=1")).toBe("instagram.com");
    expect(sourceOf(null)).toBe(null);
    expect(sourceOf("nao-e-url")).toBe(null);
  });
});

describe("as contas da análise", () => {
  const dia = (d: number) => T0 + d * 24 * 60 * 60 * 1000;

  it("fills the days with no clicks, so the chart never lies about a gap", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await handleShort(pedir("promo"), DB, "promo", dia(6));
    await handleShort(pedir("promo"), DB, "promo", dia(6) + 1000);

    const pontos = await clicksByDay(DB, { dias: 7, off: 0, now: dia(6) + 2000 });
    expect(pontos).toHaveLength(7); // sete pontos, não dois
    expect(pontos.map((p) => p.n)).toEqual([0, 0, 0, 0, 0, 0, 2]);
  });

  it("counts a click on the owner's day, not on UTC's", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    // 23h30 em UTC. Para quem está 3 horas à frente (fuso -180 min) já é o dia seguinte.
    const meiaNoiteUtc = Math.floor(T0 / 86_400_000) * 86_400_000;
    await handleShort(pedir("promo"), DB, "promo", meiaNoiteUtc + 23.5 * 3_600_000);

    const utc = await clicksByDay(DB, { dias: 2, off: 0, now: meiaNoiteUtc + 23.9 * 3_600_000 });
    const adiante = await clicksByDay(DB, { dias: 2, off: -3 * 3_600_000, now: meiaNoiteUtc + 23.9 * 3_600_000 });
    expect(utc.at(-1)?.n).toBe(1); // ainda hoje em UTC
    expect(adiante.at(-1)?.n).toBe(1); // já é o dia seguinte lá, e o clique acompanha
    expect(adiante.at(-2)?.n).toBe(0);
  });

  it("ranks where the clicks came from, and keeps the direct ones as an empty key", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await handleShort(pedir("promo", { Referer: "https://www.instagram.com/p/a" }), DB, "promo", T0 + 1);
    await handleShort(pedir("promo", { Referer: "https://instagram.com/p/b" }), DB, "promo", T0 + 2);
    await handleShort(pedir("promo"), DB, "promo", T0 + 3);

    expect(await topBy(DB, "referer")).toEqual([
      { k: "instagram.com", n: 2 },
      { k: "", n: 1 },
    ]);
  });

  it("scopes every count to one link when asked", async () => {
    await createLink(DB, { code: "aa", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await createLink(DB, { code: "bb", url: "exemplo.com/b", title: "", folder: "", now: T0 });
    await handleShort(pedir("aa"), DB, "aa", T0 + 1);
    await handleShort(pedir("bb"), DB, "bb", T0 + 2);
    await handleShort(pedir("bb"), DB, "bb", T0 + 3);

    expect((await clicksByDay(DB, { dias: 1, off: 0, now: T0 + 4, code: "bb" }))[0].n).toBe(2);
    expect((await topBy(DB, "device", { code: "aa" }))[0]).toEqual({ k: "celular", n: 1 });
  });

  it("adds up a campaign and a folder across their links", async () => {
    await createLink(DB, { code: "aa", url: "exemplo.com/a", title: "", folder: "Clientes", campaign: "Natal", now: T0 });
    await createLink(DB, { code: "bb", url: "exemplo.com/b", title: "", folder: "Clientes", campaign: "Natal", now: T0 });
    await createLink(DB, { code: "cc", url: "exemplo.com/c", title: "", folder: "", campaign: "", now: T0 });
    await handleShort(pedir("aa"), DB, "aa", T0 + 1);
    await handleShort(pedir("bb"), DB, "bb", T0 + 2);
    await handleShort(pedir("cc"), DB, "cc", T0 + 3);

    expect(await groupTotals(DB, "campaign")).toEqual([{ k: "Natal", links: 2, n: 2 }]); // o sem campanha fica de fora
    expect(await groupTotals(DB, "folder")).toEqual([{ k: "Clientes", links: 2, n: 2 }]);
    expect((await listLinks(DB, false, { campaign: "Natal" })).map((l) => l.code).sort()).toEqual(["aa", "bb"]);
  });

  it("writes a CSV Portuguese Excel opens, with the direct clicks named", async () => {
    await createLink(DB, { code: "promo", url: "exemplo.com/a", title: "", folder: "", now: T0 });
    await handleShort(pedir("promo"), DB, "promo", T0 + 1);
    const csv = clicksCsv(await clickRows(DB));
    expect(csv.startsWith(BOM)).toBe(true); // sem isto o Excel come os acentos
    const CRLF = String.fromCharCode(13, 10);
    expect(csv.split(CRLF)[0]).toBe(BOM + "link;quando;pais;cidade;origem;aparelho;navegador;sistema");
    expect(csv).toContain('"direto"'); // sem referer, a célula diz o que aconteceu
    expect(csv).toContain('"celular"');
  });
});
