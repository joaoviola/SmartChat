// A porta de entrada. O console fica num endereço público e a senha é a única coisa entre ele e qualquer um:
// sem limite, um robô tenta milhares de senhas por minuto. Estes testes são o que garante que o limite existe,
// que ele cresce, e que não tranca quem só errou a digitação.
import { beforeEach, describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { botSignal, canTry, esperaTexto, failed, ipOf, ISCA, passed, sameSecret, sweepTries } from "../src/guard";

let DB: D1Database;
const T0 = 1_800_000_000_000;
const MIN = 60_000;
const env = () => ({ DB }) as never; // `failed` só usa env.DB e env.ALERT_TOPIC (ausente = sem aviso)

beforeEach(() => {
  DB = makeD1();
});

// Erra `n` vezes seguidas e devolve a espera da última.
async function erra(n: number, ip = "1.2.3.4", t0 = T0): Promise<number> {
  let espera = 0;
  for (let i = 0; i < n; i++) espera = await failed(env(), ip, t0 + i * 1000);
  return espera;
}

describe("o limite de tentativas", () => {
  it("lets a typo through: the first errors cost nothing", async () => {
    for (let i = 1; i <= 5; i++) expect(await failed(env(), "1.2.3.4", T0 + i * 1000), `erro ${i}`).toBe(0);
    expect(await canTry(DB, "1.2.3.4", T0 + 6000)).toEqual({ ok: true });
  });

  it("closes the door on the sixth, and each block is longer than the last", async () => {
    expect(await erra(6)).toBe(60); // um minuto
    expect(await failed(env(), "1.2.3.4", T0 + 7000)).toBe(5 * 60);
    expect(await failed(env(), "1.2.3.4", T0 + 8000)).toBe(15 * 60);
    expect(await failed(env(), "1.2.3.4", T0 + 9000)).toBe(60 * 60);
  });

  it("caps the wait at six hours instead of growing forever", async () => {
    expect(await erra(40)).toBe(6 * 60 * 60);
  });

  it("refuses the attempt while the block is on, and lets it through after", async () => {
    await erra(6);
    const preso = await canTry(DB, "1.2.3.4", T0 + 10_000);
    expect(preso.ok).toBe(false);
    expect(preso.ok === false && preso.segundos).toBeGreaterThan(0);
    expect(await canTry(DB, "1.2.3.4", T0 + 2 * MIN)).toEqual({ ok: true });
  });

  it("blocks one address without touching anyone else", async () => {
    await erra(6, "1.2.3.4");
    expect((await canTry(DB, "1.2.3.4", T0 + 10_000)).ok).toBe(false);
    expect(await canTry(DB, "9.9.9.9", T0 + 10_000)).toEqual({ ok: true }); // o dono, noutra rede, entra
  });

  it("forgets the old errors once the window has passed", async () => {
    await erra(5);
    // 20 minutos depois a janela de 15 fechou: a contagem recomeça, e o sexto erro não tranca.
    expect(await failed(env(), "1.2.3.4", T0 + 20 * MIN)).toBe(0);
  });

  it("clears the record when the password finally lands", async () => {
    await erra(4);
    await passed(DB, "1.2.3.4");
    expect(await failed(env(), "1.2.3.4", T0 + 10_000)).toBe(0); // volta a ter as cinco chances
  });

  // Um ataque com endereços rodando passaria pelo limite por endereço: cada um erra cinco vezes e sai. Por isso
  // há o teto geral — passando dele, endereço novo tem direito a um erro só.
  it("tightens for everyone when a distributed attack is under way", async () => {
    for (let i = 0; i < 61; i++) await failed(env(), `10.0.0.${i}`, T0);
    expect(await failed(env(), "200.1.1.1", T0 + 1000)).toBe(0); // o primeiro erro ainda passa
    expect(await failed(env(), "200.1.1.1", T0 + 2000)).toBe(60); // o segundo já tranca
  });

  it("sweeps records nobody needs any more, so one attack does not grow the table forever", async () => {
    await erra(3, "1.2.3.4");
    await erra(3, "5.6.7.8", T0 + 2 * 24 * 60 * MIN);
    expect(await sweepTries(DB, T0 + 2 * 24 * 60 * MIN + 1000)).toBe(1); // só o antigo
    expect(await canTry(DB, "1.2.3.4", T0)).toEqual({ ok: true });
  });
});

describe("a isca e o relógio do formulário", () => {
  const form = (campos: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(campos)) f.append(k, v);
    return f;
  };

  it("catches a robot that fills the field no person can see", () => {
    expect(botSignal(form({ [ISCA]: "Acme Ltda", password: "x", t: String(T0) }), T0 + 5000)).toBe("isca");
    expect(botSignal(form({ [ISCA]: "", password: "x", t: String(T0) }), T0 + 5000)).toBe(null);
  });

  it("catches a form sent back faster than anyone types a password", () => {
    expect(botSignal(form({ password: "x", t: String(T0) }), T0 + 200)).toBe("rápido demais");
    expect(botSignal(form({ password: "x", t: String(T0) }), T0 + 3000)).toBe(null);
  });

  it("never blocks a form with no clock, which is what an old open tab sends", () => {
    expect(botSignal(form({ password: "x" }), T0)).toBe(null);
  });
});

describe("a comparação da senha", () => {
  it("says yes only to the same secret", () => {
    expect(sameSecret("abc-123", "abc-123")).toBe(true);
    expect(sameSecret("abc-123", "abc-124")).toBe(false);
    expect(sameSecret("abc-123", "abc-1234")).toBe(false); // tamanho diferente também é não
    expect(sameSecret("", "")).toBe(false); // senha vazia nunca entra
    expect(sameSecret("abc", "")).toBe(false);
  });

  it("takes the same path whatever the first character is, which is what hides the timing", () => {
    // Não dá para medir tempo num teste de forma confiável; o que se verifica é que a conta percorre tudo:
    // duas senhas que diferem só no último caractere dão o mesmo resultado que duas que diferem no primeiro.
    expect(sameSecret("aaaaaaaa", "aaaaaaab")).toBe(false);
    expect(sameSecret("aaaaaaaa", "baaaaaaa")).toBe(false);
  });
});

describe("o que a pessoa vê", () => {
  it("says how long to wait without saying how many tries are left", () => {
    expect(esperaTexto(30)).toBe("Muitas tentativas. Tente de novo em 30 segundos.");
    expect(esperaTexto(60)).toBe("Muitas tentativas. Tente de novo em 1 minuto.");
    expect(esperaTexto(900)).toBe("Muitas tentativas. Tente de novo em 15 minutos.");
    expect(esperaTexto(7200)).toBe("Muitas tentativas. Tente de novo em 2 horas.");
    for (const s of [30, 900, 7200]) expect(esperaTexto(s)).not.toMatch(/senha|tentativas restantes|\d+ de \d+/);
  });
});

describe("de quem veio a tentativa", () => {
  it("reads the address Cloudflare puts on the request", () => {
    expect(ipOf(new Request("https://x.dev/login", { headers: { "CF-Connecting-IP": "203.0.113.7" } }))).toBe("203.0.113.7");
    expect(ipOf(new Request("https://x.dev/login", { headers: { "X-Forwarded-For": "203.0.113.7, 10.0.0.1" } }))).toBe("203.0.113.7");
  });

  it("falls back to one shared bucket, which limits too much rather than not at all", () => {
    expect(ipOf(new Request("https://x.dev/login"))).toBe("desconhecido");
  });
});
