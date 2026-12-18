// A porta de entrada: limite de tentativas, isca para robô e comparação de senha em tempo constante.
//
// O console fica num endereço público e a senha é a única coisa entre ele e qualquer um. Sem limite, um robô
// tenta milhares de senhas por minuto e o Worker ainda cobra por cada uma. Com limite, a mesma lista de senhas
// levaria anos — e você recebe um aviso no telefone enquanto está acontecendo.
//
// A conta fica em D1 (`login_tries`), não em memória: cada requisição do Worker pode cair num isolado diferente,
// e um contador em memória seria zerado a cada vez — ou seja, não seria limite nenhum.
import { alert } from "./health";
import type { Env } from "./setter";

const MINUTO = 60_000;
const JANELA = 15 * MINUTO; // o tempo em que as falhas somam
const LIVRES = 5; // erros antes do primeiro bloqueio: erro de digitação não tranca ninguém
// Cada bloqueio dobra, até seis horas. Quem errou a senha espera um minuto; um robô para na primeira hora.
const ESPERAS = [MINUTO, 5 * MINUTO, 15 * MINUTO, 60 * MINUTO, 3 * 60 * MINUTO, 6 * 60 * MINUTO];
const GERAL = 60; // falhas de todos os endereços juntos na janela: acima disso o ataque é distribuído
const GERAL_LIVRES = 1; // e aí cada endereço novo tem direito a um erro só

export interface Tentativa {
  ip: string;
  fails: number;
  first_at: number;
  until: number | null;
}

// O endereço de quem chamou. No Cloudflare vem no cabeçalho; sem ele, todo mundo divide o mesmo balde, que é o
// lado seguro do erro (limita demais em vez de não limitar).
export const ipOf = (req: Request) => req.headers.get("CF-Connecting-IP") ?? req.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ?? "desconhecido";

// Comparação em tempo constante: duas senhas de mesmo tamanho levam o mesmo tempo, com ou sem acerto. Pela rede
// a diferença é pequena, mas é de graça fechar essa porta.
export function sameSecret(a: string, b: string): boolean {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i % x.length] ?? 0) ^ (y[i % y.length] ?? 0);
  return diff === 0;
}

export type Veredito = { ok: true } | { ok: false; segundos: number };

// Pode tentar? Chamada antes de olhar a senha.
export async function canTry(d1: D1Database, ip: string, now: number): Promise<Veredito> {
  const t = await d1.prepare(`SELECT * FROM login_tries WHERE ip = ?1`).bind(ip).first<Tentativa>();
  if (t?.until && t.until > now) return { ok: false, segundos: Math.ceil((t.until - now) / 1000) };
  return { ok: true };
}

// Errou. Devolve quanto tempo ficará bloqueado (0 = ainda tem tentativas).
export async function failed(env: Env, ip: string, now: number): Promise<number> {
  const d1 = env.DB;
  const t = await d1.prepare(`SELECT * FROM login_tries WHERE ip = ?1`).bind(ip).first<Tentativa>();
  // Fora da janela a contagem recomeça: quem errou uma vez na semana passada não carrega isso para sempre.
  const dentro = t && now - t.first_at < JANELA;
  const fails = (dentro ? t.fails : 0) + 1;
  const first = dentro ? t!.first_at : now;

  // Quantas falhas vieram de todos os endereços na janela. Muitas = ataque com IPs rodando, e aí a paciência
  // com um endereço novo cai para um erro.
  const geral = (await d1.prepare(`SELECT count(*) n FROM login_tries WHERE first_at > ?1`).bind(now - JANELA).first<{ n: number }>())?.n ?? 0;
  const livres = geral >= GERAL ? GERAL_LIVRES : LIVRES;

  let until: number | null = null;
  if (fails > livres) until = now + ESPERAS[Math.min(fails - livres - 1, ESPERAS.length - 1)];

  await d1
    .prepare(
      `INSERT INTO login_tries (ip, fails, first_at, until) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(ip) DO UPDATE SET fails = ?2, first_at = ?3, until = ?4`,
    )
    .bind(ip, fails, first, until)
    .run();

  // Um aviso por hora, no máximo: o telefone não serve de nada se tocar mil vezes.
  if (until && fails >= livres + 3) {
    await alert(
      env,
      "login-attack",
      "Tentativas de entrada no console",
      `${fails} senhas erradas de ${ip} em ${Math.round((now - first) / MINUTO)} min. Bloqueado por ${Math.round((until - now) / MINUTO)} min.`,
      now,
    );
  }
  return until ? Math.ceil((until - now) / 1000) : 0;
}

// Acertou: limpa a ficha daquele endereço.
export const passed = (d1: D1Database, ip: string) => d1.prepare(`DELETE FROM login_tries WHERE ip = ?1`).bind(ip).run();

// Limpeza do que já não conta, pelo cron: a tabela não pode crescer para sempre por causa de um ataque antigo.
export const sweepTries = async (d1: D1Database, now: number): Promise<number> =>
  (await d1.prepare(`DELETE FROM login_tries WHERE first_at < ?1 AND (until IS NULL OR until < ?2)`).bind(now - 24 * 60 * MINUTO, now).run()).meta.changes ?? 0;

// --- a isca ----------------------------------------------------------------------------------------------
// Um campo escondido que pessoa nenhuma vê e robô de formulário preenche, mais o tempo que o formulário levou
// para voltar. Não substitui o limite — é o que faz o robô comum nem chegar a gastar uma tentativa.
export const ISCA = "empresa"; // nome banal de propósito: o robô preenche por parecer um campo de verdade
const RAPIDO_DEMAIS = 1200; // ms. Ninguém digita a senha em menos de um segundo e dois.

export function botSignal(form: FormData, now: number): string | null {
  if (String(form.get(ISCA) ?? "").trim()) return "isca";
  const t = Number(form.get("t") ?? 0);
  // `t` vem do próprio formulário. Um robô pode forjá-lo, e tudo bem: quem forja cai no limite de tentativas.
  if (t > 0 && now - t < RAPIDO_DEMAIS) return "rápido demais";
  return null;
}

// O que a pessoa vê quando o limite fecha a porta. Sem detalhe: nada de dizer quantas tentativas faltam, nem se
// a senha existe — isso é informação de graça para quem está tentando.
export const esperaTexto = (segundos: number) =>
  segundos >= 3600
    ? `Muitas tentativas. Tente de novo em ${Math.ceil(segundos / 3600)} hora${Math.ceil(segundos / 3600) === 1 ? "" : "s"}.`
    : segundos >= 60
      ? `Muitas tentativas. Tente de novo em ${Math.ceil(segundos / 60)} minuto${Math.ceil(segundos / 60) === 1 ? "" : "s"}.`
      : `Muitas tentativas. Tente de novo em ${segundos} segundo${segundos === 1 ? "" : "s"}.`;
