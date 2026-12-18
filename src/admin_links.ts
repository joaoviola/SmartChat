// A página Links: criar, editar, arquivar e apagar os links curtos do dono, e ver o clique de cada um.
//
// O link curto mora na raiz do domínio (`chat.joberv.online/promo`), que é o que faz valer a pena ter o
// encurtador no próprio domínio em vez de um bitly: quem vê o endereço vê a sua marca, e o destino pode mudar
// depois de o cartão já estar impresso.
import { esc, page, type Role } from "./admin";
import type { Env } from "./setter";
import { archiveLink, countLinks, createLink, deleteLink, listLinks, restoreLink, updateLink, type ShortLinkRow } from "./shortlinks";

const to = (p: string) => new Response(null, { status: 303, headers: { Location: p } });

// "há 3 min", "há 2 dias": a data exata não ajuda a decidir nada, o tempo desde o último clique sim.
function faz(ms: number | null, agora: number): string {
  if (!ms) return "—";
  const s = Math.max(0, Math.floor((agora - ms) / 1000));
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} dia${Math.floor(s / 86400) === 1 ? "" : "s"}`;
}

const COLS = "grid-template-columns:minmax(0,1.1fr) minmax(0,1.4fr) 80px 90px 136px";

export async function linksPage(env: Env, req: Request, who: Role, o: { ok: string | null; editar: string | null; ver: boolean }): Promise<Response> {
  const origem = new URL(req.url).origin.replace(/^https?:\/\//, "");
  const agora = Date.now();
  const n = await countLinks(env.DB);
  const linhas = await listLinks(env.DB, o.ver);

  const curto = (code: string) => `${origem}/${code}`;

  const edicao = (l: ShortLinkRow) => `<form method="post" action="/admin/links/salvar" class="au-row" style="${COLS};align-items:center">
<input type="hidden" name="code" value="${esc(l.code)}">
<div><div class="t">${esc(curto(l.code))}</div><div class="s">o código não muda</div></div>
<input class="ed" name="url" value="${esc(l.url)}" maxlength="2000" placeholder="https://..." aria-label="Destino">
<input class="ed" name="title" value="${esc(l.title ?? "")}" maxlength="120" placeholder="Nome" aria-label="Nome" style="grid-column:span 2">
<div style="display:flex;gap:8px;align-items:center"><button name="editar" value="1" style="margin:0;height:34px;padding:0 14px">Salvar</button>
<a class="s" href="/admin/links" style="text-decoration:none">Cancelar</a></div></form>`;

  const linha = (l: ShortLinkRow) => `<div class="au-row" style="${COLS}">
<div class="t"><a href="https://${esc(curto(l.code))}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">${esc(curto(l.code))}</a>
${l.title ? `<div class="s">${esc(l.title)}</div>` : ""}</div>
<div class="s" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(l.url)}">${esc(l.url.replace(/^https?:\/\//, ""))}</div>
<div class="t">${l.clicks}</div><div class="s">${faz(l.last_click, agora)}</div>
<div style="display:flex;gap:10px;align-items:center;justify-content:flex-end">
<button class="ghost" style="margin:0;height:30px;padding:0 10px" data-copy="https://${esc(curto(l.code))}" title="Copiar">Copiar</button>
${
  o.ver
    ? `<form method="post" action="/admin/links/salvar" style="margin:0"><input type="hidden" name="code" value="${esc(l.code)}"><button class="s" name="restaurar" value="1" style="background:none;border:0;padding:0;color:var(--pri);cursor:pointer;font:inherit">Reativar</button></form>
<form method="post" action="/admin/links/salvar" style="margin:0"><input type="hidden" name="code" value="${esc(l.code)}"><button class="s" name="apagar" value="1" style="background:none;border:0;padding:0;color:var(--mut);cursor:pointer;font:inherit" onclick="return confirm('Apagar o link e os ${l.clicks} cliques dele? Não dá para desfazer.')">Apagar</button></form>`
    : `<a class="s" href="/admin/links?editar=${encodeURIComponent(l.code)}" style="text-decoration:none">Editar</a>
<form method="post" action="/admin/links/salvar" style="margin:0"><input type="hidden" name="code" value="${esc(l.code)}"><button class="s" name="arquivar" value="1" style="background:none;border:0;padding:0;color:var(--mut);cursor:pointer;font:inherit" onclick="return confirm('Arquivar? O link para de redirecionar, mas os cliques ficam guardados.')">Arquivar</button></form>`
}</div></div>`;

  const tabela = linhas.length
    ? `<div class="au-cols" style="${COLS};padding:0 20px 8px;color:var(--mut);font-size:12px">
<div>Link curto</div><div>Destino</div><div>Cliques</div><div>Último</div><div></div></div>
${linhas.map((l) => (l.code === o.editar && !o.ver ? edicao(l) : linha(l))).join("")}`
    : `<p class="hint" style="padding:0 20px 20px">${o.ver ? "Nada arquivado." : "Nenhum link ainda. Crie o primeiro aí em cima: cole o destino e escolha o código que vai na sua bio."}</p>`;

  const avisos: Record<string, string> = {
    criado: "Link criado. Já funciona.",
    salvo: "Destino atualizado. Quem abrir o mesmo link curto já vai para o novo endereço.",
    arquivado: "Arquivado. Ele parou de redirecionar e está na aba Arquivados.",
    reativado: "Reativado.",
    apagado: "Apagado, com os cliques dele.",
  };

  return page(
    "Links",
    `<style>.ed{height:34px;box-sizing:border-box;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);padding:0 10px;font:inherit;width:100%}
.ed:focus{outline:0;border-color:var(--pri)}
.lk-new{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr) minmax(0,1fr) auto;gap:10px;align-items:end;padding:0 20px 20px}
.lk-new label{display:block;font-size:12px;color:var(--mut);margin:0 0 6px}
@media (max-width:860px){.lk-new{grid-template-columns:1fr}}</style>
${o.ok && avisos[o.ok] ? `<div class="card"><p class="hint">${avisos[o.ok]}</p></div>` : ""}
${o.ok && !avisos[o.ok] ? `<div class="card"><p class="hint">${esc(o.ok)}</p></div>` : ""}
<div class="card"><div class="ph"><div><h2>${n.cliques} clique${n.cliques === 1 ? "" : "s"}</h2><p>${n.ativos} link${n.ativos === 1 ? "" : "s"} ativo${n.ativos === 1 ? "" : "s"}${n.arquivados ? ` · ${n.arquivados} arquivado${n.arquivados === 1 ? "" : "s"}` : ""}</p></div></div></div>
<div class="card"><div class="ph"><div><h2>Novo link</h2><p>O destino pode mudar depois. O código, não: é o que já estará impresso ou na bio.</p></div></div>
<form method="post" action="/admin/links/salvar" class="lk-new">
<div><label>Destino</label><input class="ed" name="url" required maxlength="2000" placeholder="exemplo.com/sua-pagina"></div>
<div><label>Código (opcional)</label><input class="ed" name="code" maxlength="40" placeholder="sorteia um" pattern="[A-Za-z0-9][A-Za-z0-9_-]*"></div>
<div><label>Nome (só para você)</label><input class="ed" name="title" maxlength="120" placeholder="Promo de Natal"></div>
<div><button style="margin:0;height:34px;padding:0 16px">Criar</button></div></form>
<p class="hint" style="padding:0 20px 20px">Fica <b>${esc(origem)}/seu-codigo</b>. Cada abertura é contada uma vez — a prévia que o Instagram e o WhatsApp geram sozinhos não entra na conta.</p></div>
<div class="card"><div class="ph"><div><h2>${o.ver ? "Arquivados" : "Seus links"}</h2><p>${o.ver ? "Pararam de redirecionar. Os cliques continuam guardados." : "Clique em Copiar e cole onde a pessoa vai ver."}</p></div>
<a href="${o.ver ? "/admin/links" : "/admin/links?ver=arquivados"}">${o.ver ? "Ver ativos" : `Arquivados${n.arquivados ? ` (${n.arquivados})` : ""}`}</a></div>${tabela}</div>
<script>document.addEventListener("click",function(e){var b=e.target.closest("[data-copy]");if(!b)return;
navigator.clipboard.writeText(b.dataset.copy).then(function(){var t=b.textContent;b.textContent="Copiado";setTimeout(function(){b.textContent=t},1400)})})</script>`,
    who,
    env,
    { title: "Links" },
  );
}

export async function linksPost(env: Env, req: Request): Promise<Response> {
  const f = await req.formData();
  const code = String(f.get("code") ?? "").trim();
  const now = Date.now();

  if (code && f.get("arquivar")) {
    await archiveLink(env.DB, code, now);
    return to("/admin/links?ok=arquivado");
  }
  if (code && f.get("restaurar")) {
    await restoreLink(env.DB, code);
    return to("/admin/links?ok=reativado");
  }
  if (code && f.get("apagar")) {
    await deleteLink(env.DB, code);
    return to("/admin/links?ok=apagado&ver=arquivados");
  }
  if (code && f.get("editar")) {
    const r = await updateLink(env.DB, code, {
      url: String(f.get("url") ?? ""),
      title: String(f.get("title") ?? ""),
      folder: String(f.get("folder") ?? ""),
      now,
    });
    return to(r.ok ? "/admin/links?ok=salvo" : `/admin/links?ok=${encodeURIComponent(r.why)}&editar=${encodeURIComponent(code)}`);
  }
  const r = await createLink(env.DB, {
    code,
    url: String(f.get("url") ?? ""),
    title: String(f.get("title") ?? ""),
    folder: String(f.get("folder") ?? ""),
    now,
  });
  return to(r.ok ? "/admin/links?ok=criado" : `/admin/links?ok=${encodeURIComponent(r.why)}`);
}
