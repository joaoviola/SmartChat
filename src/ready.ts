// What the AI needs before it can answer anyone: a finished script and an Anthropic API key. Everything else (the
// automations, the Inbox, Contacts, the numbers) runs without either, so a fresh install can go live with the AI's
// script still a template. Until both are there the AI can't be switched on and never drafts.

import { KNOWLEDGE } from "./knowledge";
import { SYSTEM_PROMPT } from "./prompt";

const TEMPLATE = /<<FILL/; // a blank left in the script or the product facts

// Why the AI can't run yet, in the console's words; null when it can.
export function aiBlocker(env: { ANTHROPIC_API_KEY?: string }, script: string = SYSTEM_PROMPT + KNOWLEDGE): string | null {
  if (TEMPLATE.test(script)) {
    return "O roteiro da IA ainda não está escrito. Abra Treinar a IA e responda as perguntas que faltam.";
  }
  if (!env.ANTHROPIC_API_KEY) return "A IA precisa de uma chave da Anthropic. Ponha ANTHROPIC_API_KEY no .env e rode `npm run setup`.";
  return null;
}

// O interruptor da IA é do dono, não do roteiro. Ele pode ligar assim que houver chave — o que não pode é uma
// lacuna `<<FILL>>` chegar na DM de um cliente, e isso é barrado no envio (src/setter.ts), que é o lugar certo:
// a trava fica no que sai, não no botão. Com o roteiro pela metade a IA repassa para você em vez de mandar lixo.
export const canSwitchAi = (env: { ANTHROPIC_API_KEY?: string }): boolean => Boolean(env.ANTHROPIC_API_KEY);

// Uma bolha com lacuna por preencher nunca sai. É o que torna seguro deixar o dono ligar quando quiser.
export const hasBlank = (texts: string[]): boolean => texts.some((t) => /<<FILL/.test(t));
