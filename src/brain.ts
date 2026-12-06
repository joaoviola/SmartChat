import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { KNOWLEDGE } from "./knowledge";
import { SYSTEM_PROMPT } from "./prompt";
import type { Message } from "./db";
import type { Meter } from "./usage";
import { capAddress, leanedOn } from "./voice";

export const STAGES = ["opener", "lead", "qualify", "pitch", "link_sent", "joined", "closed"] as const;

export const Decision = z.object({
  action: z.enum(["reply", "stop", "react", "handoff", "flag"]),
  bubbles: z.array(z.string()),
  stage: z.enum(STAGES),
  note: z.string(),
});
export type Decision = z.infer<typeof Decision>;

const DECISION_SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["reply", "stop", "react", "handoff", "flag"] },
    bubbles: { type: "array", items: { type: "string" } },
    stage: { type: "string", enum: [...STAGES] },
    note: { type: "string" },
  },
  required: ["action", "bubbles", "stage", "note"],
  additionalProperties: false,
};

// Pedido em vez de "Escreva sua próxima mensagem" quando o bot falou por último e o lead ficou quieto.
export const FOLLOW_UP_ASK =
  "A pessoa não respondeu sua última mensagem há algumas horas. Dê um toque com UMA bolha curtinha, tipo \"?\" ou \"viu minha última msg ^\" ou \"ainda por aí?\". Nada além disso: nenhuma pergunta nova, nenhum resumo, nunca se referir ao que você perguntou (nada de \"sem pressa nisso\"). Não repita um toque que você já mandou nesta conversa. Se um lembrete for insistente ou inútil, retorne action \"stop\" sem bolhas.";

export function renderTranscript(name: string | null, history: Message[], ask = "Escreva sua próxima mensagem.", customer: string | null = null, magnet: string | null = null, free: { id: number; name: string }[] = []): string {
  const lines = history.map((m) => `${m.role === "lead" ? "ELA" : "VOCÊ"}: ${m.text}`);
  const guide = magnet ? `\nIsca: a pessoa pediu "${magnet}" ({{GUIDE_LINK}} envia o link dela)` : "";
  const catalog = free.length ? `\n\nMateriais gratuitos que você pode enviar quando pedirem:\n${free.map((m) => `- ${m.name}: {{GUIDE_LINK:${m.id}}}`).join("\n")}` : "";
  const worn = leanedOn(history);
  const skip = worn.length ? `\nPalavras em que você se apoiou ultimamente (não use nesta resposta): ${worn.join(", ")}` : "";
  return `Lead: ${name || "desconhecido"}${customer ? `\nCliente: ${customer}` : ""}${guide}${catalog}\n\nConversa até aqui (da mais antiga para a mais nova):\n${lines.join("\n")}\n${skip}\n${ask}`;
}

// Bubbles must never carry a raw URL or em dash; the link only goes out via the placeholder.
export function cleanBubbles(bubbles: string[]): string[] {
  return bubbles
    .map((b) => b.replace(/—/g, ",").replace(/\s+,/g, ",").trim())
    .filter((b) => b.length > 0)
    .slice(0, 4);
}

export async function decide(apiKey: string, name: string | null, history: Message[], ask?: string, customer: string | null = null, magnet: string | null = null, free: { id: number; name: string }[] = [], live = "", log?: Meter, script: string = SYSTEM_PROMPT, facts: string = KNOWLEDGE): Promise<Decision> {
  const client = new Anthropic({ apiKey });
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: DECISION_SCHEMA } },
    system: [
      { type: "text", text: script },
      { type: "text", text: facts, cache_control: { type: "ephemeral" } },
      ...(live ? [{ type: "text" as const, text: live }] : []),
    ],
    messages: [{ role: "user", content: renderTranscript(name, history, ask, customer, magnet, free) }],
  });
  await log?.(response);
  if (response.stop_reason === "refusal") {
    return { action: "handoff", bubbles: [], stage: "lead", note: "model declined to answer this thread" };
  }
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const decision = Decision.parse(JSON.parse(text));
  return { ...decision, bubbles: capAddress(cleanBubbles(decision.bubbles), history) };
}
