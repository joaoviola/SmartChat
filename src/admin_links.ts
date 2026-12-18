// A seção Links: painel, a lista, a análise de cada link, os códigos QR, as campanhas e as pastas.
//
// O link curto mora na raiz do domínio (`chat.joberv.online/promo`), que é o que faz valer a pena ter o
// encurtador no próprio domínio em vez de um bitly: quem vê o endereço vê a sua marca, e o destino pode mudar
// depois de o cartão já estar impresso.
//
// Tudo que aparece aqui passa por `esc()`. O destino e o título vêm do dono, mas o país, a cidade e a origem vêm
// de quem clicou — ou seja, de fora — e por isso nunca entram no HTML sem escapar.
import { esc, page, type Role } from "./admin";
import type { Env } from "./setter";
import { barRow, CHART_JS, lineChart } from "./charts";
import { qrSvg } from "./qr";
import { icon } from "./theme";
import {
  archiveLink,
  clicksByDay,
  countLinks,
  createLink,
  deleteLink,
  groupTotals,
  linkByCode,
  listLinks,
  recentLinks,
  restoreLink,
  topBy,
  topLinks,
  updateLink,
  type Fatia,
  type ShortLinkRow,
} from "./shortlinks";

const to = (p: string) => new Response(null, { status: 303, headers: { Location: p } });

// "há 3 min", "há 2 dias": a data exata não ajuda a decidir nada, o tempo desde o último clique sim.
export function faz(ms: number | null, agora: number): string {
  if (!ms) return "—";
  const s = Math.max(0, Math.floor((agora - ms) / 1000));
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return `há ${d} dia${d === 1 ? "" : "s"}`;
}

const num = (n: number) => n.toLocaleString("pt-BR");
const DIA = 24 * 60 * 60 * 1000;

// O fuso do dono, que o navegador deixa no cookie: os dias do gráfico são os dele, não os do UTC.
const tzOf = (req: Request) => Number((req.headers.get("Cookie") ?? "").match(/(?:^|;\s*)tz=(-?\d{1,4})(?:;|$)/)?.[1] ?? 0) * 60_000;

type Aba = "painel" | "lista" | "stats" | "qr" | "campanhas" | "pastas";

const ABAS: [Aba, string, string][] = [
  ["painel", "Painel", "/admin/links"],
  ["lista", "Meus links", "/admin/links/lista"],
  ["stats", "Estatísticas", "/admin/links/stats"],
  ["qr", "Códigos QR", "/admin/links/qr"],
  ["campanhas", "Campanhas", "/admin/links/campanhas"],
  ["pastas", "Pastas", "/admin/links/pastas"],
];

const tabs = (ativa: Aba) =>
  `<nav class="lk-tabs">${ABAS.map(([k, label, href]) => `<a href="${href}"${k === ativa ? ' class="on" aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;

// O CSS da seção. Fica aqui, e não no theme, porque é só desta seção. As classes da lista de automações não
// servem: elas nem são carregadas nestas páginas, e foi por isso que a primeira versão desta tabela saiu
// empilhada em vez de em colunas.
const CSS = `<style>
.lk-tabs{display:flex;gap:4px;overflow-x:auto;margin:0 0 20px;padding-bottom:2px;-webkit-overflow-scrolling:touch}
.lk-tabs a{flex:none;padding:8px 14px;border-radius:999px;color:var(--mut);text-decoration:none;font-size:13px;font-weight:600;white-space:nowrap}
.lk-tabs a:hover{background:var(--hover);color:var(--ink)}
.lk-tabs a.on{background:var(--navon);color:var(--ink)}
.lk-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;align-items:start}
.lk-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:1px;background:var(--line);border-radius:12px;overflow:hidden;margin-bottom:16px}
.lk-kpi{background:var(--panel);padding:18px 20px}
.lk-kpi b{display:block;font-size:26px;line-height:32px;font-weight:650;letter-spacing:-.02em}
.lk-kpi span{display:block;color:var(--mut);font-size:12px;margin-top:2px}
.lk-tbl{display:grid;gap:1px;background:var(--line);border-top:1px solid var(--line)}
.lk-h,.lk-r{display:grid;gap:16px;align-items:center;background:var(--panel);padding:14px 20px}
.lk-h{color:var(--mut);font-size:12px;font-weight:600;padding-top:10px;padding-bottom:10px}
.lk-r:hover{background:var(--hover)}
.lk-code{font-weight:600;text-decoration:none;color:var(--ink);word-break:break-all}
.lk-code:hover{color:var(--pri)}
.lk-sub{color:var(--mut);font-size:12px;line-height:17px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lk-n{font-variant-numeric:tabular-nums;font-weight:600}
.lk-acts{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.lk-b{height:30px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--mut);font:600 12px/1 inherit;cursor:pointer;display:inline-flex;align-items:center;text-decoration:none}
.lk-b:hover{color:var(--ink);border-color:var(--mut)}
.lk-b.dan:hover{color:var(--red);border-color:var(--red)}
.lk-i{width:30px;height:30px;padding:0;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--mut);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.lk-i:hover{color:var(--pri);border-color:var(--pri)}
.lk-i.ok{color:var(--green);border-color:var(--green)}
.ed{height:38px;box-sizing:border-box;border:1px solid var(--line);border-radius:10px;background:var(--field);color:var(--ink);padding:0 12px;font:inherit;width:100%}
.ed:focus{outline:0;border-color:var(--pri);box-shadow:0 0 0 3px rgba(0,100,224,.18)}
.lk-new{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) minmax(0,1fr) auto;gap:12px;align-items:end;padding:0 20px 20px}
.lk-new label{display:block;font-size:12px;color:var(--mut);margin:0 0 6px;font-weight:600}
.lk-qr{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:16px;padding:0 20px 20px}
.lk-qr figure{margin:0;text-align:center;border:1px solid var(--line);border-radius:12px;padding:16px}
.lk-qr svg{width:100%;height:auto;max-width:150px}
.lk-qr figcaption{margin-top:10px;font-size:12px;word-break:break-all}
.lk-empty{color:var(--mut);font-size:13px;line-height:20px;padding:0 20px 20px}
@media (max-width:860px){
  .lk-new{grid-template-columns:1fr}
  .lk-h{display:none}
  .lk-r{grid-template-columns:minmax(0,1fr) auto!important;row-gap:8px}
  .lk-acts{grid-column:1/-1;justify-content:flex-start}
}
</style>`;

const COLS = "grid-template-columns:minmax(0,2fr) 76px 100px minmax(0,auto)";

// Os três de sempre: copiar o endereço, baixar o QR, ver os números. Ícone com `title` e `aria-label`, porque
// um botão só com desenho não diz nada a quem usa leitor de tela.
const ferramentas = (code: string, curto: string) => `<button class="lk-i" data-copy="https://${esc(curto)}" title="Copiar o link" aria-label="Copiar o link">${icon("copy", 16, 1.8)}</button>
<a class="lk-i" href="/admin/links/qr.svg?code=${encodeURIComponent(code)}" download="qr-${esc(code)}.svg" title="Baixar o código QR" aria-label="Baixar o código QR">${icon("qr", 16, 1.8)}</a>
<a class="lk-i" href="/admin/links/stats?code=${encodeURIComponent(code)}" title="Ver os cliques" aria-label="Ver os cliques">${icon("eye", 16, 1.8)}</a>`;

// Apagar não é arquivar. Arquivar desliga o link e guarda os números; apagar leva os dois, e é o que limpa um
// teste ou atende um pedido de exclusão. Os dois ficam na linha para não obrigar a arquivar antes de apagar.
const excluir = (l: ShortLinkRow) =>
  `<form method="post" action="/admin/links/salvar" style="margin:0"><input type="hidden" name="code" value="${esc(l.code)}"><button class="lk-b dan" name="apagar" value="1" onclick="return confirm('Apagar ${esc(l.code)} de vez?${l.clicks ? ` Os ${l.clicks} cliques dele vão junto.` : ""} O endereço deixa de funcionar para quem já o tem.')">Excluir</button></form>`;

function linha(l: ShortLinkRow, origem: string, agora: number, arquivado: boolean): string {
  const curto = `${origem}/${l.code}`;
  return `<div class="lk-r" style="${COLS}">
<div><a class="lk-code" href="/admin/links/stats?code=${encodeURIComponent(l.code)}">${esc(curto)}</a>
<div class="lk-sub" title="${esc(l.url)}">${l.title ? `${esc(l.title)} · ` : ""}${esc(l.url.replace(/^https?:\/\//, ""))}</div></div>
<div class="lk-n" title="${l.clicks} clique${l.clicks === 1 ? "" : "s"}">${num(l.clicks)}</div>
<div class="lk-sub" style="margin:0">${faz(l.last_click, agora)}</div>
<div class="lk-acts">${ferramentas(l.code, curto)}
${
  arquivado
    ? `<form method="post" action="/admin/links/salvar" style="margin:0"><input type="hidden" name="code" value="${esc(l.code)}"><button class="lk-b" name="restaurar" value="1">Reativar</button></form>`
    : `<a class="lk-b" href="/admin/links/lista?editar=${encodeURIComponent(l.code)}">Editar</a>
<form method="post" action="/admin/links/salvar" style="margin:0"><input type="hidden" name="code" value="${esc(l.code)}"><button class="lk-b" name="arquivar" value="1" onclick="return confirm('Arquivar? O link para de redirecionar, mas os cliques ficam guardados.')">Arquivar</button></form>`
}${excluir(l)}</div></div>`;
}

// O botão de copiar é só um ícone, então o "Copiado" aparece como um verde de um segundo e meio.
const COPY_JS = `<script>document.addEventListener("click",function(e){var b=e.target.closest("[data-copy]");if(!b)return;
navigator.clipboard.writeText(b.dataset.copy).then(function(){b.classList.add("ok");b.title="Copiado";setTimeout(function(){b.classList.remove("ok");b.title="Copiar o link"},1500)})})</script>`;

// Uma lista de barras (origem, país, aparelho...). Vazia, diz o porquê em vez de mostrar um quadro em branco.
function barras(titulo: string, p: string, fatias: Fatia[], total: number, vazio: string, rotulo: (k: string) => string = (k) => k): string {
  return `<div class="card"><div class="ph"><div><h2>${titulo}</h2><p>${p}</p></div></div>
${
  fatias.length
    ? `<div style="padding:0 20px 8px">${fatias.map((f) => barRow(rotulo(f.k), f.n, total ? f.n / total : 0)).join("")}</div>`
    : `<p class="lk-empty">${vazio}</p>`
}</div>`;
}

const ouDireto = (k: string) => k || "Direto";
const ouDesconhecido = (k: string) => k || "Desconhecido";

// ---------------------------------------------------------------------------------------------------- painel

export async function linksDashboard(env: Env, req: Request, who: Role): Promise<Response> {
  const origem = new URL(req.url).origin.replace(/^https?:\/\//, "");
  const agora = Date.now();
  const off = tzOf(req);
  const n = await countLinks(env.DB);
  const [dias, origens, paises, aparelhos, top, novos] = await Promise.all([
    clicksByDay(env.DB, { dias: 30, off, now: agora }),
    topBy(env.DB, "referer", { limite: 6 }),
    topBy(env.DB, "country", { limite: 6 }),
    topBy(env.DB, "device", { limite: 3 }),
    topLinks(env.DB, 5),
    recentLinks(env.DB, 5),
  ]);
  const noPeriodo = dias.reduce((a, d) => a + d.n, 0);
  const grafico = lineChart(
    [{ name: "Cliques", color: "var(--pri)", values: dias.map((d) => d.n), fill: true }],
    dias.map((d) => new Date(d.dia * DIA).toLocaleDateString("pt-BR", { month: "short", day: "numeric", timeZone: "UTC" })),
    { label: "Cliques por dia", empty: "Nenhum clique ainda nestes 30 dias." },
  );

  const mini = (titulo: string, p: string, linhas: ShortLinkRow[]) => `<div class="card"><div class="ph"><div><h2>${titulo}</h2><p>${p}</p></div><a href="/admin/links/lista">Ver todos</a></div>
${
  linhas.length
    ? `<div class="lk-tbl">${linhas
        .map(
          (l) => `<div class="lk-r" style="grid-template-columns:minmax(0,1fr) 60px auto">
<div><a class="lk-code" href="/admin/links/stats?code=${encodeURIComponent(l.code)}">${esc(`${origem}/${l.code}`)}</a>
<div class="lk-sub" title="${esc(l.url)}">${l.title ? `${esc(l.title)} · ` : ""}${esc(l.url.replace(/^https?:\/\//, ""))}</div></div>
<div class="lk-n" title="${l.clicks} clique${l.clicks === 1 ? "" : "s"}">${num(l.clicks)}</div>
<div class="lk-acts">${ferramentas(l.code, `${origem}/${l.code}`)}</div></div>`,
        )
        .join("")}</div>`
    : `<p class="lk-empty">Nenhum link ainda. <a href="/admin/links/lista">Crie o primeiro</a>: cole o destino e escolha o código que vai na sua bio.</p>`
}</div>`;

  return page(
    "Links",
    `${CSS}${tabs("painel")}
<div class="lk-kpis">
<div class="lk-kpi"><b>${num(n.cliques)}</b><span>cliques no total</span></div>
<div class="lk-kpi"><b>${num(noPeriodo)}</b><span>nos últimos 30 dias</span></div>
<div class="lk-kpi"><b>${num(n.ativos)}</b><span>link${n.ativos === 1 ? "" : "s"} ativo${n.ativos === 1 ? "" : "s"}</span></div>
<div class="lk-kpi"><b>${num(n.arquivados)}</b><span>arquivado${n.arquivados === 1 ? "" : "s"}</span></div>
</div>
<div class="card"><div class="ph"><div><h2>Cliques nos últimos 30 dias</h2><p>Dias do seu fuso. A prévia que o Instagram e o WhatsApp geram sozinhos não entra na conta.</p></div>
<a href="/admin/links.csv" download>Baixar CSV</a></div><div style="padding:0 20px 20px;display:flex">${grafico}</div></div>
<div class="lk-grid">
${barras("Origens de tráfego", "De onde a pessoa veio. No app do Instagram não vem origem: esses aparecem como Direto.", origens, n.cliques, "Nenhum clique ainda.", ouDireto)}
${barras("Países", "Pelo endereço de rede de quem abriu.", paises, n.cliques, "Nenhum clique ainda.", ouDesconhecido)}
${barras("Aparelhos", "Celular, tablet ou computador.", aparelhos, n.cliques, "Nenhum clique ainda.", ouDesconhecido)}
</div>
<div class="lk-grid" style="margin-top:16px">
${mini("Links com mais cliques", "Os cinco que mais trabalham para você.", top)}
${mini("Links recentes", "Os cinco últimos que você criou.", novos)}
</div>${COPY_JS}${CHART_JS}`,
    who,
    env,
    { title: "Links" },
  );
}

// ------------------------------------------------------------------------------------------------- meus links

const AVISOS: Record<string, string> = {
  criado: "Link criado. Já funciona.",
  salvo: "Destino atualizado. Quem abrir o mesmo link curto já vai para o novo endereço.",
  arquivado: "Arquivado. Parou de redirecionar e está em Arquivados.",
  reativado: "Reativado.",
  apagado: "Apagado, com os cliques dele.",
};

const aviso = (ok: string | null) => (ok ? `<div class="card"><p class="hint" style="padding:16px 20px;margin:0">${AVISOS[ok] ?? esc(ok)}</p></div>` : "");

export async function linksList(env: Env, req: Request, who: Role, o: { ok: string | null; editar: string | null; ver: boolean }): Promise<Response> {
  const origem = new URL(req.url).origin.replace(/^https?:\/\//, "");
  const agora = Date.now();
  const n = await countLinks(env.DB);
  const linhas = await listLinks(env.DB, o.ver);

  const edicao = (l: ShortLinkRow) => `<form method="post" action="/admin/links/salvar" class="lk-r" style="grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) minmax(0,1fr) auto">
<input type="hidden" name="code" value="${esc(l.code)}">
<div><div style="font-weight:600">${esc(`${origem}/${l.code}`)}</div><div class="lk-sub">o código não muda</div></div>
<input class="ed" name="url" value="${esc(l.url)}" maxlength="2000" placeholder="https://..." aria-label="Destino">
<input class="ed" name="title" value="${esc(l.title ?? "")}" maxlength="120" placeholder="Nome" aria-label="Nome">
<div class="lk-acts"><button name="editar" value="1" style="margin:0;height:34px;padding:0 16px">Salvar</button>
<a class="lk-b" href="/admin/links/lista">Cancelar</a></div>
<div style="grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
<input class="ed" name="campaign" value="${esc(l.campaign ?? "")}" maxlength="60" placeholder="Campanha" aria-label="Campanha">
<input class="ed" name="folder" value="${esc(l.folder ?? "")}" maxlength="60" placeholder="Pasta" aria-label="Pasta"></div></form>`;

  const tabela = linhas.length
    ? `<div class="lk-tbl"><div class="lk-h" style="${COLS}"><div>Link curto</div><div>Cliques</div><div>Último</div><div></div></div>
${linhas.map((l) => (l.code === o.editar && !o.ver ? edicao(l) : linha(l, origem, agora, o.ver))).join("")}</div>`
    : `<p class="lk-empty">${o.ver ? "Nada arquivado." : "Nenhum link ainda. Crie o primeiro aí em cima."}</p>`;

  return page(
    "Links",
    `${CSS}${tabs("lista")}${aviso(o.ok)}
<div class="card"><div class="ph"><div><h2>Novo link</h2><p>O destino pode mudar depois. O código, não: é o que já estará impresso ou na bio.</p></div></div>
<form method="post" action="/admin/links/salvar" class="lk-new">
<div><label>Destino</label><input class="ed" name="url" required maxlength="2000" placeholder="exemplo.com/sua-pagina"></div>
<div><label>Código (opcional)</label><input class="ed" name="code" maxlength="40" placeholder="sorteia um" pattern="[A-Za-z0-9][A-Za-z0-9_-]*"></div>
<div><label>Nome (só para você)</label><input class="ed" name="title" maxlength="120" placeholder="Promo de Natal"></div>
<div><button style="margin:0;height:38px;padding:0 20px">Criar</button></div>
<div style="grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
<div><label>Campanha (opcional)</label><input class="ed" name="campaign" maxlength="60" placeholder="Lançamento de janeiro"></div>
<div><label>Pasta (opcional)</label><input class="ed" name="folder" maxlength="60" placeholder="Clientes"></div></div></form>
<p class="lk-empty">Fica <b>${esc(origem)}/seu-codigo</b>.</p></div>
<div class="card"><div class="ph"><div><h2>${o.ver ? "Arquivados" : "Seus links"}</h2><p>${
      o.ver ? "Pararam de redirecionar. Os cliques continuam guardados." : "Clique em Copiar e cole onde a pessoa vai ver."
    }</p></div>
<a href="${o.ver ? "/admin/links/lista" : "/admin/links/lista?ver=arquivados"}">${o.ver ? "Ver ativos" : `Arquivados${n.arquivados ? ` (${n.arquivados})` : ""}`}</a></div>${tabela}</div>${COPY_JS}`,
    who,
    env,
    { title: "Links" },
  );
}

// ----------------------------------------------------------------------------------------------- estatísticas

export async function linksStats(env: Env, req: Request, who: Role, code: string | null): Promise<Response> {
  const origem = new URL(req.url).origin.replace(/^https?:\/\//, "");
  const agora = Date.now();
  const off = tzOf(req);
  const link = code ? await linkByCode(env.DB, code) : null;
  if (code && !link) return to("/admin/links/stats");
  const alvo = link ? { code: link.code } : {};

  const [dias, origens, paises, cidades, aparelhos, navegadores, sistemas, n, todos] = await Promise.all([
    clicksByDay(env.DB, { dias: 30, off, now: agora, ...alvo }),
    topBy(env.DB, "referer", { limite: 8, ...alvo }),
    topBy(env.DB, "country", { limite: 8, ...alvo }),
    topBy(env.DB, "city", { limite: 8, ...alvo }),
    topBy(env.DB, "device", { limite: 3, ...alvo }),
    topBy(env.DB, "browser", { limite: 8, ...alvo }),
    topBy(env.DB, "os", { limite: 6, ...alvo }),
    countLinks(env.DB),
    listLinks(env.DB),
  ]);
  const total = link ? (todos.find((l) => l.code === link.code)?.clicks ?? 0) : n.cliques;
  const noPeriodo = dias.reduce((a, d) => a + d.n, 0);
  const grafico = lineChart(
    [{ name: "Cliques", color: "var(--pri)", values: dias.map((d) => d.n), fill: true }],
    dias.map((d) => new Date(d.dia * DIA).toLocaleDateString("pt-BR", { month: "short", day: "numeric", timeZone: "UTC" })),
    { label: "Cliques por dia", empty: "Nenhum clique nestes 30 dias." },
  );
  const csv = link ? `/admin/links.csv?code=${encodeURIComponent(link.code)}` : "/admin/links.csv";

  const escolher = `<form method="get" action="/admin/links/stats" style="display:flex;gap:10px;align-items:center;padding:0 20px 20px">
<select class="ed" name="code" style="max-width:420px" onchange="this.form.submit()">
<option value=""${link ? "" : " selected"}>Todos os links</option>
${todos.map((l) => `<option value="${esc(l.code)}"${link?.code === l.code ? " selected" : ""}>${esc(`${origem}/${l.code}`)}${l.title ? ` — ${esc(l.title)}` : ""}</option>`).join("")}
</select><noscript><button style="margin:0;height:38px">Ver</button></noscript></form>`;

  return page(
    "Links",
    `${CSS}${tabs("stats")}
<div class="card"><div class="ph"><div><h2>${link ? esc(`${origem}/${link.code}`) : "Todos os links"}</h2>
<p>${link ? `${link.title ? `${esc(link.title)} · ` : ""}${esc(link.url)}` : "A soma de tudo que você encurtou."}</p></div>
<a href="${csv}" download>Baixar CSV</a></div>${escolher}</div>
<div class="lk-kpis">
<div class="lk-kpi"><b>${num(total)}</b><span>cliques no total</span></div>
<div class="lk-kpi"><b>${num(noPeriodo)}</b><span>nos últimos 30 dias</span></div>
<div class="lk-kpi"><b>${num(paises.filter((p) => p.k).length)}</b><span>países</span></div>
<div class="lk-kpi"><b>${num(cidades.filter((c) => c.k).length)}</b><span>cidades</span></div>
</div>
<div class="card"><div class="ph"><div><h2>Cliques por dia</h2><p>Últimos 30 dias, no seu fuso.</p></div></div>
<div style="padding:0 20px 20px;display:flex">${grafico}</div></div>
<div class="lk-grid">
${barras("Origens de tráfego", "No app do Instagram não vem origem: esses aparecem como Direto.", origens, total, "Nenhum clique ainda.", ouDireto)}
${barras("Países", "Pelo endereço de rede de quem abriu.", paises, total, "Nenhum clique ainda.", ouDesconhecido)}
${barras("Cidades", "Quando o Cloudflare consegue dizer.", cidades, total, "Nenhum clique ainda.", ouDesconhecido)}
${barras("Aparelhos", "Celular, tablet ou computador.", aparelhos, total, "Nenhum clique ainda.", ouDesconhecido)}
${barras("Navegadores", "O app de onde o link foi aberto conta como navegador.", navegadores, total, "Nenhum clique ainda.", ouDesconhecido)}
${barras("Sistemas", "iOS, Android, Windows...", sistemas, total, "Nenhum clique ainda.", ouDesconhecido)}
</div>${CHART_JS}`,
    who,
    env,
    { title: "Estatísticas" },
  );
}

// ---------------------------------------------------------------------------------------------------------- QR

export async function linksQr(env: Env, req: Request, who: Role): Promise<Response> {
  const origem = new URL(req.url).origin.replace(/^https?:\/\//, "");
  const linhas = await listLinks(env.DB);
  return page(
    "Links",
    `${CSS}${tabs("qr")}
<div class="card"><div class="ph"><div><h2>Códigos QR</h2><p>Um por link ativo. Clique para baixar e levar para o cartaz, o cartão ou a etiqueta.</p></div></div>
${
  linhas.length
    ? `<div class="lk-qr">${linhas
        .map(
          (l) => `<figure><a href="/admin/links/qr.svg?code=${encodeURIComponent(l.code)}" download="qr-${esc(l.code)}.svg" title="Baixar">${qrSvg(`https://${origem}/${l.code}`)}</a>
<figcaption><b>${esc(l.code)}</b>${l.title ? `<div class="lk-sub" style="white-space:normal">${esc(l.title)}</div>` : ""}</figcaption></figure>`,
        )
        .join("")}</div>`
    : `<p class="lk-empty">Nenhum link ativo ainda. <a href="/admin/links/lista">Crie um</a> e o código QR aparece aqui.</p>`
}
<p class="lk-empty">O arquivo é um SVG: cresce para qualquer tamanho sem borrar, do story ao outdoor. O QR aponta para o link curto, então trocar o destino não obriga a imprimir de novo.</p></div>`,
    who,
    env,
    { title: "Códigos QR" },
  );
}

// --------------------------------------------------------------------------------------- campanhas e pastas

async function grupoPage(env: Env, req: Request, who: Role, campo: "campaign" | "folder"): Promise<Response> {
  const origem = new URL(req.url).origin.replace(/^https?:\/\//, "");
  const agora = Date.now();
  const q = new URL(req.url).searchParams.get("g");
  const grupos = await groupTotals(env.DB, campo);
  const aba: Aba = campo === "campaign" ? "campanhas" : "pastas";
  const nome = campo === "campaign" ? "campanha" : "pasta";
  const linhas = q === null ? [] : await listLinks(env.DB, false, campo === "campaign" ? { campaign: q } : { folder: q });

  const lista = `<div class="lk-tbl"><div class="lk-h" style="grid-template-columns:minmax(0,1fr) 90px 110px">
<div>${campo === "campaign" ? "Campanha" : "Pasta"}</div><div>Links</div><div>Cliques</div></div>
${grupos
  .map(
    (g) => `<div class="lk-r" style="grid-template-columns:minmax(0,1fr) 90px 110px">
<div><a class="lk-code" href="/admin/links/${aba}?g=${encodeURIComponent(g.k)}">${esc(g.k || `Sem ${nome}`)}</a></div>
<div class="lk-n">${num(g.links)}</div><div class="lk-n">${num(g.n)}</div></div>`,
  )
  .join("")}</div>`;

  return page(
    "Links",
    `${CSS}${tabs(aba)}
<div class="card"><div class="ph"><div><h2>${campo === "campaign" ? "Campanhas" : "Pastas"}</h2>
<p>${
      campo === "campaign"
        ? "Agrupe os links de um mesmo lançamento e veja o total que cada um rendeu."
        : "Organize os links por cliente, por produto, como quiser."
    }</p></div></div>
${grupos.length ? lista : `<p class="lk-empty">Nenhuma ${nome} ainda. Preencha o campo <b>${campo === "campaign" ? "Campanha" : "Pasta"}</b> ao criar ou editar um link.</p>`}</div>
${
  q !== null
    ? `<div class="card"><div class="ph"><div><h2>${esc(q || `Sem ${nome}`)}</h2><p>${linhas.length} link${linhas.length === 1 ? "" : "s"}.</p></div><a href="/admin/links/${aba}">Ver todas</a></div>
<div class="lk-tbl"><div class="lk-h" style="${COLS}"><div>Link curto</div><div>Cliques</div><div>Último</div><div></div></div>
${linhas.map((l) => linha(l, origem, agora, false)).join("")}</div></div>`
    : ""
}${COPY_JS}`,
    who,
    env,
    { title: campo === "campaign" ? "Campanhas" : "Pastas" },
  );
}

export const linksCampaigns = (env: Env, req: Request, who: Role) => grupoPage(env, req, who, "campaign");
export const linksFolders = (env: Env, req: Request, who: Role) => grupoPage(env, req, who, "folder");

// ------------------------------------------------------------------------------------------------------ POSTs

export async function linksPost(env: Env, req: Request): Promise<Response> {
  const f = await req.formData();
  const code = String(f.get("code") ?? "").trim();
  const now = Date.now();
  const campos = {
    url: String(f.get("url") ?? ""),
    title: String(f.get("title") ?? ""),
    folder: String(f.get("folder") ?? ""),
    campaign: String(f.get("campaign") ?? ""),
    now,
  };

  if (code && f.get("arquivar")) {
    await archiveLink(env.DB, code, now);
    return to("/admin/links/lista?ok=arquivado");
  }
  if (code && f.get("restaurar")) {
    await restoreLink(env.DB, code);
    return to("/admin/links/lista?ok=reativado");
  }
  if (code && f.get("apagar")) {
    await deleteLink(env.DB, code);
    return to("/admin/links/lista?ok=apagado&ver=arquivados");
  }
  if (code && f.get("editar")) {
    const r = await updateLink(env.DB, code, campos);
    return to(r.ok ? "/admin/links/lista?ok=salvo" : `/admin/links/lista?ok=${encodeURIComponent(r.why)}&editar=${encodeURIComponent(code)}`);
  }
  const r = await createLink(env.DB, { code, ...campos });
  return to(r.ok ? "/admin/links/lista?ok=criado" : `/admin/links/lista?ok=${encodeURIComponent(r.why)}`);
}
