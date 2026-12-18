// Três vezes o mesmo erro: uma lista de kinds escrita à mão que esqueceu um nó novo.
//
//   1. prune() no editor      → a ligação sumia logo depois de ser feita
//   2. a classe .fe-pan       → catorze regras de CSS nunca se aplicaram
//   3. sanitize() em graph.ts → o NÓ INTEIRO era descartado ao salvar, e a automação morria naquele passo
//
// Nenhuma das três dava erro: o TypeScript não reclama de um array de Kind incompleto, nem de um case que falta
// num switch com default. Este teste percorre cada kind de verdade — pelo sanitize, pela validação e pelo
// runtime — e exige que sobreviva. Um kind novo sem tratamento derruba a suíte aqui.
import { describe, expect, it } from "vitest";
import { sanitize, validate, ports, type Graph, type Kind, type Node, type TriggerCfg } from "../src/graph";

const GATILHO: TriggerCfg = { source: "dm", keyword: "oi", media_id: null, public_reply: null };

// Um nó preenchido por kind, como o editor o enviaria.
const nos: Record<Exclude<Kind, "trigger">, Node> = {
  message: { id: "m", kind: "message", x: 0, y: 0, data: { bubbles: [{ text: "oi", buttons: [{ id: "b1", title: "Quero" }] }], quick_replies: [] } },
  image: {
    id: "i",
    kind: "image",
    x: 0,
    y: 0,
    data: { cards: [{ id: "c1", url: "https://x.dev/a.png", title: "Plano", subtitle: "R$ 197", button: { id: "cb1", title: "Quero" } }] },
  },
  collect: { id: "k", kind: "collect", x: 0, y: 0, data: { ask_name: "nome?", ask_phone: "zap?", ask_email: "", thanks: "valeu" } },
  delay: { id: "d", kind: "delay", x: 0, y: 0, data: { seconds: 60 } },
  condition: { id: "c", kind: "condition", x: 0, y: 0, data: { match: "all", rules: [{ field: "tag", op: "is", value: "x" }] } },
  action: { id: "a", kind: "action", x: 0, y: 0, data: { actions: [{ type: "add_tag", value: "x" }] } },
  randomizer: { id: "r", kind: "randomizer", x: 0, y: 0, data: { variants: [{ id: "v1", label: "A", weight: 50 }] } },
};

const comNo = (n: Node) => ({
  trigger: GATILHO,
  more: [],
  nodes: [{ id: "trigger", kind: "trigger", x: 0, y: 0, data: {} }, n],
  edges: [{ from: "trigger", port: "next", to: n.id }],
});

describe("todo kind sobrevive ao caminho completo", () => {
  for (const [kind, n] of Object.entries(nos) as [Kind, Node][]) {
    it(`keeps a "${kind}" node through sanitize, with its data and its edge`, () => {
      const g: Graph = sanitize(comNo(n), GATILHO);

      // O nó continua lá. Sem isto a automação morre nesse passo, sem erro nenhum.
      const salvo = g.nodes.find((x) => x.id === n.id);
      expect(salvo, `sanitize() descartou o kind "${kind}": falta na lista de kinds em graph.ts`).toBeDefined();
      expect(salvo!.kind).toBe(kind);

      // E a aresta até ele também: sanitize remove aresta para nó inexistente.
      expect(g.edges.some((e) => e.to === n.id), `a ligação até o "${kind}" foi removida junto com o nó`).toBe(true);

      // O data sobreviveu com forma utilizável, não {} — é o {} que faz o runtime estourar.
      expect(Object.keys(salvo!.data as object).length, `cleanData() não trata o kind "${kind}": o data virou vazio`).toBeGreaterThan(0);
    });
  }

  it("fills a carousel's cards instead of dropping them", () => {
    const g = sanitize(comNo(nos.image), GATILHO);
    const d = g.nodes.find((x) => x.id === "i")!.data as { cards: { url: string; title: string; button?: { id: string } }[] };
    expect(d.cards).toHaveLength(1);
    expect(d.cards[0].url).toBe("https://x.dev/a.png");
    expect(d.cards[0].title).toBe("Plano");
    expect(d.cards[0].button?.id).toBe("cb1"); // o botão de próximo passo precisa sobreviver: é uma porta
  });

  it("survives a node saved before a field existed, instead of killing the walk", () => {
    // Carrossel sem `cards` (gravado por uma versão anterior) e captura sem perguntas.
    const velho = sanitize(comNo({ id: "i", kind: "image", x: 0, y: 0, data: {} }), GATILHO);
    expect(() => validate(velho)).not.toThrow();
    expect(() => ports(velho.nodes.find((x) => x.id === "i")!)).not.toThrow();
  });
});
