// Captura de contato: validar e normalizar o que a pessoa digita na DM.
//
// DM do Instagram não tem formulário — a Meta não renderiza HTML ali. Então a captura é conversacional: o fluxo
// pergunta, a pessoa responde na própria conversa, e isto aqui decide se a resposta serve.
//
// Telefone é normalizado para E.164 com Angola (+244) como padrão, porque é de onde vem o público desta instalação.
// Aceita o que as pessoas realmente escrevem: com espaços, traços, parênteses, com 00 na frente, com +244, ou só os
// nove dígitos. Número de outro país passa se vier com + e código.

export const AO = { cc: "244", nsn: 9 }; // Angola: 9 dígitos depois do código

export type PhoneResult = { ok: true; e164: string } | { ok: false; why: string };

const digits = (s: string) => s.replace(/[^\d+]/g, "");

export function normalizePhone(input: string, cc = AO.cc): PhoneResult {
  let v = digits(input ?? "").trim();
  if (!v) return { ok: false, why: "vazio" };

  // 00 é o prefixo internacional que se disca; vira + para o resto virar uma regra só.
  if (v.startsWith("00")) v = `+${v.slice(2)}`;
  // Um + no meio é lixo de digitação: só vale o do começo.
  v = v.startsWith("+") ? `+${v.slice(1).replace(/\+/g, "")}` : v.replace(/\+/g, "");

  if (v.startsWith("+")) {
    const n = v.slice(1);
    if (n.length < 8 || n.length > 15) return { ok: false, why: "comprimento" }; // E.164 vai até 15
    return { ok: true, e164: `+${n}` };
  }

  // Sem +: pode já trazer o código do país colado, ou ser só o número local.
  if (v.startsWith(cc) && v.length === cc.length + AO.nsn) return { ok: true, e164: `+${v}` };
  if (v.length === AO.nsn) return { ok: true, e164: `+${cc}${v}` };
  // Alguns escrevem o 0 de tronco antes do número; Angola não usa, mas aparece.
  if (v.length === AO.nsn + 1 && v.startsWith("0")) return { ok: true, e164: `+${cc}${v.slice(1)}` };

  return { ok: false, why: "comprimento" };
}

// Como o número é mostrado de volta para a pessoa confirmar: +244 923 000 000.
export function prettyPhone(e164: string): string {
  const m = e164.match(/^\+(\d{1,3})(\d+)$/);
  if (!m) return e164;
  const grupos = m[2].replace(/(\d{3})(?=\d)/g, "$1 ");
  return `+${m[1]} ${grupos}`;
}

// E-mail é opcional neste fluxo, então a regra é frouxa de propósito: barra o que claramente não é e-mail e deixa
// passar o resto. Validar e-mail a rigor rejeita endereços válidos e irrita quem está só tentando te dar o contato.
export const isEmail = (s: string) => /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/.test(s.trim());

// Palavras com que a pessoa recusa dar o dado. Quem diz isso não deve ser perguntado de novo.
const SKIP = /^(pular|pula|depois|agora n[ãa]o|n[ãa]o|nao|no|skip|deixa|prefiro n[ãa]o|sem email|n[ãa]o tenho)\b/i;
export const wantsToSkip = (s: string) => SKIP.test(s.trim());

// O nome: a pessoa costuma responder "João" ou "me chamo João". Tira o que for frase e fica com o nome.
export function cleanName(input: string): string {
  return (input ?? "")
    .replace(/^(meu nome (é|e)|me chamo|sou o|sou a|eu sou|pode me chamar de|é|e)\s+/i, "")
    .replace(/[^\p{L}\p{M}\s'’-]/gu, "")
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .slice(0, 3)
    .join(" ")
    .slice(0, 60);
}
