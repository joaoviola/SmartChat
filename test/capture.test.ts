// Validação do que a pessoa digita na DM. É o que separa um contato aproveitável de lixo no CSV.
import { describe, expect, it } from "vitest";
import { cleanName, isEmail, normalizePhone, prettyPhone, wantsToSkip } from "../src/capture";

const ok = (s: string) => {
  const r = normalizePhone(s);
  return r.ok ? r.e164 : `RECUSADO(${r.why})`;
};

describe("telefone", () => {
  it("accepts the shapes people actually type, all landing on the same E.164", () => {
    for (const escrito of ["923000000", "923 000 000", "923-000-000", "+244923000000", "+244 923 000 000", "00244923000000", "(244) 923000000", "0923000000"]) {
      expect(ok(escrito)).toBe("+244923000000");
    }
  });

  it("keeps another country's number when it comes with its code", () => {
    expect(ok("+5511999998888")).toBe("+5511999998888");
    expect(ok("+351912345678")).toBe("+351912345678");
  });

  it("refuses what can't be a phone number", () => {
    expect(ok("")).toBe("RECUSADO(vazio)");
    expect(ok("oi tudo bem")).toBe("RECUSADO(vazio)"); // sem dígito nenhum
    expect(ok("12345")).toBe("RECUSADO(comprimento)");
    expect(ok("+12345678901234567")).toBe("RECUSADO(comprimento)"); // acima dos 15 do E.164
  });

  it("shows the number back in a readable shape", () => {
    expect(prettyPhone("+244923000000")).toBe("+244 923 000 000");
  });
});

describe("email", () => {
  it("lets a normal address through and stops what clearly isn't one", () => {
    expect(isEmail("joao@exemplo.com")).toBe(true);
    expect(isEmail("joao.viola+tag@sub.exemplo.co.ao")).toBe(true);
    expect(isEmail("joao@exemplo")).toBe(false);
    expect(isEmail("sem arroba .com")).toBe(false);
    expect(isEmail("")).toBe(false);
  });
});

describe("recusa", () => {
  it("knows when the person is declining, so the flow stops asking", () => {
    for (const s of ["pular", "agora não", "não tenho", "prefiro não", "depois", "skip"]) {
      expect(wantsToSkip(s)).toBe(true);
    }
    expect(wantsToSkip("joao@exemplo.com")).toBe(false);
    expect(wantsToSkip("923000000")).toBe(false);
  });
});

describe("nome", () => {
  it("pulls the name out of how people answer", () => {
    expect(cleanName("João")).toBe("João");
    expect(cleanName("meu nome é João Viola")).toBe("João Viola");
    expect(cleanName("me chamo Ana")).toBe("Ana");
    expect(cleanName("  maria   das   dores  ")).toBe("maria das dores");
  });

  it("drops emoji and punctuation, and doesn't take a whole sentence as a name", () => {
    expect(cleanName("João 😀!!!")).toBe("João");
    expect(cleanName("sou o Pedro Alves de Souza Lima")).toBe("Pedro Alves de");
  });
});
