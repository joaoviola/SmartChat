// O CSV é o que alimenta a ferramenta de SMS. Se o Excel não abrir direito, ou o "+" sumir do telefone, não serve.
import { describe, expect, it } from "vitest";
import { csvName, toCsv, type Capture } from "../src/capture_store";

const linha = (over: Partial<Capture> = {}): Capture =>
  ({
    id: 1,
    subscriber_id: "L1",
    trigger_id: 7,
    node_id: "c1",
    step: "done",
    name: "João Viola",
    phone: "+244923000000",
    email: null,
    username: "jviola.oficial",
    automation: "Promo de Natal",
    tries: 0,
    asked_at: null,
    created_at: 0,
    done_at: Date.UTC(2026, 11, 9, 14, 30, 0),
    ...over,
  }) as Capture;

describe("CSV dos contatos", () => {
  it("opens cleanly in Portuguese Excel: BOM, semicolons and CRLF", () => {
    const out = toCsv([linha()]);
    expect(out.startsWith("﻿")).toBe(true); // sem o BOM o Excel come os acentos
    expect(out).toContain("nome;telefone;email;instagram;automacao;capturado_em");
    expect(out.endsWith("\r\n")).toBe(true);
    expect(out.split("\r\n")).toHaveLength(3); // cabeçalho, uma linha, o fim
  });

  it("quotes the phone so the spreadsheet keeps the + instead of turning it into a number", () => {
    expect(toCsv([linha()])).toContain('"+244923000000"');
  });

  it("escapes a quote inside a name instead of breaking the column", () => {
    expect(toCsv([linha({ name: 'Ana "Nina" Silva' })])).toContain('"Ana ""Nina"" Silva"');
  });

  it("writes an empty cell for the optional email", () => {
    expect(toCsv([linha({ email: null })])).toContain(';"";"jviola.oficial"');
    expect(toCsv([linha({ email: "a@b.com" })])).toContain('"a@b.com"');
  });

  it("names the file after the automation, with accents and spaces flattened", () => {
    const hoje = Date.UTC(2026, 11, 9);
    expect(csvName("Promo de Natal", hoje)).toBe("captura-promo-de-natal-2026-12-09.csv");
    expect(csvName("Automação Nº 1 — Verão!", hoje)).toBe("captura-automacao-n-1-verao-2026-12-09.csv");
    expect(csvName(null, hoje)).toBe("captura-automacao-2026-12-09.csv");
    expect(csvName("!!!", hoje)).toBe("captura-automacao-2026-12-09.csv"); // sobrou nada utilizável
  });
});
