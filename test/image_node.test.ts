// O nó de imagem: o que a Send API do Instagram recebe, e o que a publicação recusa.
import { describe, expect, it } from "vitest";
import { buildImage } from "../src/flows";
import { validate, type Graph, type ImageData } from "../src/graph";
import { TEMPLATES } from "../src/admin_flows";

const card = (over: Partial<{ id: string; url: string; title: string; subtitle: string; button: unknown }> = {}) => ({
  id: "c1",
  url: "https://x.dev/m/a.png",
  title: "",
  subtitle: "",
  ...over,
});
const data = (...cards: unknown[]) => ({ cards }) as ImageData;

const graph = (d: ImageData): Graph => ({
  trigger: { source: "dm", keyword: "oi", media_id: null, public_reply: null },
  more: [],
  nodes: [
    { id: "trigger", kind: "trigger", x: 0, y: 0, data: {} },
    { id: "i1", kind: "image", x: 100, y: 0, data: d },
  ],
  edges: [{ from: "trigger", port: "next", to: "i1" }],
});

describe("nó de imagem", () => {
  it("sends one plain image as an attachment, which carries no click target", () => {
    const { message, text } = buildImage(data(card()), 1, "https://link.dev");
    expect(message).toEqual({ attachment: { type: "image", payload: { url: "https://x.dev/m/a.png" } } });
    expect(text).toBe("[image]"); // o marcador que o resto do sistema já entende
    expect(JSON.stringify(message)).not.toContain("web_url");
  });

  it("turns two or more cards into the carousel template", () => {
    const { message } = buildImage(data(card({ title: "Plano" }), card({ id: "c2", title: "Anual" })), 1, "https://link.dev");
    const p = (message as { attachment: { payload: { template_type: string; elements: { title: string }[] } } }).attachment.payload;
    expect(p.template_type).toBe("generic");
    // 1:1, o formato do feed. Sem isso a Meta desenha 1.91:1 e corta o topo e a base de uma arte quadrada.
    expect((p as unknown as { image_aspect_ratio: string }).image_aspect_ratio).toBe("square");
    expect(p.elements.map((e) => e.title)).toEqual(["Plano", "Anual"]);
  });

  it("routes a link button through the click tracker and keeps a next-step button as a postback", () => {
    const comLink = buildImage(data(card({ title: "a", button: { id: "b1", title: "Abrir", url: "{{SKOOL_LINK}}" } })), 7, "https://link.dev");
    expect(JSON.stringify(comLink.message)).toContain("/f/7/b1");

    const comPasso = buildImage(data(card({ title: "a", button: { id: "b2", title: "Quero" } })), 7, "https://link.dev");
    expect(JSON.stringify(comPasso.message)).toContain('"payload":"b:7:b2"');
  });

  it("fills a named link inside a card button", () => {
    const out = buildImage(data(card({ title: "a", button: { id: "b1", title: "Ver", url: "{{LINK:catalogo}}" } })), 1, "https://link.dev", {
      catalogo: "https://exemplo.com/c",
    });
    expect(JSON.stringify(out.message)).toContain("/f/1/b1"); // o destino real fica no redirecionador
  });

  it("caps the carousel at the 10 cards Instagram shows", () => {
    const many = data(...Array.from({ length: 14 }, (_, i) => card({ id: `c${i}`, title: `t${i}` })));
    const p = (buildImage(many, 1, "https://link.dev").message as { attachment: { payload: { elements: unknown[] } } }).attachment.payload;
    expect(p.elements).toHaveLength(10);
  });

  it("refuses to publish a card with no image, or a carousel card with no title", () => {
    expect(validate(graph(data(card({ url: "" })))).join(" ")).toContain("envie um arquivo ou cole um endereço");
    expect(validate(graph(data(card({ title: "a" }), card({ id: "c2", title: "" })))).join(" ")).toContain("cada cartão precisa de um título");
    expect(validate(graph(data(card({ title: "", button: { id: "b", title: "" } })))).join(" ")).toContain("botão precisa de um título");
    expect(validate(graph(data(card())))).toEqual([]); // uma imagem sozinha, sem título, é válida
  });
});

// Um modelo que não passa na validação só aparece quando o dono clica em Publicar e leva um erro na cara.
describe("modelos de automação", () => {
  it("every shipped template publishes without complaints", () => {
    for (const [chave, t] of Object.entries(TEMPLATES)) {
      if (chave === "blank") continue; // o em branco é um rascunho de propósito: falta o texto
      expect(validate(t.graph()), `o modelo "${t.name}" não passa na validação`).toEqual([]);
    }
  });

  it("wires the follow-up and capture templates to the right exits", () => {
    const fu = TEMPLATES.followup2.graph();
    // O segundo follow-up só acontece para quem NÃO respondeu: sai pelo "next", não pelo botão.
    expect(fu.edges).toContainEqual({ from: "m2", port: "next", to: "d2" });
    expect(fu.edges).toContainEqual({ from: "m2", port: "sim", to: "k1" });

    const c = TEMPLATES.contato.graph();
    // As duas saídas da captura têm destino: sem isso quem desiste fica no vazio.
    expect(c.edges.filter((e) => e.from === "k1").map((e) => e.port).sort()).toEqual(["captured", "skipped"]);
  });
});
