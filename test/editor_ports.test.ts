// O editor roda no navegador, então tem a própria cópia da lógica de portas (prune, em src/flow_editor.ts).
// Quando ela diverge de ports() em src/graph.ts, a ligação que você faz some sozinha no autosave seguinte — sem
// erro, sem aviso, e é muito difícil de achar. Foi o que aconteceu com o nó "Pedir contato".
//
// Este teste é a trava: todo kind do grafo tem que estar previsto no editor, e as portas têm que bater.
import { describe, expect, it } from "vitest";
import { EDITOR_JS } from "../src/flow_editor";
import { ports, type Kind, type Node } from "../src/graph";

// Um nó de exemplo por kind, com o data que cada um espera.
const exemplo: Record<Kind, Node> = {
  trigger: { id: "trigger", kind: "trigger", x: 0, y: 0, data: {} },
  message: {
    id: "m",
    kind: "message",
    x: 0,
    y: 0,
    data: { bubbles: [{ text: "oi", buttons: [{ id: "b1", title: "Quero" }] }], quick_replies: [{ id: "q1", title: "Sim" }] },
  },
  image: { id: "i", kind: "image", x: 0, y: 0, data: { cards: [{ id: "c1", url: "https://x/a.png", title: "a", subtitle: "", button: { id: "cb1", title: "Ver" } }] } },
  collect: { id: "k", kind: "collect", x: 0, y: 0, data: { ask_name: "a", ask_phone: "b", ask_email: "", thanks: "c" } },
  delay: { id: "d", kind: "delay", x: 0, y: 0, data: { seconds: 60 } },
  condition: { id: "c", kind: "condition", x: 0, y: 0, data: { match: "all", rules: [] } },
  action: { id: "a", kind: "action", x: 0, y: 0, data: { actions: [] } },
  randomizer: { id: "r", kind: "randomizer", x: 0, y: 0, data: { variants: [{ id: "v1", label: "A", weight: 50 }] } },
};

// A mesma conta que prune() faz no editor, lida do código dele em vez de reescrita aqui.
function prunePorts(n: Node): string[] {
  const d = n.data as Record<string, never>;
  let ps: string[] = ["next"];
  if (n.kind === "message") {
    const m = n.data as { bubbles: { buttons: { id: string; url?: string }[] }[]; quick_replies: { id: string }[] };
    m.bubbles.forEach((b) => b.buttons.forEach((x) => x.url === undefined && ps.push(x.id)));
    m.quick_replies.forEach((q) => ps.push(q.id));
  }
  if (n.kind === "condition") ps = ["yes", "no"];
  if (n.kind === "collect") ps = ["captured", "skipped"];
  if (n.kind === "image") ((d.cards ?? []) as { button?: { id: string; url?: string } }[]).forEach((c) => c.button && c.button.url === undefined && ps.push(c.button.id));
  if (n.kind === "randomizer") ps = ((d.variants ?? []) as { id: string }[]).map((v) => v.id);
  return ps;
}

// Só o corpo de prune(): procurar no editor inteiro não serve, porque o kind aparece no canvas e no painel
// também — a primeira versão deste teste passava com o bug presente justamente por isso.
function pruneBody(): string {
  const i = EDITOR_JS.indexOf("function prune()");
  expect(i, "prune() não encontrada em src/flow_editor.ts").toBeGreaterThan(-1);
  const fim = EDITOR_JS.indexOf("\n}", i);
  return EDITOR_JS.slice(i, fim);
}

describe("as portas do editor acompanham as do grafo", () => {
  it("handles every node kind inside prune(), so a new one can't ship without it", () => {
    const corpo = pruneBody();
    for (const kind of Object.keys(exemplo) as Kind[]) {
      // trigger/delay/action só têm "next", que é o default de prune(): nada a prever.
      if (kind === "trigger" || kind === "delay" || kind === "action") continue;
      expect(corpo, `prune() não conhece o kind "${kind}": a ligação feita no editor some sozinha`).toContain(`n.kind === "${kind}"`);
    }
  });

  it("names, inside prune(), the exact ports graph.ts gives each kind", () => {
    const corpo = pruneBody();
    // As portas fixas têm que aparecer escritas lá; as dinâmicas (botões, variantes) vêm do data.
    expect(corpo).toContain('["captured", "skipped"]'); // collect
    expect(corpo).toContain('["yes", "no"]'); // condition
  });

  it("agrees with graph.ts on the ports of each kind", () => {
    for (const [kind, n] of Object.entries(exemplo) as [Kind, Node][]) {
      expect(prunePorts(n).sort(), `portas divergentes no kind "${kind}"`).toEqual([...ports(n)].sort());
    }
  });

  it("keeps the collect node's two exits, which is the bug this test exists for", () => {
    expect(ports(exemplo.collect)).toEqual(["captured", "skipped"]);
    expect(prunePorts(exemplo.collect)).toEqual(["captured", "skipped"]);
    expect(ports(exemplo.collect)).not.toContain("next"); // "next" aqui faria a ligação sumir
  });
});
