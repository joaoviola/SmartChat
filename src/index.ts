import { IG_HANDLE, ORIGIN } from "./brand";
import { clearCookie, isPhone, loginPage, ownerId, sessionCookie } from "./session";
import { handleEcho } from "./autonomy";
import { afterInbound } from "./fastpath";
import { automationsPage, handleAdminPost, role } from "./admin";
import { drainComments, handleComment, lockNextPost, tellBacklog } from "./comments";
import { syncComments } from "./comment_sync";
import { runBroadcasts } from "./broadcast";
import { checkHealth, cronStep, logError, webhookSeen } from "./health";
import { flowsAdminPost, flowsPage } from "./admin_flows";
import { consoleRoute } from "./dashboard";
import { fillMessageKeys, getLead, getSetting, recordInbound, setSetting } from "./db";
import { flowClick, flowSignals, handlePostback, handleRead, inboundFlow, parsePostbacks, parseReads, pendingFlow, resumeInbound, runDueFlows } from "./flows";
import { handleClick } from "./links";
import { botSignal, canTry, esperaTexto, failed, ipOf, passed, sameSecret, sweepTries } from "./guard";
import { clickRows, clicksCsv, handleShort, listLinks } from "./shortlinks";
import { qrSvg } from "./qr";
import { linksCampaigns, linksDashboard, linksFolders, linksList, linksPost, linksQr, linksStats } from "./admin_links";
import { exportFlow } from "./admin_flows";
import { getSubscriber, parseInbound } from "./manychat";
import { authorizeUrl, exchangeCode, exchangeUnified, graph, graphUnheld, fetchProfile, parseComments, parseMessageUpdates, parseParts, parseReplies, parseSignedRequest, parseWebhook, linkedPage, pageShared, subscribe, subscribeTaps, unifiedToken, metaBusy, metaHeld, useAccount, useMetaState, useOtherToken, usePage, verifySignature } from "./meta";
import { applyUpdate, mediaRoute, saveParts, saveReplyTo } from "./attachments";
import { legalPage } from "./pages";
import { saveProfile } from "./profiles";
import { serveImage } from "./media_store";
import { brandOf, withSettings } from "./settings";
import { FAVICON, FAVICON_SVG, isImageLogo, logoMime, svgFor } from "./theme";
import { syncJoins } from "./joins";
import { syncRoster } from "./roster";
import { refreshMoves } from "./moves";
import { refreshCommunity } from "./community";
import { learnFromHandoffs } from "./learn";
import { runSendJobs, tick, type Env, type SendJob } from "./setter";
import { ping } from "./live";

export { LiveHub } from "./live";

async function handleMeta(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    // Webhook verification handshake from the App Dashboard.
    const ok = url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === env.META_VERIFY_TOKEN;
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "") : new Response("forbidden", { status: 403 });
  }
  const raw = await req.text();
  const signature = req.headers.get("X-Hub-Signature-256");
  const token = await getSetting(env.DB, "ig_token");
  // Signed by the app whose token is in use: handle it. An install moving between logins has both apps subscribed for
  // a moment (no gap), so the other app's webhooks count only for its taps: a tap goes to the app that owns the thread,
  // which for a day after a switch is often the old one, and nothing else of its (DMs, echoes, comments) runs twice. A
  // tap that reaches both apps still runs once (flow_taps).
  if (!(await verifySignature(inUseSecret(env, token), raw, signature))) {
    const other = env.META_UNIFIED_APP_SECRET && (await verifySignature(unifiedToken(token) ? env.META_APP_SECRET : env.META_UNIFIED_APP_SECRET, raw, signature));
    if (!other) return new Response("bad signature", { status: 401 });
    const taps = token ? parsePostbacks(JSON.parse(raw)) : [];
    for (const pb of taps) await handlePostback(env, token!, pb, Date.now());
    ctx.waitUntil(Promise.all(taps.map((pb) => ping(env, pb.lead_id))));
    return new Response("ok (the other login)");
  }
  await webhookSeen(env.DB, Date.now()); // so a silent webhook can be noticed (src/health.ts)
  const payload = JSON.parse(raw);
  for (const c of parseComments(payload)) await handleComment(env.DB, token, env.SKOOL_LINK, c, Date.now());
  const signals = flowSignals(payload);
  const touched = new Set<string>();
  for (const ev of parseWebhook(payload)) {
    touched.add(ev.lead_id);
    if (ev.kind === "echo") {
      await handleEcho(env.DB, ev);
      continue;
    }
    const known = await getLead(env.DB, ev.lead_id);
    const lookup = !known?.username && token;
    const profile = lookup ? await fetchProfile(token, ev.lead_id) : { username: known?.username ?? null, name: null, pic: null };
    const sig = signals.get(ev.mid);
    const pending = token ? pendingFlow({ text: ev.text, sig, isNew: !known }, Date.now()) : undefined; // see resumeInbound
    const fresh = await recordInbound(env.DB, { subscriber_id: ev.lead_id, username: profile.username, first_name: profile.name, text: ev.text, mid: ev.mid, pending }, ev.at);
    if (lookup) await saveProfile(env.DB, ev.lead_id, profile, Date.now());
    if (!fresh) continue;
    // Keyword / story / welcome flows answer instantly; anything they don't cover waits for the AI
    // (autopilot's fast path stands down once a flow reply is the thread's latest message).
    if (token) await inboundFlow(env, token, ev, sig, !known, Date.now());
    ctx.waitUntil(afterInbound(env, ev));
  }
  if (token) for (const pb of parsePostbacks(payload)) await handlePostback(env, token, pb, Date.now());
  // Structure for the Inbox (images, shares, stories...) and reactions / edits / unsends on messages we have.
  for (const [mid, parts] of parseParts(payload)) await saveParts(env.DB, mid, parts);
  for (const [mid, to] of parseReplies(payload)) await saveReplyTo(env.DB, mid, to);
  for (const u of parseMessageUpdates(payload)) await applyUpdate(env.DB, u, Date.now());
  for (const pb of parsePostbacks(payload)) touched.add(pb.lead_id);
  ctx.waitUntil(Promise.all([...touched].map((lead) => ping(env, lead)))); // open Inbox tabs update now
  // Read receipts: the Opened count on Send Message cards.
  for (const r of parseReads(payload)) await handleRead(env.DB, r);
  return new Response("ok");
}

// The account id a Unified login token addresses in place of "me" (src/meta.ts), set before anything calls Instagram.
// An install that never uses Unified login reads nothing for it.
// Also Meta's rate-limit hold and the last busy reading (src/meta.ts), the same one query.
async function login(env: Env): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT key, value FROM settings WHERE key IN ('ig_token', 'ig_account_id', 'ig_token_previous', 'meta_hold', 'meta_usage', 'page_id', 'page_token', 'page_route')`,
  ).all<{ key: string; value: string }>();
  const s = new Map(results.map((r) => [r.key, r.value]));
  const unified = Boolean(env.META_LOGIN_CONFIG_ID);
  useAccount(unified ? (s.get("ig_account_id") ?? null) : null);
  // Messages go out through the account's Facebook Page once it's known (`page` in src/meta.ts); setting page_route = off sends them on the account again.
  const [pageId, pageToken] = [s.get("page_id"), s.get("page_token")];
  usePage(unified && pageId && pageToken && s.get("page_route") !== "off" ? { id: pageId, token: pageToken } : null);
  useOtherToken(unified ? (s.get("ig_token_previous") ?? null) : null); // sends in threads the other login's app still owns
  useMetaState(env.DB, s.get("meta_hold"), s.get("meta_usage"), s.get("ig_token")); // which login's hold applies
}

// Unified login: the Facebook Page the account is linked to and that Page's own token, which messages go out on.
// Saved at every login. An install that connected before this existed, or whose Page token stopped working, gets it
// from the cron instead (ensurePage), asking Meta at most every 10 minutes. A login that didn't share the Page drops
// the one saved before (messages go on the account again); when Meta couldn't be asked, what's saved stays. Never
// throws: a sign-in doesn't fail over it.
type Page = { id: string; token: string };
// The Page and its token; null = this login didn't share it; undefined = Meta couldn't be asked.
const findPage = (token: string, accountId: string): Promise<Page | null | undefined> => linkedPage(token, accountId).catch(() => undefined);
async function keepPage(env: Env, p: Page | null | undefined): Promise<void> {
  try {
    await setSetting(env.DB, "page_checked_at", String(Date.now()));
    if (p === undefined) return;
    if (!p) {
      await env.DB.prepare(`DELETE FROM settings WHERE key IN ('page_id', 'page_token')`).run();
      return;
    }
    await setSetting(env.DB, "page_id", p.id);
    await setSetting(env.DB, "page_token", p.token);
  } catch (e) {
    console.error("the Page wasn't saved (the cron asks again):", e);
  }
}
const savePage = async (env: Env, token: string, accountId: string): Promise<void> => keepPage(env, await findPage(token, accountId));
async function ensurePage(env: Env, now: number): Promise<void> {
  if (!env.META_LOGIN_CONFIG_ID) return;
  const { results } = await env.DB.prepare(`SELECT key, value FROM settings WHERE key IN ('ig_token', 'ig_account_id', 'page_token', 'page_checked_at')`).all<{ key: string; value: string }>();
  const s = new Map(results.map((r) => [r.key, r.value]));
  const [token, account] = [s.get("ig_token"), s.get("ig_account_id")];
  if (!token || !unifiedToken(token) || !account || s.get("page_token") || now - Number(s.get("page_checked_at") ?? 0) < 10 * 60_000) return;
  await savePage(env, token, account);
}

// The Unified login app. A fresh install has one app (META_IG_APP_ID / META_APP_SECRET); an install moving over from
// Instagram Login keeps its Instagram app there and names the Unified one in META_UNIFIED_APP_ID / _SECRET.
const unifiedApp = (env: Env) => ({ id: env.META_UNIFIED_APP_ID || env.META_IG_APP_ID, secret: env.META_UNIFIED_APP_SECRET || env.META_APP_SECRET });
// The secret of the app whose token is in use: it signs that app's webhooks and callbacks (no token yet: the install's own).
const inUseSecret = (env: Env, token: string | null) => (unifiedToken(token) ? unifiedApp(env).secret : env.META_APP_SECRET);

// Unified login: the login can grant several accounts and an install runs one, so take the one it already runs, else
// the one it was set up for (brand.ts). A string is what to tell the person instead.
async function pickUnified(env: Env, redirectUri: string, code: string): Promise<{ token: string; userId: string; me: { user_id: string; username?: string } } | string> {
  const app = unifiedApp(env);
  const { token, accounts } = await exchangeUnified(app.id, app.secret, redirectUri, code);
  if (!accounts.length) return "A Meta não compartilhou nenhuma conta do Instagram com o app. Entre de novo e marque sua conta quando a Meta pedir. Se ela nunca pedir, falta business_management na configuração de login (MY-SETUP.md).";
  const owner = await getSetting(env.DB, "ig_account_id");
  const acct = accounts.find((a) => (owner ? a.id === owner : (a.username ?? "").toLowerCase() === IG_HANDLE.toLowerCase()));
  if (!acct) return owner ? "Essa conta do Instagram não é a que este closer opera." : `Este app está configurado para @${IG_HANDLE}. Entre de novo e escolha essa conta.`;
  useAccount(acct.id);
  return { token, userId: acct.id, me: { user_id: acct.id, username: acct.username } };
}

const STATE_COOKIE = "dms_oauth";
// Every callback answer drops the one-time state cookie.
function withCleared(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.append("Set-Cookie", `${STATE_COOKIE}=; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  return out;
}

async function handleAuth(req: Request, env: Env, pathname: string): Promise<Response> {
  const url = new URL(req.url);
  const redirectUri = `${url.origin}/auth/callback`;
  if (pathname === "/auth/start" || pathname === "/auth/login") {
    // /auth/start reconnects the account (admins only); /auth/login is the console's sign-in, open to anyone,
    // since the callback only lets the account this setter runs through.
    if (pathname === "/auth/start" && !(await role(req, env))) return Response.redirect(`${url.origin}/login`, 302);
    // A phone would bounce into Instagram's app at the consent screen: send it to the password form instead.
    if (pathname === "/auth/login" && isPhone(req) && !env.META_LOGIN_CONFIG_ID) return Response.redirect(`${url.origin}/login`, 302);
    // Which login. Signing in to the console keeps the one in use, so it never moves the account by itself;
    // /auth/start is the deliberate move: Unified login once it's configured, and ?login=instagram to go back.
    let unified = Boolean(env.META_LOGIN_CONFIG_ID);
    if (pathname === "/auth/login") {
      const current = await getSetting(env.DB, "ig_token");
      unified &&= !current || unifiedToken(current);
    } else if (url.searchParams.get("login") === "instagram") unified = false;
    // The state lives in this browser's own short-lived cookie: two sign-ins (phone + laptop) never trip each other.
    const state = `${pathname === "/auth/login" ? "login:" : ""}${unified ? "u" : "i"}:${crypto.randomUUID()}`;
    const appId = unified ? unifiedApp(env).id : env.META_IG_APP_ID;
    return new Response(null, {
      status: 302,
      headers: { Location: authorizeUrl(appId, redirectUri, state, unified ? env.META_LOGIN_CONFIG_ID : undefined), "Set-Cookie": `${STATE_COOKIE}=${state}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=900` },
    });
  }
  // /auth/callback
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const expected = (req.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([^;]+)`))?.[1];
  if (!code || !state || state !== expected) {
    const why = url.searchParams.get("error_description") ?? "Esse login expirou ou foi aberto em outro navegador. Tente de novo aqui.";
    return withCleared(loginPage(why, req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env)));
  }
  const login = state.startsWith("login:");
  const kind = state.replace(/^login:/, "").slice(0, 2); // "u:" / "i:"; a sign-in started before these existed: the config decides
  const viaUnified = kind === "u:" || (kind !== "i:" && Boolean(env.META_LOGIN_CONFIG_ID));
  try {
    const unified = viaUnified ? await pickUnified(env, redirectUri, code.replace(/#_$/, "")) : null;
    if (typeof unified === "string") return withCleared(loginPage(unified, req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env)));
    const { token, userId } = unified ?? (await exchangeCode(env.META_IG_APP_ID, env.META_APP_SECRET, redirectUri, code.replace(/#_$/, "")));
    if (login) {
      // Compare Instagram account ids from /me: OAuth's user_id is app-scoped and arrives as a lossy JSON number.
      const owner = await ownerId(env).catch(() => null);
      const me = unified?.me ?? (await graphUnheld<{ user_id: string; username?: string }>(`/me?fields=user_id,username`, { headers: { Authorization: `Bearer ${token}` } }));
      const who = me.user_id;
      if (owner && who !== owner) return withCleared(loginPage("Essa conta do Instagram não é a que este closer opera.", req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env)));
      // The very first sign-in on a fresh install claims it, so only the account it was set up for (brand.ts) may.
      if (!owner && (me.username ?? "").toLowerCase() !== IG_HANDLE.toLowerCase()) {
        return withCleared(loginPage(`Este app está configurado para @${IG_HANDLE}. Entre com essa conta do Instagram.`, req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env)));
      }
      await setSetting(env.DB, "ig_token", token); // a fresh 60-day token is a free bonus of logging in
      await setSetting(env.DB, "ig_token_at", String(Date.now()));
      if (!owner) {
        // ...and claiming it is connecting it: the same two steps /auth/start takes, so the first button a new owner
        // sees is enough and their DMs and comments start arriving.
        await setSetting(env.DB, "ig_account_id", who);
        await setSetting(env.DB, "ig_user_id", userId);
        if (unified) useAccount(who); // again: another request in this isolate may have reset it before this one claimed
        await subscribe(token);
      }
      if (unified) await savePage(env, token, who);
      const ok = new Response(null, { status: 303, headers: { Location: `${url.origin}/admin/dashboard`, "Set-Cookie": await sessionCookie(env, Date.now()) } });
      return withCleared(ok);
    }
    // Same account? Compared by the account id, which both logins share (ig_user_id is app-scoped under Instagram Login).
    const owner = await getSetting(env.DB, "ig_account_id");
    const account = unified ? unified.userId : owner ? (await graphUnheld<{ user_id: string }>(`/me?fields=user_id`, { headers: { Authorization: `Bearer ${token}` } })).user_id : null;
    const primary = await getSetting(env.DB, "ig_user_id");
    if (owner ? account !== owner : primary && primary !== userId) {
      // A second account (Meta's App Review tester) is shown in /admin but never replaces the live one.
      await setSetting(env.DB, "review_ig_token", token);
      return Response.redirect(`${url.origin}/admin`, 303);
    }
    // Moving between logins without a gap: the new app delivers first (ignored while the old token is in use), storing
    // the token is the switch, then the old app stops. Anything already running finishes on the old token.
    const previous = await getSetting(env.DB, "ig_token");
    const moving = Boolean(previous && unifiedToken(previous) !== unifiedToken(token));
    // Unified login only delivers DMs when the Page the account is linked to was shared (comments come either way), and
    // messages go out through that Page on its own token: a move without both would quietly leave DMs to the per-minute
    // sync and put every message on the app's own small budget. Refuse it, nothing changes.
    const linked = unified ? await findPage(token, unified.userId) : null;
    if (moving && unified && !linked) {
      return withCleared(loginPage("Nada mudou: a Meta não compartilhou a página do Facebook ligada ao seu Instagram, e sem ela suas DMs não chegariam. Abra /auth/start de novo e escolha essa página também.", req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env)));
    }
    if (unified) useAccount(unified.userId);
    await subscribe(token);
    // What the first request after the switch needs is saved before it: the Page, and the login to fall back on.
    if (unified) await keepPage(env, linked);
    if (moving) await setSetting(env.DB, "ig_token_previous", previous!); // what to go back to, with /auth/start
    await setSetting(env.DB, "ig_token", token);
    await setSetting(env.DB, "ig_token_at", String(Date.now()));
    await setSetting(env.DB, "ig_user_id", userId);
    if (unified) await setSetting(env.DB, "ig_account_id", userId); // every later request addresses the account by it
    if (moving) {
      useOtherToken(previous!);
      await subscribeTaps(previous!).catch((e) => console.error("old login's subscription stays as it was (only its taps count):", e));
    }
  } catch (e) {
    console.error("instagram login/connect failed:", e);
    return withCleared(loginPage(`Instagram didn't finish the sign-in (${String(e).slice(0, 120)}). Try again.`, req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env)));
  }
  return Response.redirect(`${url.origin}/admin`, 303);
}

// Meta calls these when the account removes the app or asks for its data to be deleted: drop the Instagram connection.
async function handleRevoke(req: Request, env: Env, pathname: string): Promise<Response> {
  const form = await req.formData().catch(() => null);
  const sr = form ? String(form.get("signed_request") ?? "") : null;
  const token = await getSetting(env.DB, "ig_token");
  const live = await parseSignedRequest(inUseSecret(env, token), sr);
  // The other app (the login an install moved off): only its old token goes, never the one in use.
  const other = !live && env.META_UNIFIED_APP_SECRET ? await parseSignedRequest(unifiedToken(token) ? env.META_APP_SECRET : env.META_UNIFIED_APP_SECRET, sr) : null;
  if (!live && !other) return new Response("bad signed_request", { status: 400 });
  if (live) await env.DB.prepare(`DELETE FROM settings WHERE key IN ('ig_token', 'ig_token_at', 'ig_user_id', 'page_id', 'page_token', 'page_checked_at')`).run();
  else await env.DB.prepare(`DELETE FROM settings WHERE key = 'ig_token_previous'`).run();
  if (pathname === "/deauthorize") return new Response("ok");
  const code = crypto.randomUUID();
  return Response.json({ url: `${new URL(req.url).origin}/data-deletion?code=${code}`, confirmation_code: code });
}

// A thrown error (D1 busy during a big import, an API hiccup) must never become Cloudflare's 1101 page: the console
// gets a page that retries itself, everything else a 503 (Meta retries webhooks on a non-2xx).
async function guarded(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  try {
    await login(env);
    return await route(req, env, ctx);
  } catch (e) {
    const { pathname } = new URL(req.url);
    await logError(env.DB, "request", `${req.method} ${pathname}`, e);
    if (req.method === "GET" && pathname.startsWith("/admin")) {
      return new Response(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="3">
<title>Um segundo</title>${FAVICON}<body style="margin:0;display:grid;place-items:center;height:100vh;background:#000;color:#a8a8a8;font:15px -apple-system,system-ui,sans-serif">Ocupado por um instante, recarregando…</body>`,
        { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Retry-After": "3" } },
      );
    }
    return new Response("temporarily unavailable", { status: 503, headers: { "Retry-After": "5" } });
  }
}

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  {
    const here = new URL(req.url);
    const { pathname } = here;

    // O domínio raiz existe só para não dar NXDOMAIN em quem digita o endereço sem o subdomínio: ele manda para o
    // endereço real e nada mais. Tem que ser a PRIMEIRA checagem — atrás de qualquer rota, o app passaria a
    // responder em dois hostnames, e aí sessão, cookie e o redirect_uri da Meta ficariam divididos entre os dois.
    if (env.APEX_HOST && here.hostname === env.APEX_HOST) {
      return Response.redirect(`https://${new URL(ORIGIN).hostname}${pathname}${here.search}`, 301);
    }

    if (pathname === "/meta") return handleMeta(req, await withSettings(env), ctx);
    const link = pathname.match(/^\/l\/([A-Za-z0-9]+)$/);
    if (link) return handleClick(req, env, link[1], Date.now());
    if (pathname === "/auth/start" || pathname === "/auth/login" || pathname === "/auth/callback") return handleAuth(req, env, pathname);
    if (pathname === "/login" && req.method === "POST") {
      // The password form: same 90-day cookie as Instagram login, so a phone signs in once.
      // Antes da senha vem o limite (src/guard.ts): sem ele um robô tenta milhares por minuto neste endereço.
      const agora = Date.now();
      const ip = ipOf(req);
      const pode = await canTry(env.DB, ip, agora);
      if (!pode.ok) {
        return loginPage(esperaTexto(pode.segundos), req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env), { status: 429, retryAfter: pode.segundos });
      }
      const form = await req.formData().catch(() => null);
      const pw = String(form?.get("password") ?? "");
      // Isca preenchida ou formulário devolvido rápido demais = robô. Conta como erro, e nem olha a senha.
      const robo = form ? botSignal(form, agora) : "sem formulário";
      if (robo || !env.ADMIN_PASSWORD || !sameSecret(pw, env.ADMIN_PASSWORD)) {
        const espera = await failed(env, ip, agora);
        return loginPage(espera ? esperaTexto(espera) : "Senha incorreta.", req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env), {
          status: espera ? 429 : 403,
          retryAfter: espera || undefined,
        });
      }
      await passed(env.DB, ip);
      return new Response(null, { status: 303, headers: { Location: `${new URL(req.url).origin}/admin/dashboard`, "Set-Cookie": await sessionCookie(env, Date.now()) } });
    }
    if (pathname === "/login") return (await role(req, env)) === "admin" ? Response.redirect(`${new URL(req.url).origin}/admin/dashboard`, 302) : loginPage(null, req, Boolean(env.META_LOGIN_CONFIG_ID), await brandOf(env));
    if (pathname === "/logout") return new Response(null, { status: 303, headers: { Location: "/login", "Set-Cookie": clearCookie } });
    if ((pathname === "/deauthorize" || pathname === "/data-deletion") && req.method === "POST") return handleRevoke(req, env, pathname);
    const click = pathname.match(/^\/f\/(\d+)(?:\/([A-Za-z0-9_-]+))?$/);
    if (click) return flowClick(env, Number(click[1]), click[2] ?? null, Date.now());
    // PWA: instalar o console como app. O manifesto e o ícone seguem a marca das Configurações.
    if (pathname === "/manifest.webmanifest") {
      const b = await brandOf(env);
      const icon = isImageLogo(b.logo) ? { src: b.logo, sizes: "512x512", type: logoMime(b.logo), purpose: "any" } : { src: `data:image/svg+xml,${encodeURIComponent(svgFor(b.logo))}`, sizes: "any", type: "image/svg+xml", purpose: "any" };
      return Response.json(
        { name: b.name, short_name: b.name.slice(0, 12), start_url: "/admin/dashboard", scope: "/", display: "standalone", orientation: "portrait", background_color: "#ffffff", theme_color: "#ffffff", icons: [icon] },
        { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" } },
      );
    }
    // O service worker existe para o navegador considerar o site instalável; ele não guarda nada em cache, porque
    // o console é todo dinâmico e uma página velha em cache mostraria conversas desatualizadas.
    if (pathname === "/sw.js") {
      return new Response('self.addEventListener("fetch", function () {});', { headers: { "Content-Type": "text/javascript", "Cache-Control": "no-cache" } });
    }
    // As imagens das automações. Pública de propósito: quem busca este endereço é a Meta, para entregar a imagem
    // na DM da pessoa, e ela não manda cookie nenhum.
    if (pathname.startsWith("/m/")) return serveImage(env.MEDIA, pathname.slice(3));
    if (pathname === "/favicon.ico") return new Response(FAVICON_SVG, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
    if (pathname === "/privacy" || pathname === "/terms" || pathname === "/data-deletion") return legalPage(pathname);

    // Manychat External Request (Default Reply flow) -> one inbound DM.
    if (pathname === "/manychat" && req.method === "POST") {
      if (!env.INBOUND_SECRET || req.headers.get("X-Setter-Key") !== env.INBOUND_SECRET) {
        return new Response("unauthorized", { status: 401 });
      }
      const inbound = parseInbound(await req.json().catch(() => null));
      if (inbound) {
        // Key the lead by its Instagram id so it's the same thread Meta's webhooks and comments land on.
        const sub = await getSubscriber(env.MANYCHAT_API_KEY, inbound.subscriber_id).catch(() => null);
        await recordInbound(
          env.DB,
          {
            subscriber_id: sub?.ig_id ?? inbound.subscriber_id,
            username: inbound.username ?? sub?.ig_username ?? null,
            first_name: inbound.first_name ?? sub?.name ?? null,
            text: inbound.text,
            mc_id: inbound.subscriber_id,
          },
          Date.now(),
        );
      }
      return Response.json({ ok: true, recorded: Boolean(inbound) });
    }

    if (pathname.startsWith("/admin")) {
      const who = await role(req, env);
      // No credentials at all: the Instagram login page. Wrong password, or the "use the password" link: basic auth.
      if (!who && req.method === "GET" && !req.headers.get("Authorization") && pathname !== "/admin/password") {
        return Response.redirect(`${new URL(req.url).origin}/login`, 302);
      }
      if (!who) {
        const agora = Date.now();
        const ip = ipOf(req);
        const pode = await canTry(env.DB, ip, agora);
        if (!pode.ok) {
          return new Response(esperaTexto(pode.segundos), { status: 429, headers: { "Retry-After": String(pode.segundos) } });
        }
        // Só conta como tentativa quem mandou uma senha: um GET sem cabeçalho é o navegador a pedir o pedido.
        if (req.headers.get("Authorization")) {
          const espera = await failed(env, ip, agora);
          if (espera) return new Response(esperaTexto(espera), { status: 429, headers: { "Retry-After": String(espera) } });
        }
        return new Response("login required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="fewchat"' } });
      }
      // Entrou com senha: a ficha daquele endereço fica limpa.
      if (req.headers.get("Authorization")) ctx.waitUntil(passed(env.DB, ipOf(req)));
      if (pathname === "/admin/password") return Response.redirect(`${new URL(req.url).origin}/admin/dashboard`, 302);
      if (pathname.startsWith("/admin/media/")) return mediaRoute(env.DB, req, pathname, who === "review");
      if (pathname === "/admin/live/ws") return env.LIVE ? env.LIVE.get(env.LIVE.idFromName("inbox")).fetch(req) : new Response("live updates off", { status: 501 });
      const e = await withSettings(env);
      if (pathname.startsWith("/admin/flows")) return req.method === "POST" ? flowsAdminPost(e, req, pathname, who) : flowsPage(e, req, pathname, who);
      if (pathname.startsWith("/admin/automations/") && req.method === "POST") return flowsAdminPost(e, req, pathname, who);
      const exp = pathname.match(/^\/admin\/automations\/(\d+)\/exportar$/);
      if (exp && who === "admin") return exportFlow(e, Number(exp[1]));
      // A seção Links inteira. Vai antes de consoleRoute / handleAdminPost, que responde 404 a todo POST que
      // não conhece — pôr depois faz o formulário virar 404 sem dizer por quê.
      if (pathname === "/admin/links" || pathname.startsWith("/admin/links/") || pathname === "/admin/links.csv") {
        if (who !== "admin") return new Response("forbidden", { status: 403 });
        const q = new URL(req.url).searchParams;
        if (pathname === "/admin/links/salvar" && req.method === "POST") return linksPost(e, req);
        if (pathname === "/admin/links.csv") {
          const code = q.get("code") ?? undefined;
          const nome = `cliques-${code ?? "todos"}-${new Date().toISOString().slice(0, 10)}.csv`;
          return new Response(clicksCsv(await clickRows(e.DB, code)), {
            headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${nome}"`, "Cache-Control": "no-store" },
          });
        }
        if (pathname === "/admin/links/qr.svg") {
          const code = q.get("code") ?? "";
          const existe = (await listLinks(e.DB)).some((l) => l.code === code);
          if (!existe) return new Response("not found", { status: 404 });
          return new Response(qrSvg(`${new URL(req.url).origin}/${code}`), {
            headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "no-store" },
          });
        }
        if (pathname === "/admin/links/lista") return linksList(e, req, who, { ok: q.get("ok"), editar: q.get("editar"), ver: q.get("ver") === "arquivados" });
        if (pathname === "/admin/links/stats") return linksStats(e, req, who, q.get("code"));
        if (pathname === "/admin/links/qr") return linksQr(e, req, who);
        if (pathname === "/admin/links/campanhas") return linksCampaigns(e, req, who);
        if (pathname === "/admin/links/pastas") return linksFolders(e, req, who);
        if (pathname === "/admin/links") return linksDashboard(e, req, who);
        return Response.redirect(`${new URL(req.url).origin}/admin/links`, 302);
      }
      const own = await consoleRoute(e, req, pathname, who);
      if (own) return own;
      if (req.method === "POST") return handleAdminPost(e, req, pathname, who);
      if (pathname === "/admin/automations") return automationsPage(e, req, who);
      return Response.redirect(new URL("/admin/dashboard", req.url).toString(), 302);
    }

    const curto = pathname.match(/^\/([A-Za-z0-9][A-Za-z0-9_-]{1,39})$/);
    if (curto && req.method === "GET") {
      const r = await handleShort(req, env.DB, curto[1], Date.now());
      if (r) return r;
      // Código que não existe (ou arquivado) cai na porta da frente do app, não num "ok" sem sentido: quem
      // digitou o link errado vê alguma coisa sua.
      return Response.redirect(`${new URL(req.url).origin}/login`, 302);
    }

    return new Response("ok");
  }
}

export default {
  fetch: guarded,

  async queue(batch: MessageBatch<SendJob>, env: Env): Promise<void> {
    await login(env);
    await runSendJobs(await withSettings(env), batch.messages.map((m) => m.body));
    batch.ackAll();
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      Promise.all([withSettings(env), login(env)]).then(([e]) =>
        // Each step on its own: one failing never stops the rest, and five failures in a row text the owner.
        Promise.all([
          cronStep(e, "setter", Date.now(), () => tick(e, Date.now())),
          cronStep(e, "flow delays", Date.now(), () => runDueFlows(e, Date.now())),
          cronStep(e, "resume", Date.now(), () => resumeInbound(e, Date.now())), // DMs and taps a database restart cut off
          // While Meta's rate limit holds (or the budget is nearly used), what can wait does; see RATE_LIMITED in src/meta.ts.
          cronStep(e, "broadcasts", Date.now(), async () => metaBusy() || runBroadcasts(e, Date.now())), // a few a minute, inside the 24h window only
          cronStep(e, "skool joins", Date.now(), () => syncJoins(e, Date.now())), // new Skool members, matched to their DM lead
          cronStep(e, "skool roster", Date.now(), () => syncRoster(e, Date.now())), // members + churned, so the setter never pitches a customer
          cronStep(e, "skool facts", Date.now(), () => refreshCommunity(e, Date.now())), // call times, size, activity, classroom
          cronStep(e, "learn", Date.now(), () => learnFromHandoffs(e, Date.now())), // The owner's own answers to handoffs become knowledge
          cronStep(e, "login tries", Date.now(), () => sweepTries(e.DB, Date.now())), // a ficha de quem já cumpriu o bloqueio
          cronStep(e, "funnel moves", Date.now(), () => refreshMoves(e, Date.now())), // the funnel's furthest move per lead
          // Held, a retry would only use up one of the comment's tries.
          cronStep(e, "comment queue", Date.now(), async () => metaHeld() || drainComments(e.DB, await getSetting(e.DB, "ig_token"), e.SKOOL_LINK, Date.now())),
          cronStep(e, "comment backfill", Date.now(), async () => metaBusy(Date.now(), "read") || syncComments(e, Date.now())), // comments the webhook missed
          cronStep(e, "backlog replies", Date.now(), async () => metaBusy(Date.now(), "read") || tellBacklog(e, await getSetting(e.DB, "ig_token"), Date.now())), // refused comments from before the DM-keyword reply, one a minute
          cronStep(e, "next post", Date.now(), async () => metaHeld(Date.now(), "read") || lockNextPost(e.DB, await getSetting(e.DB, "ig_token"), Date.now())), // a Next Post or Reel trigger finds its post
          cronStep(e, "page", Date.now(), () => ensurePage(e, Date.now())), // Unified login: the Page that messages go out through
          cronStep(e, "message keys", Date.now(), () => fillMessageKeys(e.DB)), // messages.mkey: finds a message by either login's id
          cronStep(e, "health", Date.now(), () => checkHealth(e, Date.now())),
        ]),
      ),
    );
  },
} satisfies ExportedHandler<Env, SendJob>;
