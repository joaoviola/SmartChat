// O visual das listas do console: abas, cartões de número, tabela em colunas, botões e campos.
//
// Está num arquivo só porque duas seções usam (Links e Clientes) e porque as classes `.au-row` / `.au-cols`,
// que fazem a lista de automações, só existem dentro de `admin_flows.ts` — quem as usa noutra página leva uma
// tabela empilhada, sem colunas, que foi exatamente o que aconteceu aqui antes.
//
// `lk-` ficou do encurtador, que foi quem estreou o visual; o nome não quer dizer que seja só de links.
export const LISTA_CSS = `<style>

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
