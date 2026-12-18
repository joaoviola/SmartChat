// Guardar uma automação em arquivo e abrir de volta. O arquivo circula: alguém monta, manda, outro carrega.
// Ou seja, o que entra aqui é texto de fora — e é por isso que a maior parte destes testes é sobre recusar.
import { describe, expect, it } from "vitest";
import { EXTENSAO, fileName, FORMATO, fromFile, toFile } from "../src/flow_file";
import { TEMPLATES } from "../src/admin_flows";
import { validate, type TriggerCfg } from "../src/graph";

const PADRAO: TriggerCfg = { source: "dm", keyword: "", media_id: null, public_reply: null };
const T0 = Date.UTC(2026, 11, 18, 10, 0, 0);

describe("guardar e abrir de volta", () => {
  it("brings back the same automation, block for block", () => {
    const g = TEMPLATES.contato.graph();
    const lido = fromFile(toFile("Promo de Natal", g, T0), PADRAO);
    expect(lido.ok).toBe(true);
    if (!lido.ok) return;
    expect(lido.nome).toBe("Promo de Natal");
    expect(lido.graph.nodes.map((n) => n.kind).sort()).toEqual(g.nodes.map((n) => n.kind).sort());
    expect(lido.graph.edges).toEqual(g.edges); // as ligações são o que faz o fluxo andar
    expect(lido.avisos).toEqual([]); // um modelo nosso não chega com pendência
  });

  it("keeps every shipped template whole through the round trip", () => {
    for (const [chave, t] of Object.entries(TEMPLATES)) {
      if (chave === "blank") continue;
      const lido = fromFile(toFile(t.name, t.graph(), T0), PADRAO);
      expect(lido.ok, `o modelo "${t.name}" não voltou`).toBe(true);
      if (lido.ok) expect(validate(lido.graph), `o modelo "${t.name}" voltou quebrado`).toEqual([]);
    }
  });

  it("writes a file a person can open and read before loading it", () => {
    const texto = toFile("Promo", TEMPLATES.contato.graph(), T0);
    expect(JSON.parse(texto).formato).toBe(FORMATO);
    expect(JSON.parse(texto).exportado_em).toBe("2026-12-18T10:00:00.000Z");
    expect(texto).toContain("\n  "); // indentado: dá para ler
  });

  it("names the file after the automation, with accents and spaces flattened", () => {
    expect(fileName("Promoção de Natal!")).toBe(`promocao-de-natal${EXTENSAO}`);
    expect(fileName("")).toBe(`automacao${EXTENSAO}`);
    expect(fileName("...")).toBe(`automacao${EXTENSAO}`); // nada aproveitável vira o nome padrão
  });

  it("also takes a bare graph, which is what a copy and paste from the editor gives", () => {
    const lido = fromFile(JSON.stringify(TEMPLATES.contato.graph()), PADRAO);
    expect(lido.ok).toBe(true);
    if (lido.ok) expect(lido.nome).toBe("Automação importada");
  });
});

describe("o que um arquivo de fora não consegue fazer", () => {
  const recusa = (texto: string) => {
    const r = fromFile(texto, PADRAO);
    expect(r.ok, `devia recusar: ${texto.slice(0, 60)}`).toBe(false);
    return r.ok === false ? r.why : "";
  };

  it("refuses anything that is not the file it claims to be", () => {
    expect(recusa("isto não é json")).toContain("não deu para ler");
    expect(recusa("")).toContain("não deu para ler");
    expect(recusa(JSON.stringify({ formato: "outracoisa/2", graph: {} }))).toContain("outro formato");
    expect(recusa(JSON.stringify({ formato: FORMATO }))).toContain("não traz nenhuma automação");
    expect(recusa(JSON.stringify({ formato: FORMATO, graph: { nodes: [], edges: [] } }))).toContain("está vazia");
  });

  it("refuses a file too big to be an automation, before parsing it", () => {
    expect(recusa(`{"a":"${"x".repeat(2_000_001)}"}`)).toContain("grande demais");
  });

  // O ponto da fronteira: o que vem de fora passa por sanitize(), que descarta o que não reconhece. Um arquivo
  // com um tipo de bloco inventado, ou com lixo no lugar do dado, não entra no banco daquele jeito.
  it("drops blocks and fields it does not recognise instead of storing them", () => {
    const lido = fromFile(
      JSON.stringify({
        formato: FORMATO,
        nome: "Estranha",
        graph: {
          trigger: { source: "dm", keyword: "oi" },
          nodes: [
            { id: "trigger", kind: "trigger", x: 0, y: 0, data: {} },
            { id: "m1", kind: "message", x: 10, y: 0, data: { bubbles: [{ text: "oi", buttons: [] }], quick_replies: [] } },
            { id: "x1", kind: "executar_comando", x: 20, y: 0, data: { cmd: "rm -rf /" } },
          ],
          edges: [
            { from: "trigger", port: "next", to: "m1" },
            { from: "m1", port: "next", to: "x1" },
          ],
        },
      }),
      PADRAO,
    );
    expect(lido.ok).toBe(true);
    if (!lido.ok) return;
    expect(lido.graph.nodes.map((n) => n.id)).not.toContain("x1"); // o bloco inventado não existe
    expect(JSON.stringify(lido.graph)).not.toContain("rm -rf"); // nem o que vinha dentro dele
    expect(lido.graph.edges.some((e) => e.to === "x1")).toBe(false); // nem a ligação para ele
  });

  it("cuts a name long enough to break the list", () => {
    const lido = fromFile(toFile("n".repeat(500), TEMPLATES.contato.graph(), T0), PADRAO);
    expect(lido.ok && lido.nome.length).toBe(80);
  });

  it("lets an unfinished automation in as a draft, and says what is missing", () => {
    const g = TEMPLATES.contato.graph();
    (g.nodes.find((n) => n.kind === "message")!.data as { bubbles: { text: string }[] }).bubbles[0].text = "";
    const lido = fromFile(toFile("Pela metade", g, T0), PADRAO);
    expect(lido.ok).toBe(true); // entra, para a pessoa terminar
    if (lido.ok) expect(lido.avisos.length).toBeGreaterThan(0); // mas a tela diz o que falta
  });
});
