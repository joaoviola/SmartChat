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
