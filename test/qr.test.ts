// O gerador de código QR. Um QR errado não dá erro em lado nenhum: sai uma imagem bonita que o telefone
// simplesmente não lê, e você só descobre com o cartaz já impresso. Por isso o teste principal aqui não olha o
// desenho — ele LÊ o código de volta, pelo mesmo caminho que um leitor usa, e confere o texto.
import { describe, expect, it } from "vitest";
import { ECC_M, ecBytes, encode, formatBits, qrSvg, versionBits, versionFor } from "../src/qr";

// --- o leitor, escrito de fora, só para o teste ------------------------------------------------------------
const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// Lê a máscara nas 15 casas de formato, desfaz a máscara, remonta os blocos e devolve o texto.
function decode(texto: string): { lido: string; mask: number; v: number } {
  const { tam, v, ordem, escuro } = encode(texto);
  const bit = (x: number, y: number) => (escuro(x, y) ? 1 : 0);

  // Formato, cópia 1: as mesmas casas em que o gerador escreveu.
  let f = 0;
  for (let i = 0; i < 15; i++) {
    const b = i < 6 ? bit(8, i) : i < 8 ? bit(8, i + 1) : i === 8 ? bit(7, 8) : bit(14 - i, 8);
    f |= b << i;
  }
  f ^= 0b101010000010010;
  // Os 5 bits de dados ficam no topo dos 15 (os 10 de baixo são a correção BCH): nível nos dois primeiros,
  // máscara nos três seguintes.
  const dadosFmt = f >> 10;
  const mask = dadosFmt & 0b111;
  expect(dadosFmt >> 3, "o nível de correção gravado devia ser M").toBe(0b00);

  // O conteúdo, na ordem em zigue-zague, sem a máscara.
  const bits: number[] = [];
  for (const [x, y] of ordem) bits.push(MASKS[mask](x, y) ? bit(x, y) ^ 1 : bit(x, y));
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    bytes.push(b);
  }

  // Desintercalar: o fluxo traz um byte de cada bloco por vez.
  const [, b1, d1, b2, d2] = ECC_M[v - 1];
  const tamanhos = [...Array.from({ length: b1 }, () => d1), ...Array.from({ length: b2 }, () => d2)];
  const blocos: number[][] = tamanhos.map(() => []);
  let p = 0;
  for (let i = 0; i < Math.max(d1, d2); i++) {
    for (let b = 0; b < blocos.length; b++) if (i < tamanhos[b]) blocos[b].push(bytes[p++]);
  }
  const dados = blocos.flat();

  // Cabeçalho: 4 bits de modo (byte = 0100) e o comprimento.
  const todos: number[] = [];
  for (const b of dados) for (let j = 7; j >= 0; j--) todos.push((b >> j) & 1);
  const leia = (n: number, off: number) => todos.slice(off, off + n).reduce((a, x) => (a << 1) | x, 0);
  expect(leia(4, 0), "o modo gravado devia ser byte").toBe(0b0100);
  const nBits = v < 10 ? 8 : 16;
  const len = leia(nBits, 4);
  const saida = new Uint8Array(len);
  for (let i = 0; i < len; i++) saida[i] = leia(8, 4 + nBits + i * 8);
  return { lido: new TextDecoder().decode(saida), mask, v };
}

describe("o código QR lê de volta o que foi gravado", () => {
  // É este o teste que importa: se o desenho estiver no lugar errado, ou a máscara trocada, ou os blocos
  // intercalados de outro jeito, o texto volta diferente.
  it.each([
    "https://chat.joberv.online/promo",
    "https://chat.joberv.online/aa", // versão pequena
    "https://chat.joberv.online/lancamento-de-janeiro-com-um-codigo-bem", // perto do limite do código
    "https://exemplo.com/p?utm_source=instagram&utm_medium=bio&utm_campaign=natal-2026&x=1",
  ])("reads back %s", (texto) => {
    expect(decode(texto).lido).toBe(texto);
  });

  it("keeps working for every length up to the capacity it accepts", () => {
    for (const n of [1, 15, 16, 17, 50, 100, 150, 200, 213]) {
      const texto = "a".repeat(n);
      expect(decode(texto).lido, `falhou com ${n} caracteres`).toBe(texto);
    }
  });

  it("accepts accents, which are two bytes each in UTF-8", () => {
    expect(decode("https://exemplo.com/promoção-de-verão").lido).toBe("https://exemplo.com/promoção-de-verão");
  });

  it("refuses what does not fit instead of drawing a truncated code nobody can read", () => {
    expect(versionFor(213)).toBe(10); // o maior que cabe
    expect(versionFor(214)).toBe(null);
    expect(() => encode("a".repeat(400))).toThrow(/longo demais/);
  });
});

describe("as peças de que o leitor precisa", () => {
  it("is the right size and carries the three finder patterns", () => {
    const { tam, v, escuro } = encode("https://chat.joberv.online/promo");
    expect(tam).toBe(v * 4 + 17);
    for (const [x0, y0] of [
      [0, 0],
      [tam - 7, 0],
      [0, tam - 7],
    ]) {
      expect(escuro(x0, y0), "canto do localizador").toBe(true);
      expect(escuro(x0 + 1, y0 + 1), "o anel claro do localizador").toBe(false);
      expect(escuro(x0 + 3, y0 + 3), "o miolo do localizador").toBe(true);
    }
  });

  it("alternates the timing line, which is how the reader measures the module", () => {
    const { tam, escuro } = encode("https://chat.joberv.online/promo");
    for (let i = 8; i < tam - 8; i++) {
      expect(escuro(i, 6)).toBe(i % 2 === 0);
      expect(escuro(6, i)).toBe(i % 2 === 0);
    }
  });

  it("sets the dark module the standard requires", () => {
    const { tam, escuro } = encode("https://chat.joberv.online/promo");
    expect(escuro(8, tam - 8)).toBe(true);
  });

  it("picks a mask by score, not always the first one", () => {
    const masks = new Set(["a", "abc", "https://chat.joberv.online/promo", "https://chat.joberv.online/natal"].map((t) => decode(t).mask));
    expect(masks.size, "oito máscaras e sempre a mesma escolhida = o cálculo da nota não está rodando").toBeGreaterThan(1);
  });
});

describe("a matemática da correção de erro", () => {
  // Um bloco válido de Reed-Solomon tem todos os síndromes zero. É a prova independente de que o resto da
  // divisão saiu certo: não depende de nenhuma tabela decorada.
  it("produces a codeword whose syndromes are all zero", () => {
    const EXP = new Uint8Array(512);
    const LOG = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
    const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

    for (const n of [10, 16, 18, 22, 24, 26]) {
      const dados = Uint8Array.from({ length: 30 }, (_, i) => (i * 37 + 11) & 0xff);
      const palavra = [...dados, ...ecBytes(dados, n)];
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (const c of palavra) s = mul(s, EXP[i]) ^ c;
        expect(s, `síndrome ${i} de um bloco com ${n} códigos de correção`).toBe(0);
      }
    }
  });

  it("matches the published version information for 7, which pins the BCH down", () => {
    expect(versionBits(7)).toBe(0x07c94);
  });

  it("keeps the eight format strings 7 bits apart, as the code is designed to", () => {
    const pop = (n: number) => n.toString(2).split("1").length - 1;
    for (let a = 0; a < 8; a++) {
      expect(formatBits(a)).toBeLessThan(1 << 15);
      for (let b = a + 1; b < 8; b++) {
        expect(pop(formatBits(a) ^ formatBits(b)), `formato ${a} e ${b} perto demais: um erro de leitura vira outra máscara`).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it("gives each version the capacity the standard says, with no leftover", () => {
    const TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
    ECC_M.forEach(([ec, b1, d1, b2, d2], i) => {
      expect(b1 * (d1 + ec) + b2 * (d2 + ec), `a versão ${i + 1} não fecha com os ${TOTAL[i]} códigos dela`).toBe(TOTAL[i]);
    });
  });
});

describe("o SVG", () => {
  it("leaves the four-module quiet zone, without which many readers never find the code", () => {
    const { tam } = encode("https://chat.joberv.online/promo");
    const svg = qrSvg("https://chat.joberv.online/promo");
    expect(svg).toContain(`viewBox="0 0 ${tam + 8} ${tam + 8}"`);
    expect(svg).toContain('shape-rendering="crispEdges"'); // sem isto o navegador borra as bordas
    expect(svg).toMatch(/<rect width="\d+" height="\d+" fill="#fff"\/>/); // fundo branco: um QR sobre fundo escuro não lê
  });

  it("is self-contained, with nothing to fetch from outside", () => {
    const svg = qrSvg("https://chat.joberv.online/promo");
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/); // só o namespace do SVG
    expect(svg).not.toContain("<script");
  });
});
