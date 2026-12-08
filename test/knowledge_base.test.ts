// Base de conhecimento: o que entra no prompt da IA, e o que o orçamento corta.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeD1 } from "./d1shim";
import { addDoc, block, BUDGET_CHARS, docs, DOC_MAX_CHARS, fetchPage, knowledgeBlock, readable, removeDoc } from "../src/knowledge_base";

let DB: D1Database;
beforeEach(async () => {
  DB = makeD1();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`).run();
});

const doc = (title: string, text: string) => ({ id: title, title, source: "colado", text, at: 1 });

describe("base de conhecimento", () => {
  it("adds, lists and removes a document", async () => {
    const a = await addDoc(DB, "Preços", "colado", "  O plano custa R$ 197.  ");
    expect((await docs(DB))[0].text).toBe("O plano custa R$ 197."); // aparado
    await addDoc(DB, "Prazos", "colado", "Entrega em 5 dias.");
    expect(await docs(DB)).toHaveLength(2);
    await removeDoc(DB, a.id);
    expect((await docs(DB)).map((d) => d.title)).toEqual(["Prazos"]);
  });

  it("caps one document so a huge paste can't swallow the prompt", async () => {
    const d = await addDoc(DB, "Gigante", "colado", "x".repeat(DOC_MAX_CHARS + 5000));
    expect(d.text).toHaveLength(DOC_MAX_CHARS);
  });

  it("drops whole documents past the budget instead of cutting mid-sentence", () => {
    const big = "y".repeat(BUDGET_CHARS - 100);
    const { text, dropped } = block([doc("Cabe", big), doc("Nao cabe", "z".repeat(1000))]);
    expect(text).toContain("Cabe");
    expect(text).not.toContain("zzz");
    expect(dropped).toEqual(["Nao cabe"]); // dito em voz alta para o dono enxugar
  });

  it("survives a corrupted row rather than breaking every reply", async () => {
    await addDoc(DB, "Boa", "colado", "vale");
    await DB.prepare(`INSERT INTO settings (key, value) VALUES ('kdoc:quebrado', 'nao e json')`).run();
    expect((await docs(DB)).map((d) => d.title)).toEqual(["Boa"]);
    expect(await knowledgeBlock(DB)).toContain("vale");
  });

  it("builds nothing when there is nothing, so the prompt stays clean", async () => {
    expect(await knowledgeBlock(DB)).toBe("");
  });

  it("strips markup down to readable text", () => {
    const out = readable("<html><head><style>p{color:red}</style><script>alert(1)</script></head><body><h1>Preços</h1><p>R$ 197 &amp; sem taxa</p></body></html>");
    expect(out).toContain("Preços");
    expect(out).toContain("R$ 197 & sem taxa");
    expect(out).not.toContain("alert");
    expect(out).not.toContain("color:red");
  });

  it("refuses a PDF URL with a usable instruction instead of storing bytes", async () => {
    vi.stubGlobal("fetch", async () => new Response("%PDF-1.4 binário", { headers: { "Content-Type": "application/pdf" } }));
    const r = await fetchPage("https://site.com/tabela.pdf");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.why).toContain("copie o texto");
    vi.unstubAllGlobals();
  });

  it("takes the title and text from a fetched page, and refuses anything not https", async () => {
    vi.stubGlobal("fetch", async () => new Response("<title>Tabela</title><body><p>R$ 197</p></body>", { headers: { "Content-Type": "text/html" } }));
    const r = await fetchPage("https://site.com/precos");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.title).toBe("Tabela");
    expect(r.text).toContain("R$ 197");
    vi.unstubAllGlobals();

    expect((await fetchPage("http://inseguro.com")).ok).toBe(false);
  });
});
