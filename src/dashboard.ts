// The console's pages that live here: AI (the setter's switch, its numbers, handoffs, the setting funnel and its
// settings), Inbox (every thread, manual replies inside the 24h window, pause/resume, tags) and Settings, plus the
// routing for all of them. Home is src/home.ts, Contacts src/contacts.ts, My Profile and Help src/console_pages.ts.
// The reviewer login sees only test threads (leads.test = 1) and never Settings. Styles: theme.ts.

import { esc, page, type Role } from "./admin";
import { DISCLOSURE } from "./autonomy";
import { helpPage, profilePage } from "./console_pages";
import { contactsPage } from "./contacts";
import { homePage } from "./home";
import { STAGES } from "./brain";
import * as db from "./db";
import { BASE_URL } from "./links";
import { COMMUNITY, skoolLinkSql } from "./brand";
import { midKey, react } from "./meta";
import { flowChart } from "./flowchart";
import { waitingLeads } from "./health";
import { aiBlocker, canSwitchAi } from "./ready";
import { addDoc, block as kbBlock, docs as kbDocs, fetchPage, removeDoc, BUDGET_CHARS as KB_BUDGET, DOC_TYPES as KB_TYPES } from "./knowledge_base";
import { allCaptures, captureCounts, csvName, dropAllCaptures, dropCapture, dropUndelivered, editCapture, toCsv, type Capture } from "./capture_store";
import { cleanName, normalizePhone } from "./capture";
import { HOOK_ON, HOOK_SECRET, HOOK_URL, testHook } from "./capture_hook";
import { putImage } from "./media_store";
import { namedLinks, sameName, saveNamedLinks } from "./named_links";
import { saveAnswers, script as trainedScript, slots, answers as trainAnswers } from "./training";
import { getConfig, saveConfig } from "./settings";
import { ping } from "./live";
import { sendDraft, type Env } from "./setter";
import { icon, isImageLogo, logoMark, STAGE_COLOR } from "./theme";
import { resolveThread, type MediaRow, type Resolved } from "./attachments";
import { actsHtml, messageHtml, previewText, quoteHtml, THREAD_ASSETS } from "./thread_view";

// Marks drafts that are really the owner typing in the inbox, so they don't count as AI messages.
export const MANUAL_NOTE = "sent by hand from the inbox";

const DAY = 24 * 60 * 60 * 1000;
export const RANGES = { "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY, all: Infinity } as const;
export type Range = keyof typeof RANGES;
export const RANGE_LABEL: Record<Range, string> = { "7d": "Últimos 7 dias", "30d": "Últimos 30 dias", "90d": "Últimos 90 dias", all: "Todo o período" };

export function ago(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return m < 60 ? `${m}min` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

export function agoLong(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  const [n, unit] = m < 60 ? [m, "minuto"] : m < 1440 ? [Math.floor(m / 60), "hora"] : [Math.floor(m / 1440), "dia"];
  return m < 1 ? "agora mesmo" : `há ${n} ${unit}${n === 1 ? "" : "s"}`;
}

// Time left to reply to this lead (Instagram's 24h window from their last message), 0 when closed.
export function windowLeft(lead: Pick<db.Lead, "last_inbound_at">, now: number): number {
  return lead.last_inbound_at ? Math.max(0, lead.last_inbound_at + db.WINDOW_MS - now) : 0;
}

const hm = (ms: number) => `${Math.floor(ms / 3_600_000)}h ${Math.floor((ms % 3_600_000) / 60_000)}m`;

type Named = { username: string | null; first_name: string | null; subscriber_id: string };
const nameOf = (l: Named) => esc(l.username ? `@${l.username}` : l.first_name || l.subscriber_id);
const initial = (l: Named) => esc((l.username || l.first_name || "?").replace(/^[^\p{L}\p{N}]+/u, "").charAt(0).toUpperCase() || "?");
const AV = ["#5764fa", "#9b62de", "#ec5aa5", "#f5a83a", "#2bca62", "#4b8ef0", "#e5484d", "#14b8a6"];
// Their Instagram picture when we have one (an expired CDN link falls back to the initial underneath).
export const avatar = (l: Named & { profile_pic?: string | null }, cls = "") =>
  `<span class="av ${cls}" style="background:${AV[[...l.subscriber_id].reduce((a, c) => a + c.charCodeAt(0), 0) % AV.length]}">${initial(l)}${
    l.profile_pic ? `<img src="${esc(l.profile_pic)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""
  }</span>`;
// Group chats (src/sync.ts): everyone in it but you, as Instagram listed them. A people icon for a picture.
type Member = { id: string; username: string | null };
const membersOf = (l: { members?: string | null }): Member[] => {
  try {
    return l.members ? (JSON.parse(l.members) as Member[]) : [];
  } catch {
    return [];
  }
};
const groupName = (ms: Member[]) => esc(ms.slice(0, 3).map((m) => m.username ?? "alguém").join(", ") + (ms.length > 3 ? ` +${ms.length - 3}` : ""));
const groupAvatar = (cls = "") => `<span class="av grp ${cls}">${icon("users", 20, 1.8)}</span>`;
// Whether the AI will answer this thread: the master switch, then the lead's own state.
export const aiState = (aiOn: boolean, status: string) =>
  status === "flagged" ? "Sinalizado" : status === "done" ? "Encerrado" : !aiOn ? "IA desligada" : status === "paused" ? "Pausado" : "IA ligada";
// Os estágios ficam em inglês no banco (`leads.stage`); só o rótulo exibido é traduzido.
const STAGE_PT: Record<string, string> = { opener: "Abertura", lead: "Conhecendo", qualify: "Qualificação", pitch: "Oferta", link_sent: "Link enviado", joined: "Entrou", closed: "Encerrado" };
const stageName = (s: string) => esc(STAGE_PT[s] ?? s.charAt(0).toUpperCase() + s.slice(1).replace("_", " "));
const stageTag = (s: string) => `<span class="stg" style="color:${STAGE_COLOR[s] ?? "#8e8e8e"}">${stageName(s)}</span>`;

// ---------- AI ----------

// Stage funnel: a lead "reached" a stage if any draft (or its current stage) put it there or further along.
const FUNNEL = STAGES.filter((s) => s !== "closed");
const MOVES: Record<(typeof FUNNEL)[number], [label: string, desc: string, pipe: string, icon: string]> = {
  opener: ["Abertura", "A primeira mensagem e a resposta", "Leads", "star"],
  lead: ["Conhecendo a pessoa", "O que ela faz e em que ponto está", "Engajados", "comment"],
  qualify: ["Qualificação", "O objetivo, a lacuna e se ela está pronta", "Qualificando", "hourglass"],
  pitch: ["Oferta", "A comunidade e por que combina com ela", "Ofertados", "megaphone"],
  link_sent: ["Link enviado", "O link do Skool está na DM dela", "Link enviado", "send"],
  joined: ["Entrou", "Uma entrada no Skool verificada que veio das DMs", "Entrou", "trophy"],
};

export function funnel(rows: { subscriber_id: string; stage: string | null }[]): { stage: string; reached: number; through: number }[] {
  const best = new Map<string, number>();
  for (const r of rows) {
    const i = FUNNEL.indexOf(r.stage as (typeof FUNNEL)[number]);
    best.set(r.subscriber_id, Math.max(best.get(r.subscriber_id) ?? 0, i));
  }
  const reached = FUNNEL.map((_, i) => [...best.values()].filter((b) => b >= i).length);
  return FUNNEL.map((stage, i) => ({ stage, reached: reached[i], through: reached[i + 1] ?? 0 }));
}

// The AI setter's own page: its master switch, what it sent and what that led to, who's waiting on a human, the
// setting funnel, then how it behaves, what it learned and who it must never answer.
export async function aiPage(env: Env, who: Role, range: Range, now: number, saved = false): Promise<Response> {
  // D1 can't bind -Infinity (it came back as no rows), so "all time" starts at 0.
  const since = range === "all" ? 0 : now - RANGES[range];
  const D = env.DB;
  const scope = `(?2 = 'admin' OR l.test = 1) AND l.members IS NULL`; // group chats aren't leads
  const n = async (sql: string, ...more: unknown[]) => (await D.prepare(sql).bind(since, who, ...more).first<{ n: number }>())?.n ?? 0;

  const conversations = await n(
    `SELECT COUNT(DISTINCT m.subscriber_id) n FROM messages m JOIN leads l ON l.subscriber_id = m.subscriber_id WHERE m.created_at >= ?1 AND ${scope}`,
  );
  const aiSent = await n(
    `SELECT COALESCE(SUM(json_array_length(d.bubbles)), 0) n FROM drafts d JOIN leads l ON l.subscriber_id = d.subscriber_id
     WHERE d.status = 'sent' AND d.created_at >= ?1 AND d.note IS NOT ?3 AND ${scope}`,
    MANUAL_NOTE,
  );
  const linksSent = await n(
    `SELECT COUNT(*) n FROM messages m JOIN leads l ON l.subscriber_id = m.subscriber_id
     WHERE m.role = 'bot' AND m.created_at >= ?1 AND ${scope}
       AND (instr(m.text, ?3) > 0 OR instr(m.text, ?4) > 0 OR ${skoolLinkSql("m.text")})`,
    env.SKOOL_LINK,
    `${BASE_URL}/l/`,
  );
  const clicks = await D.prepare(
    `SELECT COUNT(*) n, COUNT(DISTINCT c.subscriber_id) people FROM clicks c JOIN leads l ON l.subscriber_id = c.subscriber_id WHERE c.created_at >= ?1 AND ${scope}`,
  )
    .bind(since, who)
    .first<{ n: number; people: number }>();
  const flagged = await n(`SELECT COUNT(*) n FROM leads l WHERE l.status = 'flagged' AND ?1 = ?1 AND ${scope}`);

  // Handoffs: the AI (or the owner) paused the thread and the lead is waiting on a human. Friends & family are the owner's by
  // hand and never the AI's, so they're never "handed off".
  const { results: handoffs } = await D.prepare(
    `SELECT l.*, m.text AS last_text, m.created_at AS last_at FROM leads l
     JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE subscriber_id = l.subscriber_id AND role = 'lead')
     WHERE l.status = 'paused' AND ${db.leadSpokeLast("l")} AND ?1 = ?1 AND ${scope}
       AND NOT EXISTS (SELECT 1 FROM lead_tags t WHERE t.subscriber_id = l.subscriber_id AND t.tag = '${db.FRIEND}') ORDER BY m.created_at`,
  )
    .bind(since, who)
    .all<db.Lead & { last_text: string; last_at: number }>();

  const active = `l.subscriber_id IN (SELECT subscriber_id FROM messages WHERE created_at >= ?1)`;
  // Furthest move each lead actually reached in their thread (src/moves.ts, kept current by the cron).
  // Joined only counts when the join itself landed in this range: a member from weeks ago who comments today stops at Link sent.
  const { results: stageRows } = await D.prepare(
    `SELECT l.subscriber_id, CASE WHEN l.move = 'joined' AND NOT EXISTS (SELECT 1 FROM joins j WHERE j.subscriber_id = l.subscriber_id
       AND j.confidence = 'confirmed' AND j.path IN ('set', 'asked') AND j.joined_at >= ?1) THEN 'link_sent' ELSE l.move END AS stage
     FROM leads l WHERE ${active} AND ${scope}`,
  )
    .bind(since, who)
    .all<{ subscriber_id: string; stage: string | null }>();
  const closed = await n(`SELECT COUNT(*) n FROM leads l WHERE l.stage = 'closed' AND ${active} AND ${scope}`);
  const steps = funnel(stageRows);

  const { results: recentClicks } = await D.prepare(
    `SELECT l.subscriber_id, l.username, l.first_name, COUNT(*) n, MAX(c.created_at) at FROM clicks c JOIN leads l ON l.subscriber_id = c.subscriber_id
     WHERE c.created_at >= ?1 AND ${scope} GROUP BY l.subscriber_id ORDER BY at DESC LIMIT 10`,
  )
    .bind(since, who)
    .all<Named & { n: number; at: number }>();

  const trackOn = (await getConfig(env)).track_links;
  // Claude spend (src/usage.ts), admin only.
  const spend = (await n(`SELECT COALESCE(SUM(cost_micros), 0) n FROM ai_usage WHERE created_at >= ?1 AND ?2 = 'admin'`)) / 1e6;
  // Leads nobody is answering (admin only). Delivery failures are on Home.
  const waiting = who === "admin" ? await waitingLeads(env, now) : { broken: 0, offWaiting: 0 };

  const label = RANGE_LABEL[range];
  const stat = (v: number, name: string, ic: string, sub = label) =>
    `<div class="stat"><div class="lbl">${name}</div><b>${v.toLocaleString("pt-BR")}</b><small>${sub}</small></div>`;
  const leadRow = (l: Named, line: string, right: string) =>
    `<a class="li" href="/admin/inbox/${esc(l.subscriber_id)}">${avatar(l)}
     <div class="grow"><div class="t">${nameOf(l)}</div>${line ? `<div class="s">${line}</div>` : ""}</div>
     <span class="st">${right}</span>${icon("chevron")}</a>`;
  const pipe = steps
    .map((s, i) => {
      const [, , name, ic] = MOVES[s.stage as keyof typeof MOVES];
      const prev = i ? steps[i - 1].reached : s.reached;
      const pct = prev ? ((100 * s.reached) / prev).toFixed(1) : "0.0";
      return `<div><div class="lbl">${name}</div><span class="ic">${icon(ic, 14)}</span><div class="n">${s.reached}</div>
        <span class="pct" style="border-color:${STAGE_COLOR[s.stage]}">${i ? pct : "100"}%</span></div>`;
    })
    .join("");
  const problemRow = (title: string, line: string, right: string) =>
    `<div class="row"><span><b>${esc(title)}</b><br><small>${esc(line)}</small></span><span class="st">${right}</span></div>`;
  const aiOn = env.AUTOPILOT === "true";
  const ranges = (Object.keys(RANGES) as Range[])
    .map((r) => `<a href="?range=${r}"${r === range ? ' class="on" aria-current="true"' : ""} aria-label="${RANGE_LABEL[r]}"><span class="w">${r === "all" ? "Todo o período" : r.replace("d", " dias")}</span><span class="n">${r === "all" ? "Tudo" : r}</span></a>`)
    .join("");
  const aiRows = [
    waiting.broken ? problemRow("IA não está respondendo", `${waiting.broken} leads escreveram há mais de 30 min e a IA está ligada para eles, mas nada foi redigido.`, "agora") : "",
    waiting.offWaiting ? problemRow("A IA está desligada", `${waiting.offWaiting} leads escreveram há mais de 30 min e ninguém respondeu.`, "agora") : "",
  ].join("");
  // No script or no API key yet: the switch says what's missing and can't be turned on (turning off always works).
  const t = await trainedScript(env.DB);
  const blocker = aiBlocker(env, t.prompt + t.knowledge);
  // Pode ligar com chave; o roteiro incompleto não trava o botão, trava o envio (hasBlank em setter.ts).
  const canSwitch = aiOn || canSwitchAi(env);
  return page(
    "AI",
    `<div class="card aisw"><div><h2>Respostas da IA ${aiOn ? "ligadas" : "desligadas"}</h2><p class="sub">${
      blocker && !aiOn
        ? `${esc(blocker)} Você pode ligar mesmo assim: enquanto houver lacuna, a IA repassa a conversa para você em vez de mandar texto incompleto. <a href="/admin/ai/treinar">Treinar a IA</a>`
        : aiOn
          ? "A IA responde as DMs sozinha em segundos, na sua voz, seguindo seu script."
          : "A IA não escreve nada. As automações continuam rodando e você responde pela Caixa de entrada. Você pode ligá-la em uma conversa específica de dentro dela."
    }</p></div>
<form method="post" action="/admin/ai"><button type="${who === "admin" && canSwitch ? "submit" : "button"}" aria-pressed="${aiOn}"${canSwitch ? "" : " disabled"}>${aiOn ? "Desligar" : canSwitch ? "Ligar" : "Falta a chave"}<span class="tog${aiOn ? " on" : ""}"></span></button></form></div>
<div class="stats">${[
      stat(conversations, "Conversas", "users"),
      stat(aiSent, "Mensagens enviadas pela IA", "bot", who === "admin" ? `US$ ${spend.toFixed(2)} em IA · ${label}` : label),
      stat(linksSent, "Links enviados", "link"),
      stat(clicks?.n ?? 0, "Cliques no link", "click", clicks?.people ? `${clicks.people} ${clicks.people === 1 ? "pessoa" : "pessoas"} · ${label}` : label),
      stat(handoffs.length, "Repasses esperando", "hand", "Agora"),
      stat(flagged, "Sinalizados", "flag", "Agora"),
    ].join("")}</div>
${aiRows ? `<div class="card flush"><div class="ch"><div><h2>Precisa de atenção</h2><p>Leads que escreveram há um tempo e não tiveram resposta.</p></div></div>${aiRows}</div>` : ""}
<div class="card flush"><div class="ch"><div><h2>Repasses</h2><p>Conversas que sua IA passou para você e estão esperando sua resposta.</p></div>
  <div style="text-align:right"><span class="big">${handoffs.length}</span> <span class="amber">waiting</span></div></div>
${handoffs.map((h) => leadRow(h, esc(previewText(h.last_text).slice(0, 140)), agoLong(now - h.last_at))).join("") || '<div class="empty">Ninguém esperando por você.</div>'}</div>
<div class="card"><div class="ch"><div><h2>Etapas da negociação</h2><p>Todo lead ativo neste período, pela etapa mais avançada que alcançou.${closed ? ` ${closed} encerrados.` : ""}</p></div>
  <a href="/admin/inbox">Abrir a caixa de entrada →</a></div>
${flowChart(steps, Object.fromEntries(steps.map((s) => [s.stage, MOVES[s.stage as keyof typeof MOVES][0]])), STAGE_COLOR)}
<p class="foot-note">De Conhecendo a pessoa em diante, a altura da barra está em escala (as aberturas dão a entrada). Passe o mouse ou toque numa etapa para ver quantos passaram.</p>
<div class="pipe">${pipe}</div></div>
<div class="card flush"><div class="ch"><div><h2>Links</h2><p>Quem abriu o link de ${esc(COMMUNITY)} que sua IA enviou. Pré-visualizações de link não são contadas.</p></div></div>
${
  recentClicks.map((c) => leadRow(c, `abriu ${c.n}×`, agoLong(now - c.at))).join("") ||
  `<div class="empty">${trackOn ? "Nenhum clique neste período ainda." : 'O rastreio de links está desligado. <a href="/admin/settings">Ligue Rastrear cliques no link nas Configurações</a> para contar quem abre seu link.'}</div>`
}</div>
${who === "admin" ? await aiSettings(env, saved) : ""}`,
    who,
    env,
    { actions: `<nav class="seg" aria-label="Período">${ranges}</nav>` },
  );
}

// ---------- Inbox ----------

// Instagram's own composer icons (instagram.com/direct, 2026-10-29).
const EMOJI_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.83 10.997a1.167 1.167 0 1 0 1.167 1.167 1.167 1.167 0 0 0-1.167-1.167Zm-6.5 1.167a1.167 1.167 0 1 0-1.166 1.167 1.167 1.167 0 0 0 1.166-1.167Zm5.163 3.24a3.406 3.406 0 0 1-4.982.007 1 1 0 1 0-1.557 1.256 5.397 5.397 0 0 0 8.09 0 1 1 0 0 0-1.55-1.263ZM12 .503a11.5 11.5 0 1 0 11.5 11.5A11.513 11.513 0 0 0 12 .503Zm0 21a9.5 9.5 0 1 1 9.5-9.5 9.51 9.51 0 0 1-9.5 9.5Z"/></svg>`;
const SEND_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22.513 3.576C21.826 2.552 20.617 2 19.384 2H4.621c-1.474 0-2.878.818-3.46 2.173-.6 1.398-.297 2.935.784 3.997l3.359 3.295a1 1 0 0 0 1.195.156l8.522-4.849a1 1 0 1 1 .988 1.738l-8.526 4.851a1 1 0 0 0-.477 1.104l1.218 5.038c.343 1.418 1.487 2.534 2.927 2.766.208.034.412.051.616.051 1.26 0 2.401-.644 3.066-1.763l7.796-13.118a3.572 3.572 0 0 0-.116-3.863Z"/></svg>`;
const X_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><polyline fill="none" points="20.643 3.357 12 12 3.353 20.647" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="3"/><line fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" x1="20.649" x2="3.354" y1="20.649" y2="3.354"/></svg>`;

interface InboxRow extends db.Lead {
  last_text: string | null;
  last_role: string | null;
  last_sender: string | null;
  waiting: number;
  last_at: number | null;
}

const FILTERS = ["q", "status", "stage", "tag"] as const;
const PAGE = 50;

// The list's filters as a query string, rebuilt from known keys only (it rides along in redirects).
function filterQs(q: URLSearchParams): string {
  const out = new URLSearchParams();
  for (const k of FILTERS) if (q.get(k)) out.set(k, q.get(k)!);
  const s = out.toString();
  return s ? `?${s}` : "";
}

// `panes`: the Inbox's own live refreshes, hover prefetches and clicks (header X-Inbox: panes) only swap the list and
// thread panes in, never the "N conversations" line or the tag picker, so those two queries are skipped for them.
export async function inboxPage(env: Env, who: Role, q: URLSearchParams, now: number, lead: db.Lead | null = null, panes = false): Promise<Response> {
  const aiOn = env.AUTOPILOT === "true";
  const search = (q.get("q") ?? "").trim().replace(/^@/, "");
  const status = q.get("status") ?? "";
  const stage = q.get("stage") ?? "";
  const tag = q.get("tag") ?? "";
  const pageNo = Math.max(0, Math.floor(Number(q.get("p")) || 0));
  // Sorted on leads.last_at (kept current by a trigger on messages), 50 a page: fine at tens of thousands of threads.
  const where = `(?1 = 'admin' OR l.test = 1)
       AND (?2 = '' OR l.username LIKE ?2 OR l.first_name LIKE ?2 OR l.members LIKE ?2)
       AND (?3 = '' OR l.status = ?3) AND (?4 = '' OR l.stage = ?4)
       AND (?5 = '' OR EXISTS (SELECT 1 FROM lead_tags WHERE subscriber_id = l.subscriber_id AND tag = ?5))`;
  const args = [who, search ? `%${search}%` : "", status, stage, tag] as const;
  const { results } = await env.DB.prepare(
    `SELECT l.*, m.text AS last_text, m.role AS last_role, m.sender AS last_sender, m.created_at AS last_at, ${db.leadSpokeLast("l")} AS waiting
     FROM leads l LEFT JOIN messages m ON m.id = COALESCE(l.last_msg_id, (SELECT MAX(id) FROM messages WHERE subscriber_id = l.subscriber_id))
     WHERE ${where}
     ORDER BY COALESCE(l.last_at, l.created_at) DESC LIMIT ${PAGE + 1} OFFSET ${pageNo * PAGE}`,
  )
    .bind(...args)
    .all<InboxRow>();
  const more = results.length > PAGE;
  if (more) results.pop();
  // Counting reads every lead that matches, so a first page that isn't full counts itself.
  const total = panes
    ? null
    : pageNo === 0 && !more
      ? results.length
      : ((await env.DB.prepare(`SELECT COUNT(*) n FROM leads l WHERE ${where}`).bind(...args).first<{ n: number }>())?.n ?? 0);
  const { results: allTags } = panes
    ? { results: [] }
    : await env.DB.prepare(`SELECT DISTINCT t.tag FROM lead_tags t JOIN leads l ON l.subscriber_id = t.subscriber_id WHERE ?1 = 'admin' OR l.test = 1 ORDER BY t.tag`)
        .bind(who)
        .all<{ tag: string }>();

  const fq = filterQs(q);
  const chipHref = (k: "status" | "stage" | "", v: string) => {
    const p = new URLSearchParams();
    if (search) p.set("q", search);
    if (tag) p.set("tag", tag);
    if (k) p.set(k, v);
    return `/admin/inbox${p.toString() ? `?${p}` : ""}`;
  };
  const tab = (text: string, k: "status" | "", v: string, on: boolean) => `<a class="${on ? "on" : ""}" href="${esc(chipHref(k, v))}">${text}</a>`;
  const tabs = [
    tab("All", "", "", !status),
    tab("Active", "status", "active", status === "active"),
    tab("Paused", "status", "paused", status === "paused"),
    tab("Flagged", "status", "flagged", status === "flagged"),
    tab("Done", "status", "done", status === "done"),
  ].join("");
  // Stage options open the same URLs the stage chips did; "Any stage" keeps the status tab.
  const stageSelect = `<select aria-label="Estágio" onchange="location.href=this.value"><option value="${esc(chipHref(status ? "status" : "", status))}">Qualquer estágio</option>${STAGES.map(
    (s) => `<option value="${esc(chipHref("stage", s))}"${stage === s ? " selected" : ""}>${stageName(s)}</option>`,
  ).join("")}</select>`;
  const tagSelect = allTags.length
    ? `<form method="get">${search ? `<input type="hidden" name="q" value="${esc(search)}">` : ""}${status ? `<input type="hidden" name="status" value="${esc(status)}">` : ""}${
        stage ? `<input type="hidden" name="stage" value="${esc(stage)}">` : ""
      }<select name="tag" aria-label="Etiqueta" onchange="this.form.submit()"><option value="">Qualquer etiqueta</option>${allTags
        .map((t) => `<option${t.tag === tag ? " selected" : ""}>${esc(t.tag)}</option>`)
        .join("")}</select></form>`
    : "";

  const rows = results
    .map((l) => {
      const group = db.isGroup(l.subscriber_id) ? membersOf(l) : null;
      const by = group && l.last_role === "lead" ? group.find((m) => m.id === l.last_sender)?.username : null;
      const last = l.last_text ? `${l.last_role === "bot" ? "You: " : by ? `${esc(by)}: ` : ""}${esc(previewText(l.last_text).slice(0, 90))}` : "";
      const ai = group ? "Grupo" : aiState(aiOn, l.status);
      // AI on / AI off just repeat the master switch, so only screen readers get them; Paused/Flagged/Closed show.
      const aiCls = ai.startsWith("AI") ? "sr" : ai.toLowerCase();
      const waiting = l.waiting === 1 && l.status !== "done"; // a handoff's hold-on line still leaves them waiting
      return `<a class="conv${lead?.subscriber_id === l.subscriber_id ? " on" : ""}${waiting ? " unread" : ""}" href="/admin/inbox/${esc(l.subscriber_id)}${esc(fq)}"><span class="avw">${group ? groupAvatar() : avatar(l)}${
        windowLeft(l, now) ? '<i class="wo" title="Janela de resposta aberta"></i>' : ""
      }</span>
        <div class="grow"><div class="top1"><b>${group ? groupName(group) : nameOf(l)}</b>${group ? "" : stageTag(l.stage)}</div>
        <div class="prev"><span class="ai ${aiCls}">${ai}</span><span class="txt">${last}</span>${l.last_at ? `<span class="when">${ago(now - l.last_at)}</span>` : ""}</div></div>${
          waiting ? '<i class="ud" title="Esperando resposta"></i>' : ""
        }</a>`;
    })
    .join("");

  const list = `<section class="pane ib-list"><div class="lh"><h1>Caixa de entrada</h1>
    <nav class="tabs">${tabs}</nav>
    <form method="get" class="srch">${icon("search")}
    <input name="q" value="${esc(search)}" placeholder="Buscar @usuário" aria-label="Buscar">${status ? `<input type="hidden" name="status" value="${esc(status)}">` : ""}${
      stage ? `<input type="hidden" name="stage" value="${esc(stage)}">` : ""
    }${tag ? `<input type="hidden" name="tag" value="${esc(tag)}">` : ""}</form>
    <div class="count"><span>${total === null ? "" : `${total.toLocaleString("pt-BR")} ${total === 1 ? "conversa" : "conversas"}`}</span><span class="fl">${stageSelect}${tagSelect}</span></div></div>
    <div class="convs">${rows || '<div class="empty" style="padding:16px 24px">Nenhuma conversa corresponde.</div>'}${pager(q, pageNo, more)}</div></section>`;

  const body = lead
    ? await threadPanes(env, lead, now, q.get("msg"), fq)
    : `<section class="pane ib-thread"><div class="placeholder"><span class="ring">${icon("send", 44, 1.4)}</span><b>Suas mensagens</b>Escolha uma conversa para começar</div></section>`;
  const res = await page("Inbox", `${THREAD_ASSETS}<div class="ib${lead ? " open" : ""}">${list}${body}</div>${INBOX_JS}`, who, env);
  res.headers.set("Vary", "X-Inbox"); // the browser must never show a panes-only copy as the page (back / forward)
  return res;
}

// Newer / Older links under the list, keeping the filters.
function pager(q: URLSearchParams, pageNo: number, more: boolean): string {
  const href = (n: number) => {
    const p = new URLSearchParams(filterQs(q).slice(1));
    if (n) p.set("p", String(n));
    return `/admin/inbox${p.toString() ? `?${p}` : ""}`;
  };
  if (!pageNo && !more) return "";
  return `<div class="pager">${pageNo ? `<a href="${esc(href(pageNo - 1))}">Mais recentes</a>` : "<span></span>"}${more ? `<a href="${esc(href(pageNo + 1))}">Mais antigas</a>` : ""}</div>`;
}

async function threadPanes(env: Env, lead: db.Lead, now: number, msg: string | null, fq: string): Promise<string> {
  const id = esc(lead.subscriber_id);
  const history = (await db.history(env.DB, lead.subscriber_id, 1000)) as MediaRow[];
  // Media already in the cache renders inline; the rest loads through the media proxy as it scrolls into view, so
  // opening a thread never waits on Instagram (it took 1.5s with photos or voice notes in it).
  const media = await resolveThread(env.DB, null, lead.subscriber_id, history, now).catch((e) => {
    console.error(`media for ${lead.subscriber_id}:`, e);
    return new Map<string, Resolved>();
  });
  const { results: tags } = await env.DB.prepare(`SELECT tag FROM lead_tags WHERE subscriber_id = ?1 ORDER BY tag`).bind(lead.subscriber_id).all<{ tag: string }>();
  const clicks = await env.DB.prepare(`SELECT COUNT(*) n, MAX(created_at) at FROM clicks WHERE subscriber_id = ?1`)
    .bind(lead.subscriber_id)
    .first<{ n: number; at: number | null }>();
  // Why the AI handed off or flagged, or what it last made of them: its newest note.
  const aiNote = await env.DB.prepare(`SELECT note FROM drafts WHERE subscriber_id = ?1 AND note IS NOT NULL AND note != '' ORDER BY id DESC LIMIT 1`)
    .bind(lead.subscriber_id)
    .first<{ note: string }>();

  const sending = await env.DB.prepare(`SELECT 1 FROM drafts WHERE subscriber_id = ?1 AND status IN ('sending', 'pending') AND send_after IS NOT NULL`)
    .bind(lead.subscriber_id)
    .first();
  const typing = aiWorking(lead, now) || Boolean(sending);
  const left = windowLeft(lead, now);
  const paused = lead.status !== "active";
  const soloOn = lead.ai_on === 1 && !paused; // AI on for just this thread while the master switch is off
  const keep = `<input type="hidden" name="f" value="${esc(fq)}">`;
  // Group chats: everyone in it, with the names and pictures of those who have a thread of their own.
  const group = db.isGroup(lead.subscriber_id) ? membersOf(lead) : null;
  const people = new Map<string, Named & { profile_pic?: string | null }>();
  const ownThread = new Set<string>();
  if (group) {
    for (const m of group) people.set(m.id, { subscriber_id: m.id, username: m.username, first_name: null });
    const ids = [...new Set([...group.map((m) => m.id), ...history.flatMap((m) => (m.sender ? [m.sender] : []))])];
    const { results } = await env.DB.prepare(`SELECT subscriber_id, username, first_name, profile_pic FROM leads WHERE subscriber_id IN (SELECT value FROM json_each(?1))`)
      .bind(JSON.stringify(ids))
      .all<Named & { profile_pic: string | null }>();
    for (const r of results) {
      people.set(r.subscriber_id, { ...r, username: r.username ?? people.get(r.subscriber_id)?.username ?? null });
      ownThread.add(r.subscriber_id);
    }
  }
  const who = (m: MediaRow) => (group ? (m.sender ? people.get(m.sender) : undefined) ?? { subscriber_id: "?", username: null, first_name: "Member" } : lead);
  // Swipe-to-reply: the messages being answered, from this page of the thread or looked up when they're older.
  // Keyed by id and by midKey too: after a switch of login, a reply's id for the original isn't the one we stored.
  const byMid = new Map<string, MediaRow>();
  const remember = (m: MediaRow) => {
    if (m.mid) byMid.set(m.mid, m);
    const k = midKey(m.mid);
    if (k) byMid.set(k, m);
  };
  history.forEach(remember);
  const original = (to: string) => byMid.get(to) ?? byMid.get(midKey(to) ?? to);
  const older = [...new Set(history.flatMap((m) => (m.reply_to && !original(m.reply_to) ? [m.reply_to] : [])))].slice(0, 200);
  if (older.length) {
    const { results } = await env.DB.prepare(
      `SELECT * FROM messages WHERE subscriber_id = ?1 AND (mid IN (SELECT value FROM json_each(?2)) OR mkey IN (SELECT value FROM json_each(?3)))`,
    )
      .bind(lead.subscriber_id, JSON.stringify(older), JSON.stringify(older.flatMap((o) => midKey(o) ?? [])))
      .all<MediaRow>();
    results.forEach(remember);
  }
  const replyName = lead.first_name?.trim().split(/\s+/)[0] || lead.username || "They";
  // IG-style: a centered time above the first message and after any hour-long gap; the sender's picture by the
  // last bubble of each of their runs (same sender, under 10 minutes apart), and in a group their name over the first.
  const same = (a: MediaRow | undefined, b: MediaRow) => Boolean(a && a.role === b.role && (a.sender ?? null) === (b.sender ?? null));
  const msgs = history
    .map((m, i) => {
      const prev = history[i - 1];
      const next = history[i + 1];
      const stamp = !prev || m.created_at - prev.created_at > 60 * 60_000;
      const tail = m.role === "lead" && (!next || !same(next, m) || next.created_at - m.created_at > 10 * 60_000);
      const head = group && m.role === "lead" && (!same(prev, m) || m.created_at - (prev?.created_at ?? 0) > 10 * 60_000);
      const p = who(m);
      const quote = m.reply_to ? quoteHtml(m, original(m.reply_to) ?? null, replyName) : "";
      return `${stamp ? `<time data-t="${m.created_at}"></time>` : ""}${head ? `<div class="gs">${esc(p.username || p.first_name || "Member")}</div>` : ""}${quote}${messageHtml(
        m,
        m.mid ? media.get(m.mid) : undefined,
        tail ? avatar(p, "xs") : "",
        m.unsent_at || group ? "" : actsHtml(m),
      )}`;
    })
    .join("");
  const tagChips = tags
    .map((t) => `<span class="chip">${esc(t.tag)}<button formaction="/admin/inbox/${id}/untag" name="tag" value="${esc(t.tag)}" title="Remover">×</button></span>`)
    .join("");

  const aiToggle = group
    ? ""
    : `<form method="post">${keep}${
        env.AUTOPILOT === "true"
          ? `<button class="aitog" formaction="/admin/inbox/${id}/${paused ? "resume" : "pause"}" title="${paused ? "Religar a IA nesta conversa" : "Parar a IA nesta conversa"}">
      <span class="tog${paused ? "" : " on"}"></span><span class="lbl">${paused ? "Pausada aqui" : "IA ligada"}</span></button>`
          : `<button class="aitog" formaction="/admin/inbox/${id}/ai" title="${soloOn ? "Desligar a IA nesta conversa" : "A chave geral está desligada: ligar a IA só nesta conversa"}">
      <span class="tog${soloOn ? " on" : ""}"></span><span class="lbl">${soloOn ? "AI on here" : "AI off · turn on here"}</span></button>`
      }</form>`;
  // Instagram's Send API only reaches one person, so a group is read-only here.
  const compose = group
    ? `<div class="compose"><div class="note">Conversa em grupo: a API do Instagram não envia para grupos, então responda pelo app do Instagram. A IA nunca responde aqui.</div></div>`
    : `<div class="compose"><form id="rxf" method="post" action="/admin/inbox/${id}/react" hidden>${keep}<input name="mid"><input name="emoji"></form>
  <div class="rpbar" data-name="${esc(lead.first_name || lead.username || "them")}" hidden><div class="rp-t"><div class="rp-to"></div><div class="rp-q"></div></div>
    <button type="button" onclick="unrp()" aria-label="Cancelar resposta" title="Cancelar resposta">${X_ICON}</button></div>
  <form class="cbox" method="post" action="/admin/inbox/${id}/reply" onsubmit="return csend(this)">${keep}<input type="hidden" name="reply_to">
    <button type="button" class="c-emo" onclick="emo(this)" aria-label="Escolher um emoji" title="Escolher um emoji"${left ? "" : " disabled"}>${EMOJI_ICON}</button>
    <textarea name="bubbles" rows="1" oninput="cgrow(this)" onkeydown="ckey(event,this)" placeholder="${left ? "Mensagem..." : "Janela de resposta fechada"}"${left ? "" : " disabled"}></textarea>
    ${left ? `<button class="c-send" aria-label="Enviar" title="Enviar">${SEND_ICON}</button>` : ""}</form>
  <div class="note">${left ? `${hm(left)} restantes na janela de resposta · {{SKOOL_LINK}} funciona` : "Janela de resposta fechada: o Instagram só permite responder até 24h depois da última mensagem da pessoa."}</div></div>`;

  const thread = `<section class="pane ib-thread">
  <div class="th-head"><a class="back ibtn" href="/admin/inbox${esc(fq)}" aria-label="Voltar para a caixa de entrada">${icon("back", 26, 2)}</a>
    <a class="who" onclick="info()" title="Detalhes">${group ? groupAvatar() : avatar(lead)}<div style="min-width:0"><b>${group ? groupName(group) : esc(lead.first_name || lead.username || lead.subscriber_id)}</b>
    <small>${group ? `Grupo · ${group.length + 1} pessoas` : lead.username ? `@${esc(lead.username)}` : esc(lead.subscriber_id)}${lead.test ? " · teste" : ""}</small></div></a>
    ${aiToggle}
    <button type="button" class="ibtn" onclick="info()" title="Detalhes" aria-label="Detalhes">${icon("info", 24, 1.8)}</button></div>
  ${msg ? `<div class="err">${esc(msg)}</div>` : ""}
  <div class="msgs">${msgs || '<div class="placeholder">Nenhuma mensagem ainda.</div>'}${typing ? '<div class="m bot typing" title="A IA está escrevendo"><i></i><i></i><i></i></div>' : ""}</div>
  ${compose}
</section>`;

  const kv = (k: string, v: string, cls = "") => `<div class="kv${cls}"><span>${k}</span><span>${v}</span></div>`;
  const tagsSec = `<div class="sd"><h4>Etiquetas</h4><div class="chips"><form method="post">${keep}${tagChips}</form>
    <form method="post" action="/admin/inbox/${id}/tag">${keep}<span class="addtag">${icon("plus", 12)}<input name="tag" placeholder="Adicionar etiqueta" aria-label="Adicionar etiqueta"></span></form></div></div>`;
  const sideHead = `<aside class="pane ib-side"><div class="sd-h">Detalhes<button type="button" class="ibtn" onclick="info()" aria-label="Fechar detalhes">${icon("close", 22, 1.8)}</button></div>`;
  // A member with a thread of their own links to it; anyone else to their Instagram.
  const memberRow = (m: Member) =>
    `<a class="mem" href="${ownThread.has(m.id) ? `/admin/inbox/${esc(m.id)}` : `https://instagram.com/${esc(m.username ?? "")}`}"${ownThread.has(m.id) ? "" : ' target="_blank" rel="noopener"'}>${avatar(
      people.get(m.id) ?? { subscriber_id: m.id, username: m.username, first_name: null },
      "xs",
    )}<span>@${esc(m.username ?? m.id)}</span></a>`;
  const side = group
    ? `${sideHead}
  <div class="sd-b"><div class="sd-who">${groupAvatar("lg")}<b>${groupName(group)}</b><span>Conversa em grupo · a IA nunca responde aqui</span></div>
  <div class="sd"><h4>Integrantes · ${group.length + 1} com você</h4>${group.map(memberRow).join("")}</div>
  ${tagsSec}
  <div class="sd"><h4>Atividade</h4>${kv("Mensagens", String(history.length))}${kv("Visto primeiro em", `<time data-t="${lead.created_at}"></time>`)}</div></div></aside>`
    : `${sideHead}
  <div class="sd-b"><div class="sd-who">${avatar(lead, "lg")}<b>${esc(lead.first_name || lead.username || "")}</b>
  ${lead.username ? `<a href="https://instagram.com/${esc(lead.username)}" target="_blank" rel="noopener">@${esc(lead.username)}</a>` : ""}
  ${stageTag(lead.stage)}</div>
  <div class="sd"><h4>Closer</h4>${kv("IA", aiState(env.AUTOPILOT === "true" || lead.ai_on === 1, lead.status))}${kv("Status", esc(lead.status))}${kv("Janela de resposta", left ? hm(left) : "Fechada")}</div>
  ${tagsSec}
  <div class="sd"><h4>Atividade</h4>${kv("Nota da IA", aiNote ? esc(aiNote.note) : "Nenhuma", aiNote ? " blk" : "")}${kv(
    "Cliques no link",
    clicks?.n ? `${clicks.n}× · há ${ago(now - (clicks.at ?? now))}` : "0",
  )}${kv("Mensagens", String(history.length))}${kv("Visto primeiro em", `<time data-t="${lead.created_at}"></time>`)}</div></div></aside>`;
  return thread + side;
}

// The owner's reply from the inbox goes through sendDraft like any send: same 24h rule, same {{SKOOL_LINK}} fill.
// Returns an error to show, or null when it went out.
export async function manualReply(env: Env, lead: db.Lead, bubbles: string[], now: number, replyTo?: string): Promise<string | null> {
  if (!windowLeft(lead, now)) return "Não enviada: a janela de resposta de 24h está fechada.";
  const last = await env.DB.prepare(`SELECT MAX(id) id FROM messages WHERE subscriber_id = ?1`).bind(lead.subscriber_id).first<{ id: number | null }>();
  await env.DB.prepare(`UPDATE drafts SET status = 'superseded' WHERE subscriber_id = ?1 AND status = 'pending'`).bind(lead.subscriber_id).run();
  const draft = await env.DB.prepare(
    `INSERT INTO drafts (subscriber_id, after_message_id, action, bubbles, stage, note, created_at) VALUES (?1, ?2, 'reply', ?3, ?4, ?5, ?6) RETURNING *`,
  )
    .bind(lead.subscriber_id, last?.id ?? 0, JSON.stringify(bubbles), lead.stage, MANUAL_NOTE, now)
    .first<db.Draft>();
  await sendDraft(env, draft!, now, bubbles, { replyTo });
  const after = await db.getDraft(env.DB, draft!.id);
  if (after?.status === "sent") return null;
  // A failed hand reply stays here, in the thread.
  await db.setDraftStatus(env.DB, draft!.id, "rejected", after?.error ?? after?.status ?? null);
  return `Not sent: ${after?.error ?? after?.status}`;
}

// ---------- Live updates ----------

// What the Inbox polls every few seconds: changes whenever a message lands, a draft is written or sent, or the open
// thread's AI state moves. Indexed lookups only, so an open tab costs next to nothing.
async function liveStamp(env: Env, leadId: string | null, now: number): Promise<string> {
  const top = await env.DB.prepare(
    `SELECT (SELECT MAX(id) FROM messages) m, (SELECT MAX(id) FROM drafts) d, (SELECT group_concat(id || status) FROM (SELECT id, status FROM drafts ORDER BY id DESC LIMIT 5)) s`,
  ).first<{ m: number; d: number; s: string }>();
  const lead = leadId ? await db.getLead(env.DB, leadId) : null;
  return [top?.m, top?.d, top?.s, lead ? `${lead.status}${lead.ai_on}${aiWorking(lead, now) ? "w" : ""}` : ""].join(":");
}

// The Inbox's client side. Live: polls the stamp every 3s while the tab is visible and, on a change, re-fetches the page
// and swaps the list, messages and details in place (never the box you're typing in), keeping your scroll unless you
// were at the bottom. Switching chats: a conversation starts loading when you hover or touch it, and a click swaps just
// the thread and details panes (history kept), like Instagram; anything odd falls back to a normal page load.
const INBOX_JS = `<script>(function(){var last=null,busy=false,again=false,cache={},ws=null,polled=0,soon=0;
function stampUrl(){var m=location.pathname.match(/\\/admin\\/inbox\\/((?:g:)?\\d+)/);return "/admin/live"+(m?"?lead="+m[1]:"")}
function parse(h){return new DOMParser().parseFromString(h,"text/html")}
function swap(sel,d,keep){var a=document.querySelector(sel),b=d.querySelector(sel);if(!a||!b||a.innerHTML===b.innerHTML||a.contains(document.activeElement))return false;
var bottom=a.scrollHeight-a.scrollTop-a.clientHeight<80,top=a.scrollTop;a.innerHTML=b.innerHTML;a.scrollTop=keep&&bottom?a.scrollHeight:top;return true}
function ready(box){if(!box)return;if(window.fmtTimes)fmtTimes(box);if(window.initMsgs)initMsgs(box)}
function pull(){fetch(location.href,{credentials:"same-origin",headers:{"X-Inbox":"panes"}}).then(function(r){return r.ok?r.text():null}).then(function(h){if(!h)return;
var d=parse(h);swap(".convs",d,false);swap(".ib-side",d,false);var th=document.querySelector(".th-head form"),nh=d.querySelector(".th-head form");if(th&&nh)th.innerHTML=nh.innerHTML;
if(!document.querySelector(".msgs .pending")&&swap(".msgs",d,true))ready(document.querySelector(".msgs"))}).finally(function(){busy=false;if(again){again=false;now()}})}
function now(){if(busy){again=true;return}busy=true;pull()}
function sock(){try{ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+"/admin/live/ws")}catch(e){ws=null;return}
ws.onmessage=function(e){if(e.data==="pong")return;clearTimeout(soon);soon=setTimeout(now,100)};ws.onclose=function(){ws=null;setTimeout(sock,2000)}}
function tick(){if(document.hidden||busy)return;if(ws&&ws.readyState===1&&Date.now()-polled<15000)return;polled=Date.now();fetch(stampUrl(),{credentials:"same-origin"}).then(function(r){return r.ok?r.json():null}).then(function(j){if(!j)return;
if(last!==null&&j.v!==last){busy=true;pull()}last=j.v}).catch(function(){})}
function load(href){var c=cache[href];if(c&&Date.now()-c.t<15000)return c.p;var p=fetch(href,{credentials:"same-origin",headers:{"X-Inbox":"panes"}}).then(function(r){if(!r.ok)throw r;return r.text()});
cache[href]={t:Date.now(),p:p};p.catch(function(){delete cache[href]});return p}
function conv(e){var a=e.target.closest&&e.target.closest("a.conv");return a&&a.origin===location.origin?a:null}
function open(href,push){var ib=document.querySelector(".ib");if(!ib){location.href=href;return}
document.querySelectorAll(".conv.on").forEach(function(x){x.classList.remove("on")});document.querySelectorAll("a.conv").forEach(function(x){if(x.href===href)x.classList.add("on")});
load(href).then(function(h){delete cache[href];var d=parse(h),nb=d.querySelector(".ib");if(!nb)throw 0;
Array.prototype.slice.call(ib.children).forEach(function(c){if(!c.classList.contains("ib-list"))c.remove()});
Array.prototype.slice.call(nb.children).forEach(function(c){if(!c.classList.contains("ib-list"))ib.appendChild(document.adoptNode(c))});
ib.className=nb.className;document.title=d.title;if(push)history.pushState(null,"",href);last=null;
var box=document.querySelector(".msgs");ready(box);if(box)box.scrollTop=box.scrollHeight}).catch(function(){location.href=href})}
document.addEventListener("mouseover",function(e){var a=conv(e);if(a)load(a.href)});
document.addEventListener("touchstart",function(e){var a=conv(e);if(a)load(a.href)},{passive:true});
document.addEventListener("click",function(e){var a=conv(e);if(!a||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();open(a.href,true)});
window.addEventListener("popstate",function(){open(location.href,false)});
sock();setInterval(function(){if(ws&&ws.readyState===1)ws.send("ping")},25000);
setInterval(tick,3000);document.addEventListener("visibilitychange",function(){if(!document.hidden)now()});tick()})()</script>`;

// The AI is drafting (lock held) or a draft of its own is about to go or going out.
function aiWorking(lead: db.Lead, now: number): boolean {
  return (lead.drafting_until ?? 0) > now;
}

// ---------- Settings ----------

type Toggle = "autopilot" | "track_links" | "pause_on_manual_reply" | "disclose_ai";
const settingsBits = (c: Awaited<ReturnType<typeof getConfig>>) => {
  const sw = (k: Toggle) => `<label class="switch"><input type="checkbox" name="${k}" value="true"${c[k] ? " checked" : ""}><span></span></label>`;
  return {
    opt: (k: Toggle, title: string, desc: string) => `<div class="opt"><div><div class="t">${title}</div><div class="d">${desc}</div></div>${sw(k)}</div>`,
    sec: (ic: string, title: string, desc: string, inner: string) =>
      `<div class="card sec"><div class="ch"><span class="ic">${icon(ic)}</span><div><h2>${title}</h2><p>${desc}</p></div></div>${inner}</div>`,
  };
};

// Settings: the account and the link. Everything about the AI setter is on the AI page. The form names its section,
// so saving here never touches the AI's settings (and the other way round).
export async function settingsPage(env: Env, saved: boolean): Promise<Response> {
  const c = await getConfig(env);
  const { opt, sec } = settingsBits(c);
  return page(
    "Settings",
    `<form id="set" method="post" action="/admin/settings" enctype="multipart/form-data" oninput="document.getElementById('save').textContent='Save'"><input type="hidden" name="section" value="general">
${sec(
  "user",
  "Account",
  "O Instagram e o link que você envia",
  `<div class="opt"><div><div class="t">Conta do Instagram</div><div class="d">A conta de onde o app envia. Reconecte se o token expirar.</div></div><a href="/auth/start">Reconectar</a></div>
  <label style="margin-top:14px">Seu link ({{SKOOL_LINK}} nas automações e nas respostas da IA)</label><input type="url" name="skool_link" value="${esc(c.skool_link)}" required>`,
)}
${sec(
  "click",
  "Links",
  "Conte quem abre o link que você envia",
  opt(
    "track_links",
    "Rastrear cliques no link",
    "Seu link sai como um link curto do app, para você ver quem abriu. A pré-visualização de link do Instagram não é contada. A mensagem mostra o endereço do app em vez do real.",
  ),
)}
${sec(
  "sparkles",
  "Sua marca",
  "O nome e o logo que aparecem no console, na tela de login e no ícone do app",
  `<label>Nome</label><input name="brand_name" value="${esc(c.brand_name)}" maxlength="40" placeholder="Nome do seu app">
  <label style="margin-top:14px">Logo</label><input name="brand_logo" value="${isImageLogo(c.brand_logo) && c.brand_logo.startsWith("data:") ? "" : esc(c.brand_logo)}" maxlength="300" placeholder="📫 ou https://seusite.com/logo.png">
  <p class="hint">Um emoji, ou o endereço https de uma imagem.</p>
  <label style="margin-top:14px">Ou envie um arquivo</label><input type="file" name="brand_logo_file" accept="image/png,image/jpeg,image/webp,image/svg+xml">
  <p class="hint">PNG quadrado de 512×512 funciona em tudo, inclusive como ícone do app no iPhone. Até 200 KB. O arquivo enviado tem prioridade sobre o campo acima.</p>
  <div class="opt" style="margin-top:4px"><div class="t">Prévia</div><span class="logo" style="width:32px;height:32px;display:grid;place-items:center;font-size:26px">${logoMark(c.brand_logo)}</span></div>`,
)}
</form>
${sec(
  "link",
  "Seus links",
  "Cadastre quantos quiser e use {{LINK:nome}} nas automações e nas respostas da IA",
  await namedLinksSection(env),
)}`,
    "admin",
    env,
    { actions: `<button id="save" form="set">${saved ? "Saved" : "Save"}</button>` },
  );
}

// The AI page's settings: how the setter behaves, what it learned from the owner's hand answers, who it never answers.
async function aiSettings(env: Env, saved: boolean): Promise<string> {
  const c = await getConfig(env);
  const { opt, sec } = settingsBits(c);
  const inMinutes = c.reply_delay_max_s > 0 && c.reply_delay_min_s % 60 === 0 && c.reply_delay_max_s % 60 === 0;
  const div = inMinutes ? 60 : 1;
  return `<form method="post" action="/admin/settings" oninput="document.getElementById('save-ai').textContent='Save'"><input type="hidden" name="section" value="ai">
${sec(
  "bot",
  "Como a IA responde",
  "Pacing, and what it does when you step in",
  `<div class="opt hl"><div class="t">${icon("clock", 15)} Response time</div>
    <div class="d">Atraso aleatório antes da IA responder (fica mais humano)</div>
    <div class="inl"><input type="number" min="0" name="reply_delay_min_s" value="${c.reply_delay_min_s / div}"> to <input type="number" min="0" name="reply_delay_max_s" value="${
      c.reply_delay_max_s / div
    }"><select name="delay_unit"><option value="seconds"${inMinutes ? "" : " selected"}>seconds</option><option value="minutes"${inMinutes ? " selected" : ""}>minutes</option></select></div></div>
  ${opt("pause_on_manual_reply", "Pausar a IA quando você responder", "A IA se desliga naquela conversa para não falar em cima de você.")}
  ${opt("disclose_ai", "Avisar que é IA", `A primeira resposta automática de cada conversa acrescenta um balão: "${DISCLOSURE}". Uma vez por pessoa, só no autopilot.`)}
  <div class="opt"><div><div class="t">Religar a IA depois de</div><div class="d">A IA reassume depois dessa espera, a menos que você responda de novo. 0 = continuar pausada.</div></div>
  <div class="inl" style="margin:0"><input type="number" min="0" step="0.5" name="auto_resume_hours" value="${c.auto_resume_hours}"> hours</div></div>
  <div class="opt"><div></div><button id="save-ai" style="margin:0">${saved ? "Saved" : "Save"}</button></div>`,
)}
</form>
${sec(
  "bot",
  "Roteiro da IA",
  "As perguntas que definem o que a IA sabe e como ela escreve",
  `<a class="li" href="/admin/ai/treinar" style="margin:0 -12px"><div class="grow"><div class="t">Treinar a IA</div><div class="s">Responda pelo painel: o que você vende, preço, sua voz, suas mensagens reais</div></div>${icon("chevron")}</a>
  <a class="li" href="/admin/ai/base" style="margin:0 -12px"><div class="grow"><div class="t">Base de conhecimento</div><div class="s">Textos, arquivos e páginas do seu site que a IA consulta para responder dúvidas</div></div>${icon("chevron")}</a>`,
)}
${sec(
  "sparkles",
  "O que a IA aprendeu",
  "Quando a IA te repassa uma pergunta e você mesmo responde, ela guarda sua resposta aqui e usa com todo mundo depois. Um fato por linha: edite ou apague o que quiser.",
  `<form method="post" action="/admin/settings/learned"><textarea name="learned" rows="8" placeholder="Nada ainda.">${esc((await db.getSetting(env.DB, "learned_knowledge")) ?? "")}</textarea><button>Salvar</button></form>`,
)}
${sec("users", "Amigos e família", "A IA nunca manda DM para essas pessoas: sem respostas, sem follow-ups, nem confirmação de leitura. As automações que elas disparam continuam rodando.", await friendsSection(env))}`;
}

// Tagged leads plus @usernames saved before they ever DMed. Add by @username or Instagram link; remove with ×.
async function friendsSection(env: Env): Promise<string> {
  const { results } = await env.DB.prepare(
    `SELECT l.subscriber_id, l.username, l.first_name FROM lead_tags t JOIN leads l ON l.subscriber_id = t.subscriber_id WHERE t.tag = ?1 ORDER BY lower(COALESCE(l.first_name, l.username))`,
  )
    .bind(db.FRIEND)
    .all<{ subscriber_id: string; username: string | null; first_name: string | null }>();
  const known = new Set(results.map((r) => (r.username ?? "").toLowerCase()));
  const waiting = (await db.friendHandles(env.DB)).filter((h) => !known.has(h));
  const drop = (key: string, value: string) =>
    `<form method="post" action="/admin/settings/friends"><input type="hidden" name="remove_${key}" value="${esc(value)}"><button class="ghost">Remover</button></form>`;
  const rows = [
    ...results.map(
      (r) =>
        `<div class="opt"><div><div class="t"><a href="/admin/inbox/${r.subscriber_id}">${esc(r.first_name || r.username || r.subscriber_id)}</a></div><div class="d">@${esc(r.username ?? "")}</div></div>${drop("lead", r.subscriber_id)}</div>`,
    ),
    ...waiting.map((h) => `<div class="opt"><div><div class="t">@${esc(h)}</div><div class="d">Hasn't DMed you yet</div></div>${drop("handle", h)}</div>`),
  ].join("");
  return `${rows || '<div class="opt"><div class="d">Ninguém ainda.</div></div>'}
<form method="post" action="/admin/settings/friends" class="opt"><input name="add" placeholder="@usuário" autocomplete="off" style="margin:0" required><button style="margin:0">Adicionar</button></form>`;
}

// "@x", "x", "instagram.com/x/" -> "x"
const handleOf = (s: string) => s.trim().replace(/^(?:https?:\/\/)?(?:www\.)?(?:instagram\.com\/)?@?/i, "").replace(/[/?#].*$/, "").toLowerCase();

export async function saveFriends(env: Env, form: FormData, now: number): Promise<void> {
  const handles = await db.friendHandles(env.DB);
  const add = handleOf(String(form.get("add") ?? ""));
  if (/^[a-z0-9._]{1,30}$/.test(add)) {
    const lead = await env.DB.prepare(`SELECT subscriber_id FROM leads WHERE lower(username) = ?1`).bind(add).first<{ subscriber_id: string }>();
    if (lead) await env.DB.prepare(`INSERT OR IGNORE INTO lead_tags (subscriber_id, tag, created_at) VALUES (?1, ?2, ?3)`).bind(lead.subscriber_id, db.FRIEND, now).run();
    else if (!handles.includes(add)) handles.push(add); // no thread yet: held by username until they DM
  }
  const lead = String(form.get("remove_lead") ?? "");
  let gone = String(form.get("remove_handle") ?? "").toLowerCase();
  if (lead) {
    await env.DB.prepare(`DELETE FROM lead_tags WHERE subscriber_id = ?1 AND tag = ?2`).bind(lead, db.FRIEND).run();
    gone = ((await db.getLead(env.DB, lead))?.username ?? "").toLowerCase();
  }
  await db.setSetting(env.DB, "friends", JSON.stringify(handles.filter((h) => h !== gone)));
}

// A form saves its own section ("general" = the link and tracking, "ai" = the setter's pacing and pauses) and leaves
// the rest as it is; a post with no section saves everything it carries, unchecked boxes included.
// Um logo enviado como arquivo vira data URI e mora no D1 junto com o resto das Configurações: não há bucket neste
// projeto, e um logo cabe de sobra numa linha. O teto de 200 KB é para a linha não virar um problema de leitura em
// toda página do console, que lê as Configurações a cada request.
const LOGO_MAX_BYTES = 200 * 1024;
const LOGO_TYPES = /^image\/(png|jpeg|webp|svg\+xml)$/i;
async function uploadedLogo(form: FormData): Promise<string | null> {
  const f = form.get("brand_logo_file");
  if (!(f instanceof File) || f.size === 0) return null;
  if (!LOGO_TYPES.test(f.type) || f.size > LOGO_MAX_BYTES) return null;
  const bytes = new Uint8Array(await f.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:${f.type.toLowerCase()};base64,${btoa(bin)}`;
}


// Treinar a IA: uma pergunta por marcador <<FILL>> do roteiro, respondida pelo painel em vez de editar .ts.
// O enunciado vem do próprio template (src/training.ts), então ele acompanha o upstream sem lista fixa aqui.
export async function trainingPage(env: Env, saved: boolean): Promise<Response> {
  const given = await trainAnswers(env.DB);
  const all = slots();
  const left = all.filter((x) => !given[x.key]?.trim()).length;
  const field = (x: { key: string; hint: string; long: boolean }, i: number) => {
    const v = esc(given[x.key] ?? "");
    const done = Boolean(given[x.key]?.trim());
    return `<div class="opt" style="display:block"><div class="t">${i + 1}. ${esc(x.hint) || "Este trecho do roteiro"}${done ? "" : ' <span style="color:var(--mut);font-weight:400">— em branco</span>'}</div>
${x.long ? `<textarea name="${x.key}" rows="4" style="width:100%">${v}</textarea>` : `<input name="${x.key}" value="${v}" style="width:100%">`}</div>`;
  };
  return page(
    "AI",
    `<div class="card"><div class="ph"><div><h2>Treinar a IA</h2><p>${
      left === 0 ? "Roteiro completo. A IA já pode ser ligada." : `Faltam ${left} de ${all.length} respostas. Enquanto faltar alguma, a IA não liga.`
    }</p></div></div>
<p class="hint" style="padding:0 20px">Escreva como você escreve de verdade nas DMs: minúsculas, abreviações, o que for seu. A IA copia o que estiver aqui. Nas perguntas que pedem mensagens, cole mensagens que você realmente mandou — é daí que sai a voz.</p>
<form method="post" action="/admin/ai/treinar">${all.map(field).join("")}
<div class="opt"><div></div><button style="margin:0">${saved ? "Salvo" : "Salvar"}</button></div></form></div>`,
    "admin",
    env,
    { title: "Treinar a IA" },
  );
}


// Seus links: vários links nomeados, usados como {{LINK:nome}}. Cada linha é um formulário próprio, do mesmo jeito
// que Amigos e família faz, para remover um não exigir reenviar a lista inteira.
async function namedLinksSection(env: Env): Promise<string> {
  const links = await namedLinks(env.DB);
  const row = (l: { name: string; url: string }) =>
    `<div class="opt"><div><div class="t">{{LINK:${esc(l.name)}}}</div><div class="d">${esc(l.url)}</div></div>
<form method="post" action="/admin/settings/links"><input type="hidden" name="remove" value="${esc(l.name)}"><button class="ghost" style="margin:0">Remover</button></form></div>`;
  return `${links.map(row).join("") || '<p class="hint">Nenhum link ainda. O {{SKOOL_LINK}} principal continua funcionando normalmente.</p>'}
<form method="post" action="/admin/settings/links" class="opt" style="gap:8px">
<input name="name" placeholder="nome (ex.: catalogo)" maxlength="40" required style="margin:0">
<input name="url" type="url" placeholder="https://..." maxlength="500" required style="margin:0">
<button style="margin:0">Adicionar</button></form>`;
}


// Base de conhecimento: o que a IA lê para responder dúvidas sobre o negócio. Texto colado, arquivo .txt/.md, ou
// uma página do site buscada pela URL. O orçamento é mostrado porque tudo isto entra no prompt de cada resposta.
export async function knowledgePage(env: Env, msg: string | null): Promise<Response> {
  const all = await kbDocs(env.DB);
  const { dropped } = kbBlock(all);
  const used = all.reduce((n, d) => n + d.text.length, 0);
  const pct = Math.min(100, Math.round((used / KB_BUDGET) * 100));
  const row = (d: { id: string; title: string; source: string; text: string }) =>
    `<div class="opt"><div><div class="t">${esc(d.title)}</div><div class="d">${esc(d.source)} · ${d.text.length.toLocaleString("pt-BR")} caracteres</div></div>
<form method="post" action="/admin/ai/base"><input type="hidden" name="remove" value="${esc(d.id)}"><button class="ghost" style="margin:0">Remover</button></form></div>`;
  return page(
    "AI",
    `<div class="card"><div class="ph"><div><h2>Base de conhecimento</h2><p>O que a IA lê para responder dúvidas sobre o seu negócio: preços, prazos, o que está incluso, o que você não faz.</p></div></div>
${msg ? `<p class="hint" style="padding:0 20px">${esc(msg)}</p>` : ""}
${all.map(row).join("") || '<p class="hint" style="padding:0 20px">Nada ainda. Comece colando suas perguntas frequentes já respondidas.</p>'}
<div class="opt"><div><div class="t">Espaço usado</div><div class="d">${used.toLocaleString("pt-BR")} de ${KB_BUDGET.toLocaleString("pt-BR")} caracteres (${pct}%)${
      dropped.length ? ` · fora do limite: ${dropped.map(esc).join(", ")}` : ""
    }</div></div></div>
<p class="hint" style="padding:0 20px">Tudo isto entra no pedido de cada resposta, e a Meta espera resposta automática em até 30 segundos. Base enxuta responde melhor e mais barato que base grande.</p></div>

<div class="card"><div class="ph"><div><h2>Colar um texto</h2><p>Perguntas frequentes, tabela de preços, políticas</p></div></div>
<form method="post" action="/admin/ai/base">
<label>Título</label><input name="title" maxlength="80" placeholder="Ex.: Preços e formas de pagamento" required>
<label style="margin-top:14px">Conteúdo</label><textarea name="text" rows="8" placeholder="Cole aqui. Uma pergunta e sua resposta por bloco funciona melhor que um texto corrido." required></textarea>
<button style="margin-top:12px">Adicionar</button></form></div>

<div class="card"><div class="ph"><div><h2>Enviar um arquivo</h2><p>.txt ou .md, até 1 MB</p></div></div>
<form method="post" action="/admin/ai/base" enctype="multipart/form-data">
<input type="file" name="file" accept=".txt,.md,.markdown,text/plain,text/markdown">
<button style="margin-top:12px">Enviar</button></form>
<p class="hint">PDF ainda não dá: abra o arquivo, copie o texto e cole no campo acima. Prefiro avisar a entregar um extrator que embaralha o texto e envenena as respostas da IA.</p></div>

<div class="card"><div class="ph"><div><h2>Puxar de uma página</h2><p>O app busca o texto e guarda</p></div></div>
<form method="post" action="/admin/ai/base">
<input name="url" type="url" placeholder="https://seusite.com/precos" required>
<button style="margin-top:12px">Buscar</button></form></div>`,
    "admin",
    env,
    { title: "Base de conhecimento" },
  );
}


// Contatos capturados: quem deu nome e telefone nas automações, o CSV geral, e o webhook que leva cada um para a
// sua ferramenta de SMS assim que a captura fecha.
export async function clientesPage(env: Env, saved: string | null, editar: number | null = null): Promise<Response> {
  const linhas = await allCaptures(env.DB);
  const n = await captureCounts(env.DB);
  const url = esc((await db.getSetting(env.DB, HOOK_URL)) ?? "");
  const temSegredo = Boolean((await db.getSetting(env.DB, HOOK_SECRET))?.trim());
  const ligado = (await db.getSetting(env.DB, HOOK_ON)) !== "false";
  const quando = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) : "");
  const estado = (c: { sent_at: number | null; send_error: string | null }) =>
    c.sent_at ? '<span class="st sent">enviado</span>' : c.send_error ? `<span class="st failed" title="${esc(c.send_error)}">falhou</span>` : '<span class="st">na fila</span>';

  // Editar e apagar no lugar da linha: um contato errado (telefone trocado, nome em caixa alta) se conserta aqui
  // sem mexer no banco, e o que foi teste sai de vez — da lista, do CSV e da fila do webhook.
  const edicao = (c: Capture) => `<form method="post" action="/admin/clientes/salvar" class="au-row" style="grid-template-columns:minmax(0,1fr) 170px minmax(0,1fr) 190px;align-items:center">
<input class="ed" name="nome" value="${esc(c.name ?? "")}" maxlength="80" placeholder="Nome" aria-label="Nome">
<input class="ed" name="telefone" value="${esc(c.phone ?? "")}" maxlength="24" placeholder="+244 923 000 000" aria-label="Telefone">
<input class="ed" name="email" value="${esc(c.email ?? "")}" maxlength="120" placeholder="E-mail (opcional)" aria-label="E-mail">
<div style="display:flex;gap:8px;align-items:center"><input type="hidden" name="id" value="${c.id}">
<button style="margin:0;height:34px;padding:0 14px">Salvar</button>
<button class="ghost" style="margin:0;height:34px;padding:0 12px" name="apagar" value="1" formnovalidate onclick="return confirm('Apagar este contato de vez? Ele sai da lista e do CSV.')">Apagar</button>
<a class="s" href="/admin/clientes" style="text-decoration:none">Cancelar</a></div></form>`;

  const tabela = linhas.length
    ? `<div class="au-cols" style="grid-template-columns:minmax(0,1fr) 150px 1fr 110px 70px 60px 58px;padding:0 20px 8px;color:var(--mut);font-size:12px">
<div>Nome</div><div>Telefone</div><div>E-mail</div><div>Automação</div><div>Quando</div><div>Webhook</div><div></div></div>
${linhas.map((c) => (c.id === editar ? edicao(c) : `<div class="au-row" style="grid-template-columns:minmax(0,1fr) 150px 1fr 110px 70px 60px 58px">
<div class="t">${esc(c.name ?? "—")}${c.username ? `<div class="s">@${esc(c.username)}</div>` : ""}</div>
<div>${esc(c.phone ?? "")}</div><div>${esc(c.email ?? "—")}</div>
<div class="s">${esc(c.automation ?? "—")}</div><div class="s">${quando(c.done_at)}</div><div>${estado(c)}</div>
<div><a class="s" href="/admin/clientes?editar=${c.id}" style="text-decoration:none">Editar</a></div></div>`)).join("")}`
    : '<p class="hint" style="padding:0 20px 20px">Nenhum contato ainda. Ponha um nó <b>Pedir contato</b> numa automação e publique: quem responder aparece aqui.</p>';

  return page(
    "Clients",
    `<style>.ed{height:34px;box-sizing:border-box;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);padding:0 10px;font:inherit;width:100%}
.ed:focus{outline:0;border-color:#0095f6}</style>
${saved === "hook" ? '<div class="card"><p class="hint">Webhook salvo.</p></div>' : ""}
${saved === "ok" ? '<div class="card"><p class="hint">O teste chegou na sua ferramenta.</p></div>' : ""}
${saved === "salvo" ? '<div class="card"><p class="hint">Contato atualizado.</p></div>' : ""}
${saved?.startsWith("apagados:") ? `<div class="card"><p class="hint">${esc(saved.slice(9))} contato(s) apagado(s).</p></div>` : ""}
${saved === "tel" ? '<div class="card"><p class="hint">O contato precisa de um telefone que dê para usar em SMS. Escreva com o código do país, como +244 923 000 000.</p></div>' : ""}
${saved && !["hook", "ok", "salvo", "tel"].includes(saved) && !saved.startsWith("apagados:") ? `<div class="card"><p class="hint">O teste não passou: ${esc(saved)}</p></div>` : ""}
<div class="card"><div class="ph"><div><h2>${n.total} contato${n.total === 1 ? "" : "s"}</h2><p>${n.enviados} entregues no webhook${n.falhando ? ` · ${n.falhando} falhando` : ""}</p></div>${
      n.total
        ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
<form method="post" action="/admin/clientes/salvar"><input type="hidden" name="limpar" value="pendentes"><button class="ghost" style="margin:0" onclick="return confirm('Apagar os ${n.total - n.enviados} contatos que ainda não foram entregues no webhook?')">Limpar não entregues (${n.total - n.enviados})</button></form>
<form method="post" action="/admin/clientes/salvar"><input type="hidden" name="limpar" value="tudo"><button class="ghost" style="margin:0" onclick="return confirm('Apagar TODOS os ${n.total} contatos? Baixe o CSV antes: não dá para desfazer.')">Apagar tudo</button></form></div>`
        : ""
    }</div>${
      n.total && !n.enviados && !ligado
        ? '<p class="hint" style="padding:0 20px 20px">Com o webhook desligado nada fica marcado como entregue, então "limpar não entregues" apaga a lista inteira. É o que serve para zerar os testes antes de valer.</p>'
        : ""
    }</div>
<div class="card"><div class="ph"><div><h2>Contatos capturados</h2><p>Quem deu nome e telefone nas suas automações.</p></div>${
      linhas.length ? '<a href="/admin/clientes.csv" download>Baixar CSV</a>' : ""
    }</div>${tabela}</div>
<div class="card"><div class="ph"><div><h2>Webhook</h2><p>Cada contato capturado é enviado para este endereço assim que a conversa termina. Serve para a sua ferramenta de SMS, CRM ou planilha.</p></div></div>
<div class="opt"><div><div class="t">Enviar para o webhook</div><div class="d">Desligado, os contatos continuam sendo guardados aqui e no CSV — só não saem para a sua ferramenta.</div></div>
<form method="post" action="/admin/clientes/webhook"><input type="hidden" name="ligar" value="${ligado ? "false" : "true"}"><button class="ghost" style="margin:0">${ligado ? "Desligar" : "Ligar"}</button></form></div>
<form method="post" action="/admin/clientes/webhook">
<label>Endereço (https)</label><input type="url" name="url" value="${url}" maxlength="500" placeholder="https://suaferramenta.com/webhook/smartchat">
<label style="margin-top:14px">Segredo de assinatura (opcional)</label><input name="secret" type="password" maxlength="200" placeholder="${temSegredo ? "•••••••• (já salvo, deixe vazio para manter)" : "deixe vazio para não assinar"}">
<p class="hint">Com segredo, cada POST leva <code>X-SmartChat-Signature: sha256=&lt;hex&gt;</code> — o HMAC-SHA256 do corpo. Sua ferramenta confere e sabe que veio de você.</p>
<div class="opt"><div></div><button style="margin:0">Salvar</button></div></form>
<form method="post" action="/admin/clientes/webhook" style="padding:0 20px 20px"><input type="hidden" name="testar" value="1"><button class="ghost" style="margin:0">Enviar um teste</button></form>
<p class="hint" style="padding:0 20px 20px">O corpo é assim:</p>
<pre style="margin:0 20px 20px;padding:12px;background:var(--soft);border-radius:8px;overflow-x:auto;font-size:12px">{
  "event": "contato.capturado",
  "nome": "João Viola",
  "telefone": "+244923000000",
  "email": null,
  "instagram": "jviola.oficial",
  "automacao": "Promo de Natal",
  "automacao_id": 4,
  "capturado_em": "2026-12-09T14:30:00.000Z"
}</pre>
<p class="hint" style="padding:0 20px 20px">Falhou? Fica na fila e é tentado de novo pelo cron, até 6 vezes. Uma ferramenta fora do ar não faz você perder contato.</p></div>`,
    "admin",
    env,
    { title: "Clientes" },
  );
}

const scriptText = async (env: Env) => {
  const t = await trainedScript(env.DB);
  return t.prompt + t.knowledge;
};

export async function saveSettings(env: Env, form: FormData): Promise<void> {
  const cur = await getConfig(env);
  const upload = await uploadedLogo(form);
  const section = String(form.get("section") ?? "");
  const general = section !== "ai";
  const ai = section !== "general";
  const unit = form.get("delay_unit") === "minutes" ? 60 : 1;
  const numOr = (k: string, fallback: number, mult = 1) => {
    const v = Number(form.get(k));
    return form.get(k) !== null && form.get(k) !== "" && Number.isFinite(v) && v >= 0 ? v * mult : fallback;
  };
  const min = numOr("reply_delay_min_s", cur.reply_delay_min_s, unit);
  const max = numOr("reply_delay_max_s", cur.reply_delay_max_s, unit);
  const link = String(form.get("skool_link") ?? "").trim();
  await saveConfig(env.DB, {
    autopilot: section ? cur.autopilot : form.get("autopilot") === "true", // the AI page's switch owns it (POST /admin/ai)
    reply_delay_min_s: ai ? Math.min(min, max) : cur.reply_delay_min_s,
    reply_delay_max_s: ai ? Math.max(min, max) : cur.reply_delay_max_s,
    skool_link: general && /^https:\/\/\S+$/.test(link) ? link : cur.skool_link,
    track_links: general ? form.get("track_links") === "true" : cur.track_links,
    pause_on_manual_reply: ai ? form.get("pause_on_manual_reply") === "true" : cur.pause_on_manual_reply,
    disclose_ai: ai ? form.get("disclose_ai") === "true" : cur.disclose_ai,
    brand_name: general ? String(form.get("brand_name") ?? "").trim().slice(0, 40) || cur.brand_name : cur.brand_name,
    brand_logo: general ? upload ?? (String(form.get("brand_logo") ?? "").trim().slice(0, 300) || cur.brand_logo) : cur.brand_logo,
    auto_resume_hours: ai ? numOr("auto_resume_hours", cur.auto_resume_hours) : cur.auto_resume_hours,
  });
}

// ---------- Routing ----------

// Handles the console's own routes; null = not ours (automations and form posts in admin.ts take it from there).
export async function consoleRoute(env: Env, req: Request, pathname: string, who: Role, now = Date.now()): Promise<Response | null> {
  const url = new URL(req.url);
  const to = (path: string) => Response.redirect(new URL(path, req.url).toString(), 303);
  const forbidden = new Response("not allowed for the reviewer login", { status: 403 });

  const r = url.searchParams.get("range") ?? "7d";
  const range = (r in RANGES ? r : "7d") as Range;
  if (pathname === "/admin/dashboard" && req.method === "GET") {
    // The browser's UTC offset (theme.ts HEAD leaves it in a cookie), so Home's days are the viewer's days.
    const tz = Number((req.headers.get("Cookie") ?? "").match(/(?:^|;\s*)tz=(-?\d{1,4})(?:;|$)/)?.[1] ?? 0);
    return homePage(env, who, range, now, Math.abs(tz) <= 840 ? tz : 0);
  }
  if (pathname === "/admin/ai" && req.method === "GET") return aiPage(env, who, range, now, url.searchParams.has("saved"));
  if (pathname === "/admin/contacts" && req.method === "GET") return contactsPage(env, who, url.searchParams);
  if (pathname === "/admin/profile" && req.method === "GET") return profilePage(env, who);
  if (pathname === "/admin/help" && req.method === "GET") return helpPage(env, who);
  if (pathname === "/admin/inbox" && req.method === "GET") return inboxPage(env, who, url.searchParams, now, null, req.headers.get("X-Inbox") === "panes");
  if (pathname === "/admin/live" && req.method === "GET") return Response.json({ v: await liveStamp(env, url.searchParams.get("lead"), now) });
  // The master AI switch in the sidebar: one tap flips autopilot for every thread.
  if (pathname === "/admin/ai" && req.method === "POST") {
    if (who !== "admin") return forbidden;
    const c = await getConfig(env);
    if (!c.autopilot && !canSwitchAi(env)) return Response.redirect(new URL("/admin/ai", req.url).toString(), 303); // sem chave não há o que ligar
    await saveConfig(env.DB, { ...c, autopilot: !c.autopilot });
    return Response.redirect(new URL(req.headers.get("Referer") ?? "/admin/ai", req.url).toString(), 303);
  }
  // Upload de imagem do editor de automações. Responde JSON porque quem chama é o canvas, não um formulário.
  if (pathname === "/admin/media" && req.method === "POST") {
    if (who !== "admin") return forbidden;
    const f = (await req.formData()).get("file");
    if (!(f instanceof File)) return Response.json({ ok: false, why: "Nenhum arquivo enviado." }, { status: 400 });
    const r = await putImage(env.MEDIA, f, new URL(req.url).origin);
    return Response.json(r, { status: r.ok ? 200 : 400 });
  }
  if (pathname === "/admin/contatos") return to("/admin/clientes"); // endereço antigo: confundia com Contatos
  if (pathname === "/admin/clientes") {
    if (who !== "admin") return forbidden;
    const ed = Number(url.searchParams.get("editar"));
    return clientesPage(env, url.searchParams.get("ok"), Number.isInteger(ed) && ed > 0 ? ed : null);
  }
  if (pathname === "/admin/clientes.csv" || pathname === "/admin/contatos.csv") {
    if (who !== "admin") return forbidden;
    return new Response(toCsv(await allCaptures(env.DB, 5000)), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${csvName("todos", now)}"`, "Cache-Control": "no-store" },
    });
  }
  if (pathname === "/admin/clientes/salvar" && req.method === "POST") {
    if (who !== "admin") return forbidden;
    const f = await req.formData();
    const limpar = f.get("limpar");
    if (limpar === "pendentes") return to(`/admin/clientes?ok=apagados:${await dropUndelivered(env.DB)}`);
    if (limpar === "tudo") return to(`/admin/clientes?ok=apagados:${await dropAllCaptures(env.DB)}`);
    const id = Number(f.get("id"));
    if (!Number.isInteger(id) || id <= 0) return to("/admin/clientes");
    if (f.get("apagar")) {
      await dropCapture(env.DB, id);
      return to("/admin/clientes?ok=apagados:1");
    }
    // O telefone volta para E.164 na gravação: é o formato que o CSV e o webhook prometem à sua ferramenta.
    const tel = normalizePhone(String(f.get("telefone") ?? ""));
    if (!tel.ok) return to(`/admin/clientes?ok=tel&editar=${id}`);
    await editCapture(env.DB, id, {
      name: cleanName(String(f.get("nome") ?? "")) ?? "",
      phone: tel.e164,
      email: String(f.get("email") ?? "").trim().slice(0, 120),
    });
    return to("/admin/clientes?ok=salvo");
  }
  if (pathname === "/admin/clientes/webhook" && req.method === "POST") {
    if (who !== "admin") return forbidden;
    const f = await req.formData();
    const ligar = f.get("ligar");
    if (ligar !== null) {
      await db.setSetting(env.DB, HOOK_ON, String(ligar));
      return to("/admin/clientes?ok=hook");
    }
    if (f.get("testar")) {
      const erro = await testHook(env.DB);
      return to(`/admin/clientes?ok=${encodeURIComponent(erro ?? "ok")}`);
    }
    await db.setSetting(env.DB, HOOK_URL, String(f.get("url") ?? "").trim().slice(0, 500));
    // Vazio mantém o segredo que já está lá: o campo nunca mostra o valor de volta.
    const seg = String(f.get("secret") ?? "").trim();
    if (seg) await db.setSetting(env.DB, HOOK_SECRET, seg.slice(0, 200));
    return to("/admin/clientes?ok=hook");
  }
  if (pathname === "/admin/settings/links" && req.method === "POST") {
    if (who !== "admin") return forbidden;
    const f = await req.formData();
    const cur = await namedLinks(env.DB);
    const remove = String(f.get("remove") ?? "").trim();
    const next = remove ? cur.filter((l) => !sameName(l.name, remove)) : [...cur, { name: String(f.get("name") ?? ""), url: String(f.get("url") ?? "") }];
    await saveNamedLinks(env.DB, next);
    return to("/admin/settings?saved=1");
  }
  if (pathname === "/admin/ai/base") {
    if (who !== "admin") return forbidden;
    if (req.method === "GET") return knowledgePage(env, url.searchParams.get("msg"));
    const f = await req.formData();
    const remove = String(f.get("remove") ?? "").trim();
    if (remove) {
      await removeDoc(env.DB, remove);
      return to("/admin/ai/base?msg=Removido.");
    }
    const file = f.get("file");
    if (file instanceof File && file.size) {
      if (file.size > 1024 * 1024) return to("/admin/ai/base?msg=Arquivo maior que 1 MB.");
      if (!/\.(txt|md|markdown)$/i.test(file.name) && !KB_TYPES.test(file.type)) return to("/admin/ai/base?msg=Use .txt ou .md. PDF ainda nao da: copie o texto e cole.");
      await addDoc(env.DB, file.name.replace(/\.[^.]+$/, ""), `arquivo: ${file.name}`, await file.text());
      return to("/admin/ai/base?msg=Arquivo adicionado.");
    }
    const link = String(f.get("url") ?? "").trim();
    if (link) {
      const r = await fetchPage(link);
      if (!r.ok) return to(`/admin/ai/base?msg=${encodeURIComponent(r.why)}`);
      await addDoc(env.DB, r.title, link, r.text);
      return to("/admin/ai/base?msg=Pagina adicionada.");
    }
    const text = String(f.get("text") ?? "").trim();
    if (!text) return to("/admin/ai/base?msg=Nada para adicionar.");
    await addDoc(env.DB, String(f.get("title") ?? ""), "colado", text);
    return to("/admin/ai/base?msg=Adicionado.");
  }
  if (pathname === "/admin/ai/treinar") {
    if (who !== "admin") return forbidden;
    if (req.method === "GET") return trainingPage(env, url.searchParams.has("saved"));
    const form = await req.formData();
    await saveAnswers(env.DB, Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)])));
    return to("/admin/ai/treinar?saved=1");
  }
  if (pathname === "/admin/settings/learned" && req.method === "POST") {
    if (who !== "admin") return forbidden;
    await db.setSetting(env.DB, "learned_knowledge", String((await req.formData()).get("learned") ?? "").trim());
    return to("/admin/ai");
  }
  if (pathname === "/admin/settings/friends" && req.method === "POST") {
    if (who !== "admin") return forbidden;
    await saveFriends(env, await req.formData(), now);
    return to("/admin/ai");
  }
  if (pathname === "/admin/settings") {
    if (who !== "admin") return forbidden;
    if (req.method === "GET") return settingsPage(env, url.searchParams.has("saved"));
    const form = await req.formData();
    await saveSettings(env, form);
    return to(form.get("section") === "ai" ? "/admin/ai?saved=1" : "/admin/settings?saved=1");
  }

  const m = pathname.match(/^\/admin\/inbox\/((?:g:)?\d+)(?:\/(reply|pause|resume|ai|react|tag|untag))?$/); // g: = a group chat
  if (!m) return null;
  const lead = await db.getLead(env.DB, m[1]);
  if (!lead) return new Response("not found", { status: 404 });
  if (who === "review" && !lead.test) return forbidden;
  if (!m[2]) return req.method === "GET" ? inboxPage(env, who, url.searchParams, now, lead, req.headers.get("X-Inbox") === "panes") : null;
  if (req.method !== "POST") return null;

  const form = await req.formData();
  // Back to the thread with the list filters it was opened with.
  const fq = new URLSearchParams(String(form.get("f") ?? "").replace(/^\?/, ""));
  const back = (extra?: [string, string]) => {
    const p = new URLSearchParams(filterQs(fq).slice(1));
    if (extra) p.set(...extra);
    return to(`/admin/inbox/${lead.subscriber_id}${p.toString() ? `?${p}` : ""}`);
  };
  if (m[2] === "pause" || m[2] === "resume") {
    await db.setLeadStatus(env.DB, lead.subscriber_id, m[2] === "pause" ? "paused" : "active");
  } else if (m[2] === "ai") {
    // Test the AI on one real thread with the master switch off. On: it answers their next message, or nudges now
    // (next cron tick) when we spoke last. Off: anything it had queued is dropped.
    if (lead.ai_on === 1 && lead.status === "active") {
      await env.DB.batch([
        env.DB.prepare(`UPDATE leads SET ai_on = 0, followup_due_at = NULL WHERE subscriber_id = ?1`).bind(lead.subscriber_id),
        env.DB.prepare(`UPDATE drafts SET status = 'superseded' WHERE subscriber_id = ?1 AND status = 'pending'`).bind(lead.subscriber_id),
      ]);
    } else {
      if (aiBlocker(env, await scriptText(env))) return Response.redirect(new URL("/admin/ai", req.url).toString(), 303); // nothing to answer with yet
      await env.DB.prepare(
        `UPDATE leads SET ai_on = 1, status = 'active', paused_reason = NULL, paused_at = NULL,
           followup_due_at = CASE WHEN (SELECT role FROM messages WHERE subscriber_id = ?1 ORDER BY id DESC LIMIT 1) = 'bot' THEN ?2 END
         WHERE subscriber_id = ?1`,
      )
        .bind(lead.subscriber_id, now)
        .run();
      await db.clearHandoff(env.DB, lead.subscriber_id);
    }
  } else if (m[2] === "react") {
    // Tapping the reaction that's already ours takes it off, like the app.
    const mid = String(form.get("mid") ?? "");
    const row = await env.DB.prepare(`SELECT reactions FROM messages WHERE subscriber_id = ?1 AND mid = ?2`).bind(lead.subscriber_id, mid).first<{ reactions: string | null }>();
    if (!row) return back(["msg", "Não enviada: essa mensagem não está nesta conversa."]);
    const rx = JSON.parse(row.reactions ?? "{}") as { lead?: string; you?: string };
    const pick = String(form.get("emoji") ?? "").slice(0, 16);
    const emoji = pick && pick !== rx.you ? pick : null;
    const token = await db.getSetting(env.DB, "ig_token");
    try {
      if (!token) throw new Error("instagram not connected");
      await react(token, lead.subscriber_id, mid, emoji);
    } catch (e) {
      return back(["msg", `Not sent: ${String(e).replace(/^Error: /, "")}`]);
    }
    const next = { ...rx, you: emoji ?? undefined };
    await env.DB.prepare(`UPDATE messages SET reactions = ?3 WHERE subscriber_id = ?1 AND mid = ?2`).bind(lead.subscriber_id, mid, JSON.stringify(next)).run();
  } else if (m[2] === "tag" || m[2] === "untag") {
    const tag = String(form.get("tag") ?? "").trim().toLowerCase().slice(0, 40);
    if (tag && m[2] === "tag") {
      await env.DB.prepare(`INSERT OR IGNORE INTO lead_tags (subscriber_id, tag, created_at) VALUES (?1, ?2, ?3)`).bind(lead.subscriber_id, tag, now).run();
    } else if (tag) {
      await env.DB.prepare(`DELETE FROM lead_tags WHERE subscriber_id = ?1 AND tag = ?2`).bind(lead.subscriber_id, tag).run();
    }
  } else {
    // Like Instagram: one send = one message, line breaks kept (Shift+Enter in the box).
    const text = String(form.get("bubbles") ?? "").trim();
    const bubbles = text ? [text] : [];
    const err = bubbles.length ? await manualReply(env, lead, bubbles, now, String(form.get("reply_to") ?? "") || undefined) : null;
    if (err) return back(["msg", err]);
  }
  await ping(env, lead.subscriber_id); // your other open tabs and devices
  return back();
}
