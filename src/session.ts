// Log in with Instagram: the console's sign-in is the same Instagram business login the app already uses. Only the
// account this setter runs (brand.ts IG_HANDLE) gets in; the reward is a signed 90-day cookie. The basic-auth password
// still works (scripts, the reviewer login), it just isn't the front door anymore.

import { IG_HANDLE } from "./brand";
import * as db from "./db";
import { graph, hmacHex } from "./meta";
import type { Env } from "./setter";
import { DEFAULT_BRAND, faviconFor, LOGO, logoMark } from "./theme";

const COOKIE = "dms_session";
const TTL_S = 90 * 24 * 60 * 60;

const sign = (env: Env, exp: number) => hmacHex(`${env.META_APP_SECRET}:session`, `owner:${exp}`);

export async function sessionCookie(env: Env, now: number): Promise<string> {
  const exp = Math.floor(now / 1000) + TTL_S;
  return `${COOKIE}=${exp}.${await sign(env, exp)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${TTL_S}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export async function hasSession(req: Request, env: Env, now = Date.now()): Promise<boolean> {
  const m = (req.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([0-9a-f]{64})`));
  if (!m || !env.META_APP_SECRET || Number(m[1]) * 1000 < now) return false;
  const expected = await sign(env, Number(m[1]));
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ m[2].charCodeAt(i);
  return diff === 0;
}

// The account this setter runs, as Instagram ids it (17841...). Cached by the sync; asked from the live token otherwise.
export async function ownerId(env: Env): Promise<string | null> {
  const cached = await db.getSetting(env.DB, "ig_account_id");
  if (cached) return cached;
  const token = await db.getSetting(env.DB, "ig_token");
  if (!token) return null;
  const me = await graph<{ user_id: string }>(`/me?fields=user_id`, { headers: { Authorization: `Bearer ${token}` } });
  await db.setSetting(env.DB, "ig_account_id", me.user_id);
  return me.user_id;
}

// No login antigo (Instagram login) o app do Instagram reivindica instagram.com/consent/ (a tela "Permitir") e
// sequestra o botão no meio do caminho, por isso o telefone só via o formulário de senha. O Unified login passa por
// facebook.com -> business.facebook.com, que o app não intercepta: lá o botão funciona no celular e é oferecido junto
// com a senha (que continua, e o Keychain / Face ID preenchem).
export const isPhone = (req: Request | null) => /iPhone|iPad|iPod|Android/i.test(req?.headers.get("User-Agent") ?? "");

export function loginPage(error: string | null = null, req: Request | null = null, unified = false, brand = { name: DEFAULT_BRAND, logo: LOGO }): Response {
  const phone = isPhone(req) && !unified; // no Unified login o botão vale também no celular
  const ig = `<a class="btn" href="/auth/login">Entrar com o Instagram</a>`;
  const pw = `<form method="post" action="/login" class="pw">
<input name="username" autocomplete="username" value="${IG_HANDLE}" readonly aria-label="Conta">
<input name="password" type="password" autocomplete="current-password" placeholder="Senha de acesso" required aria-label="Senha deste app">
<button>Entrar</button>
<p class="hint">O Instagram nunca entrega a senha dele para um app. Para entrar com a sua conta, use o botão acima.</p></form>`;
  return new Response(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrar · ${brand.name}</title>${faviconFor(brand.logo)}
<style>
:root{--bg:#fff;--ink:#000;--mut:#737373;--line:#dbdbdb}
@media (prefers-color-scheme:dark){:root{--bg:#000;--ink:#f5f5f5;--mut:#a8a8a8;--line:#262626}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:14px/18px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{width:min(350px,calc(100vw - 32px));text-align:center;padding:40px 0}
.lado{display:grid;grid-template-columns:1.1fr .9fr;gap:0;min-height:100vh;align-items:stretch}
.pitch{display:flex;flex-direction:column;justify-content:center;gap:22px;padding:56px 7vw;background:var(--ink);color:var(--bg)}
.pitch h2{font-size:30px;line-height:38px;margin:0;font-weight:700;letter-spacing:-.02em}
.pitch p{color:inherit;opacity:.72;margin:0;font-size:15px;line-height:23px}
.pitch ul{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.pitch li{display:flex;gap:12px;align-items:flex-start;font-size:14px;line-height:21px}
.pitch li b{display:block;font-weight:600}
.pitch li span{opacity:.68;font-size:13px;line-height:19px}
.pitch .dot{flex:none;width:7px;height:7px;border-radius:50%;background:currentColor;margin-top:7px;opacity:.5}
.pitch .by{font-size:12px;opacity:.5;margin-top:4px}
.pitch .by a{color:inherit;text-decoration:underline}
.entrar{display:grid;place-items:center;padding:40px 24px}
@media (max-width:860px){.lado{grid-template-columns:1fr;min-height:auto}.pitch{padding:40px 24px;gap:18px}.pitch h2{font-size:24px;line-height:31px}.entrar{padding:32px 24px 48px}}
.logo{width:56px;height:56px;margin:0 auto 18px;display:grid;place-items:center;font:52px/1 "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif}
h1{font-size:22px;line-height:28px;margin:0 0 6px}p{color:var(--mut);margin:0 0 28px}
a.btn{display:flex;align-items:center;justify-content:center;gap:10px;height:44px;border-radius:10px;background:#0095f6;color:#fff;font-weight:600;text-decoration:none}
a.btn:hover{background:#1877f2}.err{color:#ed4956;margin:0 0 18px}.alt{display:block;margin-top:22px;color:var(--mut);font-size:12px;text-decoration:none}
.pw{display:grid;gap:8px}.pw input{height:40px;box-sizing:border-box;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--ink);padding:0 12px;font:inherit}
.pw input[readonly]{color:var(--mut)}.pw button{height:44px;border:0;border-radius:10px;background:#0095f6;color:#fff;font:600 14px/1 inherit;cursor:pointer}
.or{display:flex;align-items:center;gap:14px;color:var(--mut);font-size:12px;font-weight:600;margin:20px 0}.or:before,.or:after{content:"";flex:1;height:1px;background:var(--line)}
.hint{color:var(--mut);font-size:12px;margin:10px 0 0}
</style></head><body><div class="lado"><aside class="pitch">
<h2>Suas DMs do Instagram, respondidas sozinhas.</h2>
<p>Comentou a palavra-chave no seu post? Recebe a sua DM com o link em cerca de um segundo — de dia, de madrugada, no domingo.</p>
<ul>
<li><span class="dot"></span><div><b>Comentário vira conversa</b><span>Palavra-chave no post, no reel ou no story dispara a DM automaticamente.</span></div></li>
<li><span class="dot"></span><div><b>Catálogo que desliza</b><span>Carrossel de imagens com botão em cada cartão, para preço, pacote ou produto.</span></div></li>
<li><span class="dot"></span><div><b>Contatos que viram lista</b><span>Nome e WhatsApp pedidos na conversa, prontos para baixar ou mandar ao seu SMS.</span></div></li>
<li><span class="dot"></span><div><b>Atende enquanto você dorme</b><span>Responde na sua voz, dentro das regras da Meta, e chama você quando precisa.</span></div></li>
</ul>
<p class="by">Desenvolvido por <a href="https://www.instagram.com/jviola.oficial/" target="_blank" rel="noopener noreferrer">João Viola</a></p>
</aside><div class="entrar"><main>
<div class="logo" aria-hidden="true">${logoMark(brand.logo)}</div>
<h1>${brand.name}</h1><p>${phone ? `Entre no ${brand.name}.` : `Entre com a conta do Instagram em que o ${brand.name} roda.`}</p>
${error ? `<p class="err">${error.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>` : ""}
${phone ? `${pw}<p class="hint">Você fica logado por 90 dias. Seu celular pode salvar isso e preencher com Face ID.</p>` : `<div class="ig">${ig}<div class="or">OU</div></div>${pw}`}
</main></div></div>${unified ? "" : `<script>/* iPads and "desktop site" phones look like a Mac to the server: drop the Instagram button on touch screens */
if (navigator.maxTouchPoints > 1) document.querySelectorAll(".ig").forEach((e) => e.remove());</script>`}</body></html>`,
    { status: error ? 403 : 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}
