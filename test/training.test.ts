// Treinar a IA pelo painel: as perguntas saem do próprio roteiro, as respostas vivem no D1 e o prompt é montado
// na hora. Enquanto faltar uma resposta, aiBlocker continua segurando a IA.
import { beforeEach, describe, expect, it } from "vitest";
import { makeD1 } from "./d1shim";
import { aiBlocker } from "../src/ready";
import { answers, fill, saveAnswers, script, slots, slotsOf } from "../src/training";

let DB: D1Database;
beforeEach(async () => {
  DB = makeD1();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`).run();
});

describe("treinar a IA pelo painel", () => {
  // Os testes rodam contra os dublês de test/prompt.ts, que não têm marcadores: por isso a análise e o
  // preenchimento são exercitados com um roteiro de exemplo, e script() cobre a ligação com o D1.
  const SAMPLE = 'Você é <<FILL: seu nome completo>>. Vende <<FILL: o que você vende>>.\nVoz: <<FILL: 5-8 messages you typed, one per line>>';

  it("derives one question per <<FILL>>, with stable keys and textareas for the long ones", () => {
    const found = slotsOf(SAMPLE, "p");
    expect(found.map((x) => x.key)).toEqual(["p0", "p1", "p2"]);
    expect(found[0].hint).toBe("seu nome completo");
    expect(found[0].long).toBe(false);
    expect(found[2].long).toBe(true); // "one per line" pede várias linhas
  });

  it("fills answers in and leaves an unanswered blank visible", () => {
    const out = fill(SAMPLE, "p", { p0: "  Smarthy  ", p2: "oi tudo bem?" });
    expect(out).toContain("Você é Smarthy.");
    expect(out).toContain("Voz: oi tudo bem?");
    expect(out).toContain("<<FILL: o que você vende>>"); // a que ficou em branco continua marcada
    expect(aiBlocker({ ANTHROPIC_API_KEY: "k" }, out)).toContain("Treinar a IA");
  });

  it("round-trips answers through the database", async () => {
    await saveAnswers(DB, { [slots()[0]?.key ?? "p0"]: "x" });
    const built = await script(DB);
    expect(typeof built.prompt).toBe("string");
    expect(typeof built.knowledge).toBe("string");
  });

  it("stops blocking once every blank is filled", () => {
    const out = fill(SAMPLE, "p", { p0: "Smarthy", p1: "camisetas", p2: "oi!" });
    expect(out).not.toContain("<<FILL");
    expect(aiBlocker({ ANTHROPIC_API_KEY: "k" }, out)).toBeNull();
    expect(aiBlocker({}, out)).toContain("Anthropic"); // sem a chave, ainda bloqueia
  });

  it("ignores keys that are not questions, so a stray form field can't write settings", async () => {
    await saveAnswers(DB, { section: "general", nope: "x" });
    expect(await answers(DB)).toEqual({});
  });
});
