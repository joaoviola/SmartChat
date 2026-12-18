// Log in with Instagram: the console's sign-in is the same Instagram business login the app already uses. Only the
// account this setter runs (brand.ts IG_HANDLE) gets in; the reward is a signed 90-day cookie. The basic-auth password
// still works (scripts, the reviewer login), it just isn't the front door anymore.

import { IG_HANDLE } from "./brand";
import * as db from "./db";
import { graph, hmacHex } from "./meta";
import type { Env } from "./setter";
import { DARK, DEFAULT_BRAND, faviconFor, LIGHT, LOGO, logoMark } from "./theme";
import { ISCA } from "./guard";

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

export function loginPage(
  error: string | null = null,
  req: Request | null = null,
  unified = false,
  brand = { name: DEFAULT_BRAND, logo: LOGO },
  o: { status?: number; retryAfter?: number } = {},
): Response {
  const phone = isPhone(req) && !unified; // no Unified login o botão vale também no celular
  const ig = `<a class="btn" href="/auth/login">Entrar com o Instagram</a>`;
  // A isca (`ISCA`, em guard.ts) é um campo que pessoa nenhuma vê e robô de formulário preenche; `t` é a hora
  // em que a página abriu, para barrar quem devolve o formulário em menos de um segundo. Nenhum dos dois
  // substitui o limite de tentativas — eles só evitam que o robô comum chegue a gastar uma.
  const pw = `<form method="post" action="/login" class="pw">
<div class="isca" aria-hidden="true"><input name="${ISCA}" tabindex="-1" autocomplete="off"></div>
<input type="hidden" name="t" value="${Date.now()}">
<input name="username" autocomplete="username" value="${IG_HANDLE}" readonly aria-label="Conta">
<input name="password" type="password" autocomplete="current-password" placeholder="Senha de acesso" required aria-label="Senha deste app">
<button>Entrar</button>
<p class="hint">O Instagram nunca entrega a senha dele para um app. Para entrar com a sua conta, use o botão acima.</p></form>`;
  return new Response(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#f5f5f5" media="(prefers-color-scheme:light)"><meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme:dark)"><title>Entrar · ${brand.name}</title>${faviconFor(brand.logo)}
<script>try{var t=localStorage.getItem("theme");if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
<style>
/* Celular primeiro: uma coluna, o cartão de entrada no topo, porque entrar é o que a pessoa veio fazer.
   A partir de 900px vira lado a lado, com o argumento de venda à esquerda (order).
   As tintas são as do console (LIGHT / DARK em theme.ts), e o data-theme é lido do localStorage pelo mesmo
   caminho: quem deixou o console no claro não pode levar uma tela preta na entrada. */
:root{${LIGHT};--ring:rgba(0,100,224,.2);--sh:0 1px 2px rgba(0,0,0,.04),0 18px 40px -26px rgba(0,0,0,.3)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${DARK};--ring:rgba(59,158,255,.3);--sh:0 1px 2px rgba(0,0,0,.5),0 18px 40px -26px rgba(0,0,0,.9)}}
:root[data-theme=dark]{${DARK};--ring:rgba(59,158,255,.3);--sh:0 1px 2px rgba(0,0,0,.5),0 18px 40px -26px rgba(0,0,0,.9)}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100svh;display:flex;align-items:center;background:var(--canvas);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
.wrap{width:min(420px,100%);margin:auto;display:flex;flex-direction:column;gap:26px;padding:calc(28px + env(safe-area-inset-top)) 20px calc(30px + env(safe-area-inset-bottom))}
main{background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:30px 22px 26px;text-align:center;box-shadow:var(--sh)}
.logo{width:62px;height:62px;margin:0 auto 16px;display:grid;place-items:center;border-radius:20px;background:var(--soft);font:34px/1 "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif}
h1{font-size:21px;line-height:27px;margin:0 0 6px;font-weight:650;letter-spacing:-.02em}
main>p{color:var(--mut);font-size:14px;line-height:20px;margin:0 0 22px}
a.btn,.pw button{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:50px;border:0;border-radius:13px;background:var(--pri);color:#fff;font:650 15px/1 inherit;letter-spacing:-.01em;text-decoration:none;cursor:pointer;transition:background .15s,transform .08s}
a.btn:hover,.pw button:hover{filter:brightness(1.12)}
a.btn:active,.pw button:active{transform:scale(.985)}
.err{color:var(--red);font-size:14px;line-height:20px;margin:0 0 18px}
.pw{display:grid;gap:10px}
.pw input{height:48px;border:1px solid var(--line);border-radius:13px;background:var(--field);color:var(--ink);padding:0 14px;font:15px/1 inherit;transition:border-color .15s,box-shadow .15s}
.pw input::placeholder{color:var(--mut)}
.pw input:focus{outline:0;border-color:var(--pri);box-shadow:0 0 0 3px var(--ring)}
.pw input[readonly]{color:var(--mut);background:transparent}
.pw input[readonly]:focus{border-color:var(--line);box-shadow:none}
.or{display:flex;align-items:center;gap:14px;color:var(--mut);font-size:11px;font-weight:650;letter-spacing:.08em;margin:18px 0}
.or:before,.or:after{content:"";flex:1;height:1px;background:var(--line)}
.hint{color:var(--mut);font-size:12px;line-height:17px;margin:14px 0 0}
.isca{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.pitch{display:flex;flex-direction:column;gap:18px}
.pitch h2{font-size:19px;line-height:26px;margin:0;font-weight:650;letter-spacing:-.02em}
.pitch>p{color:var(--mut);font-size:14px;line-height:21px;margin:0}
.pitch ul{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.pitch li{display:flex;gap:12px;align-items:flex-start}
.pitch li b{display:block;font-size:14px;line-height:20px;font-weight:600}
.pitch li span{display:block;color:var(--mut);font-size:13px;line-height:19px;margin-top:2px}
.tick{flex:none;width:22px;height:22px;margin-top:1px;border-radius:50%;background:var(--soft);color:var(--pri);display:grid;place-items:center;font-size:12px;font-weight:700}
.by{color:var(--mut);font-size:12px;line-height:17px;margin:4px 0 0}
.by a{color:var(--ink);font-weight:600;text-decoration:none;border-bottom:1px solid var(--line)}
.by a:hover{border-color:var(--pri)}
@media (min-width:900px){
  .wrap{width:min(1000px,100%);display:grid;grid-template-columns:1fr 390px;gap:80px;align-items:center;padding:56px 40px}
  main{order:2;padding:36px 32px 30px}
  .pitch{order:1;gap:22px}
  .pitch h2{font-size:32px;line-height:40px}
  .pitch>p{font-size:15px;line-height:23px}
  .by{margin-top:8px}
}
</style></head><body><div class="wrap">
<main>
<div class="logo" aria-hidden="true">${logoMark(brand.logo)}</div>
<h1>${brand.name}</h1><p>${phone ? `Entre no ${brand.name}.` : `Entre com a conta do Instagram em que o ${brand.name} roda.`}</p>
${error ? `<p class="err">${error.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>` : ""}
${phone ? `${pw}<p class="hint">Você fica logado por 90 dias. Seu celular pode salvar isso e preencher com Face ID.</p>` : `<div class="ig">${ig}<div class="or">OU</div></div>${pw}`}
</main>
<aside class="pitch">
<h2>Suas DMs do Instagram, respondidas sozinhas.</h2>
<p>Comentou a palavra-chave no seu post? Recebe a sua DM com o link em cerca de um segundo — de dia, de madrugada, no domingo.</p>
<ul>
<li><span class="tick" aria-hidden="true">✓</span><div><b>Comentário vira conversa</b><span>Palavra-chave no post, no reel ou no story dispara a DM automaticamente.</span></div></li>
<li><span class="tick" aria-hidden="true">✓</span><div><b>Catálogo que desliza</b><span>Carrossel de imagens com botão em cada cartão, para preço, pacote ou produto.</span></div></li>
<li><span class="tick" aria-hidden="true">✓</span><div><b>Contatos que viram lista</b><span>Nome e WhatsApp pedidos na conversa, prontos para baixar ou mandar ao seu SMS.</span></div></li>
<li><span class="tick" aria-hidden="true">✓</span><div><b>Atende enquanto você dorme</b><span>Responde na sua voz, dentro das regras da Meta, e chama você quando precisa.</span></div></li>
</ul>
<p class="by">Desenvolvido por <a href="https://www.instagram.com/jviola.oficial/" target="_blank" rel="noopener noreferrer">João Viola</a></p>
</aside>
</div>${unified ? "" : `<script>/* iPads and "desktop site" phones look like a Mac to the server: drop the Instagram button on touch screens */
if (navigator.maxTouchPoints > 1) document.querySelectorAll(".ig").forEach((e) => e.remove());</script>`}</body></html>`,
    {
      status: o.status ?? (error ? 403 : 200),
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY", // ninguém põe a tela de entrada dentro de um iframe seu
        ...(o.retryAfter ? { "Retry-After": String(o.retryAfter) } : {}),
      },
    },
  );
}
