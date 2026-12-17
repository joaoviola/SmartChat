// O CSS do editor é uma string: um seletor com classe errada não dá erro, não aparece em lugar nenhum, e a regra
// simplesmente nunca se aplica. Foi o que aconteceu com `.fe-pan`, que não existe — o painel é `.fe-pn`. Catorze
// regras ficaram mortas por causa de um caractere, e só deu para perceber olhando a tela.
//
// Este teste lê as classes que o CSS tem como alvo e exige que cada uma seja escrita em algum lugar do JS que
// monta o DOM. Classe inventada = teste vermelho.
import { describe, expect, it } from "vitest";
import { EDITOR_CSS, EDITOR_JS } from "../src/flow_editor";

// Classes que vêm do console (src/theme.ts) ou do navegador, não do JS do editor.
const DE_FORA = new Set([
  "card", "ph", "hint", "li", "grow", "t", "s", "opt", "stats", "seg", "switch", "tog", "av", "qa", "sub",
  "wrap", "ttl", "note", "st", "sent", "failed", "muted", "bb", "tx", "ln", "br", "bt", "qr", "ic", "lnk",
  "ghost", "chip", "rw", "grp", "hd", "x", "nv", "side", "foot", "me", "l", "on", "fe", "cnt", "pt", "nd",
]);

const classesDoCss = (): string[] => {
  const achadas = new Set<string>();
  // Pega `.alguma-classe` fora de blocos de propriedade.
  for (const m of EDITOR_CSS.replace(/\{[^}]*\}/g, " ").matchAll(/\.([a-z][a-z0-9-]*)/gi)) achadas.add(m[1]);
  return [...achadas];
};

describe("o CSS do editor mira classes que existem", () => {
  it("never targets a class the editor's JS does not write", () => {
    const orfas = classesDoCss().filter((c) => !DE_FORA.has(c) && !EDITOR_JS.includes(`"${c}`) && !EDITOR_JS.includes(`${c}"`) && !EDITOR_JS.includes(`${c} `));
    expect(orfas, `o CSS mira classes que nada no editor cria: ${orfas.join(", ")}`).toEqual([]);
  });

  it("knows the side panel is .fe-pn, the typo that started this", () => {
    expect(EDITOR_CSS).toContain(".fe-pn");
    expect(EDITOR_CSS).not.toContain(".fe-pan"); // a que não existe
    expect(EDITOR_JS).toContain("fe-pn");
  });
});
