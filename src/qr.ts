// Código QR, escrito aqui em vez de vir de uma biblioteca.
//
// Por quê: o console roda num Worker e a página não pode buscar nada de fora (um gerador de QR online veria
// todos os seus links, e um `<script>` de CDN é uma dependência que pode sumir ou mudar). São ~200 linhas de
// matemática bem definida — ISO/IEC 18004, modo byte, correção de erro M, versões 1 a 10 — e o resultado é um
// SVG que cresce para qualquer tamanho sem borrar, do story ao outdoor.
//
// Versão 10 em M guarda 213 bytes, muito acima de um `https://chat.joberv.online/codigo-bem-comprido`. Texto
// maior do que isso é recusado em vez de sair um QR truncado que ninguém consegue ler.

// Quantos códigos (dados + correção) cabem em cada versão, 1 a 10.
const TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
// Nível M: [códigos de correção por bloco, blocos do grupo 1, dados por bloco do grupo 1, blocos do grupo 2, dados por bloco do grupo 2]
export const ECC_M: [number, number, number, number, number][] = [
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
];
// Centros dos padrões de alinhamento por versão (vazio na 1).
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// ---- campo de Galois GF(256), o que a correção de erro Reed-Solomon usa -------------------------------------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d; // o polinômio que o padrão manda usar
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

// O polinômio gerador de grau `grau`.
function generator(grau: number): Uint8Array {
  let g = new Uint8Array([1]);
  for (let i = 0; i < grau; i++) {
    const novo = new Uint8Array(g.length + 1);
    for (let j = 0; j < g.length; j++) {
      novo[j] ^= g[j];
      novo[j + 1] ^= mul(g[j], EXP[i]);
    }
    g = novo;
  }
  return g;
}

// Os códigos de correção de um bloco: o resto da divisão pelo gerador.
export function ecBytes(dados: Uint8Array, n: number): Uint8Array {
  const g = generator(n);
  const r = new Uint8Array(dados.length + n);
  r.set(dados);
  for (let i = 0; i < dados.length; i++) {
    const c = r[i];
    if (!c) continue;
    for (let j = 0; j < g.length; j++) r[i + j] ^= mul(g[j], c);
  }
  return r.slice(dados.length);
}

// ---- BCH, que protege as 15 marcas de formato e as 18 de versão ---------------------------------------------
function bch(valor: number, gerador: number, bits: number): number {
  let v = valor << bits;
  const grau = 32 - Math.clz32(gerador);
  while (32 - Math.clz32(v) >= grau) v ^= gerador << (32 - Math.clz32(v) - grau);
  return (valor << bits) | v;
}

// Nível M = 0b00. 15 bits, embaralhados com a máscara do padrão para nunca sair tudo zero.
export const formatBits = (mask: number): number => bch((0b00 << 3) | mask, 0b10100110111, 10) ^ 0b101010000010010;
export const versionBits = (v: number): number => bch(v, 0b1111100100101, 12);

// ---- o texto vira bits --------------------------------------------------------------------------------------
class Bits {
  readonly b: number[] = [];
  push(valor: number, n: number) {
    for (let i = n - 1; i >= 0; i--) this.b.push((valor >> i) & 1);
  }
}

// A menor versão em que o texto cabe. Null = não cabe em nenhuma das dez.
export function versionFor(bytes: number): number | null {
  for (let v = 1; v <= 10; v++) {
    const [ec, b1, d1, b2, d2] = ECC_M[v - 1];
    const dados = b1 * d1 + b2 * d2;
    const cabecalho = 4 + (v < 10 ? 8 : 16); // modo + contagem
    if (dados * 8 >= cabecalho + bytes * 8) return v;
    void ec;
  }
  return null;
}

// ---- a matriz -------------------------------------------------------------------------------------------------
type Grade = { tam: number; m: Int8Array }; // -1 = livre, 0 = claro, 1 = escuro

const at = (g: Grade, x: number, y: number) => g.m[y * g.tam + x];
const set = (g: Grade, x: number, y: number, v: number) => {
  g.m[y * g.tam + x] = v;
};

function finder(g: Grade, x0: number, y0: number) {
  for (let y = -1; y <= 7; y++) {
    for (let x = -1; x <= 7; x++) {
      const px = x0 + x;
      const py = y0 + y;
      if (px < 0 || py < 0 || px >= g.tam || py >= g.tam) continue;
      const borda = x === 0 || x === 6 || y === 0 || y === 6;
      const miolo = x >= 2 && x <= 4 && y >= 2 && y <= 4;
      set(g, px, py, borda || miolo ? 1 : 0);
    }
  }
}

function patterns(g: Grade, v: number) {
  finder(g, 0, 0);
  finder(g, g.tam - 7, 0);
  finder(g, 0, g.tam - 7);
  // Linhas de tempo: alternam escuro/claro e dizem ao leitor o tamanho do módulo.
  for (let i = 8; i < g.tam - 8; i++) {
    const c = i % 2 === 0 ? 1 : 0;
    set(g, i, 6, c);
    set(g, 6, i, c);
  }
  // Alinhamento, menos onde bateria num localizador.
  const cs = ALIGN[v - 1];
  for (const cy of cs) {
    for (const cx of cs) {
      if ((cx <= 8 && cy <= 8) || (cx <= 8 && cy >= g.tam - 9) || (cx >= g.tam - 9 && cy <= 8)) continue;
      for (let y = -2; y <= 2; y++) {
        for (let x = -2; x <= 2; x++) set(g, cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1 ? 1 : 0);
      }
    }
  }
  set(g, 8, g.tam - 8, 1); // o módulo escuro que o padrão exige
  // As casas do formato ficam reservadas (0 por enquanto) para o conteúdo não invadi-las.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      if (at(g, i, 8) === -1) set(g, i, 8, 0);
      if (at(g, 8, i) === -1) set(g, 8, i, 0);
    }
  }
  for (let i = 0; i < 8; i++) {
    if (at(g, g.tam - 1 - i, 8) === -1) set(g, g.tam - 1 - i, 8, 0);
    if (at(g, 8, g.tam - 1 - i) === -1) set(g, 8, g.tam - 1 - i, 0);
  }
  if (v >= 7) {
    for (let i = 0; i < 18; i++) {
      const x = i % 3;
      const y = Math.floor(i / 3);
      set(g, g.tam - 11 + x, y, 0);
      set(g, y, g.tam - 11 + x, 0);
    }
  }
}

function putFormat(g: Grade, mask: number) {
  const f = formatBits(mask);
  for (let i = 0; i < 15; i++) {
    const bit = (f >> i) & 1;
    // Cópia 1, em volta do localizador de cima à esquerda.
    if (i < 6) set(g, 8, i, bit);
    else if (i < 8) set(g, 8, i + 1, bit);
    else if (i === 8) set(g, 7, 8, bit);
    else set(g, 14 - i, 8, bit);
    // Cópia 2, repartida entre os outros dois cantos.
    if (i < 8) set(g, g.tam - 1 - i, 8, bit);
    else set(g, 8, g.tam - 15 + i, bit);
  }
}

function putVersion(g: Grade, v: number) {
  if (v < 7) return;
  const bits = versionBits(v);
  for (let i = 0; i < 18; i++) {
    const bit = (bits >> i) & 1;
    const x = i % 3;
    const y = Math.floor(i / 3);
    set(g, g.tam - 11 + x, y, bit);
    set(g, y, g.tam - 11 + x, bit);
  }
}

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

// A nota de cada máscara: quanto menor, mais fácil de ler. O padrão define as quatro regras.
export function penalty(g: Grade): number {
  const n = g.tam;
  let p = 0;
  const linha = (get: (i: number, j: number) => number) => {
    for (let i = 0; i < n; i++) {
      let seq = 1;
      for (let j = 1; j < n; j++) {
        if (get(i, j) === get(i, j - 1)) seq++;
        else {
          if (seq >= 5) p += 3 + (seq - 5);
          seq = 1;
        }
      }
      if (seq >= 5) p += 3 + (seq - 5);
    }
  };
  linha((i, j) => at(g, j, i)); // regra 1, nas linhas
  linha((i, j) => at(g, i, j)); // e nas colunas
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const s = at(g, x, y) + at(g, x + 1, y) + at(g, x, y + 1) + at(g, x + 1, y + 1);
      if (s === 0 || s === 4) p += 3; // regra 2: blocos 2x2 da mesma cor
    }
  }
  // Regra 3: o desenho que o leitor confunde com um localizador.
  const alvo1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const alvo2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n - 10; x++) {
      const h = Array.from({ length: 11 }, (_, k) => at(g, x + k, y));
      if (alvo1.every((v, k) => v === h[k]) || alvo2.every((v, k) => v === h[k])) p += 40;
      const vv = Array.from({ length: 11 }, (_, k) => at(g, y, x + k));
      if (alvo1.every((v, k) => v === vv[k]) || alvo2.every((v, k) => v === vv[k])) p += 40;
    }
  }
  let escuros = 0;
  for (let i = 0; i < g.m.length; i++) escuros += g.m[i];
  p += Math.floor(Math.abs((escuros * 100) / (n * n) - 50) / 5) * 10; // regra 4: equilíbrio claro/escuro
  return p;
}

// ---- a montagem ----------------------------------------------------------------------------------------------
// `v` e `ordem` saem junto porque o teste lê o código de volta por eles: é assim que se prova que o desenho
// está no lugar certo, e não só que ele tem o tamanho certo.
export function encode(texto: string): { tam: number; v: number; ordem: [number, number][]; escuro: (x: number, y: number) => boolean } {
  const dados = new TextEncoder().encode(texto);
  const v = versionFor(dados.length);
  if (v === null) throw new Error("texto longo demais para um código QR desta faixa");
  const [ecN, b1, d1, b2, d2] = ECC_M[v - 1];
  const capacidade = b1 * d1 + b2 * d2;

  const bits = new Bits();
  bits.push(0b0100, 4); // modo byte
  bits.push(dados.length, v < 10 ? 8 : 16);
  for (const b of dados) bits.push(b, 8);
  const livre = capacidade * 8 - bits.b.length;
  bits.push(0, Math.min(4, livre)); // terminador
  while (bits.b.length % 8) bits.b.push(0);
  const bytes = new Uint8Array(capacidade);
  for (let i = 0; i < bits.b.length / 8; i++) {
    let x = 0;
    for (let j = 0; j < 8; j++) x = (x << 1) | bits.b[i * 8 + j];
    bytes[i] = x;
  }
  // Enchimento alternado que o padrão manda, até encher a capacidade.
  for (let i = Math.ceil(bits.b.length / 8); i < capacidade; i++) bytes[i] = i % 2 === Math.ceil(bits.b.length / 8) % 2 ? 0xec : 0x11;

  // Em blocos, cada um com a sua correção, e depois intercalados.
  const blocos: Uint8Array[] = [];
  const ecs: Uint8Array[] = [];
  let p = 0;
  for (let i = 0; i < b1; i++, p += d1) blocos.push(bytes.slice(p, p + d1));
  for (let i = 0; i < b2; i++, p += d2) blocos.push(bytes.slice(p, p + d2));
  for (const b of blocos) ecs.push(ecBytes(b, ecN));

  const fluxo: number[] = [];
  for (let i = 0; i < Math.max(d1, d2); i++) for (const b of blocos) if (i < b.length) fluxo.push(b[i]);
  for (let i = 0; i < ecN; i++) for (const e of ecs) fluxo.push(e[i]);

  const tam = v * 4 + 17;
  const base: Grade = { tam, m: new Int8Array(tam * tam).fill(-1) };
  patterns(base, v);
  putVersion(base, v);

  // O conteúdo entra em zigue-zague, de baixo para cima, duas colunas de cada vez, pulando a coluna 6.
  const ordem: [number, number][] = [];
  let sobe = true;
  for (let col = tam - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < tam; i++) {
      const y = sobe ? tam - 1 - i : i;
      for (const x of [col, col - 1]) if (at(base, x, y) === -1) ordem.push([x, y]);
    }
    sobe = !sobe;
  }

  // Oito máscaras, a de menor nota ganha — é o que o padrão manda e o que faz o leitor acertar de primeira.
  let melhor: Grade | null = null;
  let melhorNota = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const g: Grade = { tam, m: Int8Array.from(base.m) };
    let bit = 0;
    for (const [x, y] of ordem) {
      const b = bit < fluxo.length * 8 ? (fluxo[bit >> 3] >> (7 - (bit % 8))) & 1 : 0;
      set(g, x, y, MASKS[mask](x, y) ? b ^ 1 : b);
      bit++;
    }
    putFormat(g, mask);
    const nota = penalty(g);
    if (nota < melhorNota) {
      melhorNota = nota;
      melhor = g;
    }
  }
  const g = melhor!;
  return { tam, v, ordem, escuro: (x, y) => at(g, x, y) === 1 };
}

// O SVG. A zona de silêncio de 4 módulos em volta não é enfeite: sem ela muito leitor não acha o código.
export function qrSvg(texto: string, o: { quiet?: number; classe?: string } = {}): string {
  const { tam, escuro } = encode(texto);
  const q = o.quiet ?? 4;
  const lado = tam + q * 2;
  let d = "";
  for (let y = 0; y < tam; y++) {
    for (let x = 0; x < tam; x++) if (escuro(x, y)) d += `M${x + q} ${y + q}h1v1h-1z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lado} ${lado}" shape-rendering="crispEdges"${o.classe ? ` class="${o.classe}"` : ""} role="img" aria-label="Código QR">
<rect width="${lado}" height="${lado}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
