// Guardar uma automação num arquivo e abrir de volta. É o que permite montar um fluxo pronto, mandar para
// outra pessoa e ela carregar inteiro — em vez de descrever bloco a bloco por mensagem.
//
// O arquivo é JSON com a extensão `.smartchat.json`: abre em qualquer editor de texto, dá para ver o que está
// lá dentro antes de carregar, e o `.json` no fim faz todo sistema tratá-lo como texto (não como executável).
//
// **Um arquivo importado é texto de fora.** Pode vir de qualquer um, alterado à mão ou não. Por isso ele nunca
// é gravado como veio: passa por `sanitize()` de graph.ts, que descarta o que não reconhece e devolve um grafo
// com a forma certa, e depois por `validate()`. O que não passa é recusado com o motivo, e nada entra no banco.
import { sanitize, validate, type Graph, type TriggerCfg } from "./graph";

export const FORMATO = "smartchat.flow/1";
export const EXTENSAO = ".smartchat.json";
const LIMITE = 2_000_000; // 2 MB: um fluxo grande não passa de alguns KB, e isto para um arquivo trocado por engano

export interface Arquivo {
  formato: string;
  nome: string;
  exportado_em: string;
  app: string;
  graph: Graph;
}

// Nome do arquivo a partir do nome da automação: "promo-de-natal.smartchat.json".
export function fileName(nome: string): string {
  const slug =
    (nome || "automacao")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50) || "automacao";
  return `${slug}${EXTENSAO}`;
}

// O conteúdo do arquivo. Indentado de propósito: quem recebe pode abrir e ler antes de carregar.
export const toFile = (nome: string, g: Graph, now: number): string =>
  `${JSON.stringify({ formato: FORMATO, nome, exportado_em: new Date(now).toISOString(), app: "SmartChat", graph: g } satisfies Arquivo, null, 2)}\n`;

export type Lido = { ok: true; nome: string; graph: Graph; avisos: string[] } | { ok: false; why: string };

// Ler um arquivo que alguém mandou. `padrao` é o gatilho que vale quando o arquivo não trouxer um válido.
export function fromFile(texto: string, padrao: TriggerCfg): Lido {
  if (texto.length > LIMITE) return { ok: false, why: "Esse arquivo é grande demais para ser uma automação." };
  let cru: unknown;
  try {
    cru = JSON.parse(texto.replace(/^﻿/, ""));
  } catch {
    return { ok: false, why: "Esse arquivo não é uma automação do SmartChat: não deu para ler o conteúdo." };
  }
  const o = cru as Partial<Arquivo>;
  // Aceita também o grafo solto, sem o envelope: é o que sai de um copiar e colar do editor.
  const temEnvelope = o && typeof o === "object" && typeof o.formato === "string";
  if (temEnvelope && !o.formato!.startsWith("smartchat.flow/")) {
    return { ok: false, why: `Esse arquivo é de outro formato (${String(o.formato).slice(0, 40)}).` };
  }
  const bruto = temEnvelope ? o.graph : cru;
  if (!bruto || typeof bruto !== "object") return { ok: false, why: "O arquivo não traz nenhuma automação dentro." };

  // Aqui é a fronteira: o que vem de fora vira um grafo com a forma certa, ou não vira nada.
  const g = sanitize(bruto, padrao);
  if (!g.nodes.some((n) => n.kind !== "trigger")) return { ok: false, why: "A automação do arquivo está vazia: não tem nenhum bloco além do gatilho." };

  // `validate` é o mesmo que o botão Publicar usa. Um arquivo com pendência ainda entra — como rascunho, para
  // a pessoa terminar — e o que falta é dito na tela em vez de virar um erro só na hora de publicar.
  return { ok: true, nome: String(temEnvelope ? (o.nome ?? "") : "").slice(0, 80) || "Automação importada", graph: g, avisos: validate(g) };
}
