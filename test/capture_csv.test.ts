// O CSV é o que alimenta a ferramenta de SMS. O formato segue o template do dono: três colunas e nada mais.
// Coluna a mais vira trabalho de limpeza para quem importa, e o @ do Instagram e a data já estão no painel.
import { describe, expect, it } from "vitest";
import { csvName, toCsv, type Capture } from "../src/capture_store";

const BOM = "﻿";
const CRLF = "\r\n";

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
    sent_at: null,
    send_error: null,
    ...over,
  }) as Capture;

describe("CSV dos contatos", () => {
  it("has exactly the three columns of the owner's template, in order", () => {
    const linhas = toCsv([linha()]).replace(BOM, "").trim().split(CRLF);
    expect(linhas[0]).toBe("nome;telefone;email");
    expect(linhas[1]).toBe('"João Viola";"244923000000";""');
    // Nada do que é da plataforma vai no arquivo.
    expect(linhas[0]).not.toContain("instagram");
    expect(linhas[0]).not.toContain("automacao");
    expect(linhas[0]).not.toContain("capturado_em");
  });

  it("drops the + from the phone, which many SMS tools refuse", () => {
    expect(toCsv([linha()])).toContain('"244923000000"');
    expect(toCsv([linha()])).not.toContain('"+244');
  });

  it("opens cleanly in Portuguese Excel: BOM and CRLF", () => {
    const out = toCsv([linha()]);
    expect(out.startsWith(BOM)).toBe(true); // sem isto o Excel come os acentos
    expect(out.endsWith(CRLF)).toBe(true);
  });

  it("quotes so a quote inside a name never breaks a column", () => {
    expect(toCsv([linha({ name: 'Ana "Nina" Silva' })])).toContain('"Ana ""Nina"" Silva"');
  });

  it("writes an empty cell for the optional email", () => {
    expect(toCsv([linha({ email: null })])).toContain(';""');
    expect(toCsv([linha({ email: "a@b.com" })])).toContain('"a@b.com"');
  });

  it("names the file after the automation, with accents and spaces flattened", () => {
    const hoje = Date.UTC(2026, 11, 9);
    expect(csvName("Promo de Natal", hoje)).toBe("captura-promo-de-natal-2026-12-09.csv");
    expect(csvName("Automação Nº 1 — Verão!", hoje)).toBe("captura-automacao-n-1-verao-2026-12-09.csv");
    expect(csvName(null, hoje)).toBe("captura-automacao-2026-12-09.csv");
  });
});
