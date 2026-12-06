// Meu Perfil, no rodapé da barra lateral (a conta do Instagram conectada, claro / escuro, um link para a Ajuda, sair), e
// a Ajuda, acessada por ele (as dúvidas que aparecem ao rodar automações de DM no Instagram, uma ou duas linhas cada).

import { me, meAvatar, esc, page, type Role } from "./admin";
import type { Env } from "./setter";
import { icon } from "./theme";

export async function profilePage(env: Env, who: Role): Promise<Response> {
  const acct = await me(env);
  const account = acct?.username
    ? `<div class="acct">${meAvatar(acct)}<div><b>${esc(acct.name || acct.username)}</b><br><small>@${esc(acct.username)} · a conta do Instagram de onde o FewChat envia</small></div></div>`
    : `<div class="acct">${meAvatar(null)}<div><b>Nenhuma conta do Instagram conectada</b><br><small>Conecte uma para começar a receber DMs e comentários.</small></div></div>`;
  return page(
    "Profile",
    `<div class="card"><div class="ph"><div><h2>Conta do Instagram</h2></div>${who === "admin" ? `<a href="/auth/start">${acct?.username ? "Reconectar" : "Conectar Instagram"}</a>` : ""}</div>${account}</div>
<div class="card"><div class="ph"><div><h2>Aparência</h2><p>Salva neste navegador.</p></div></div>
<div class="seg" role="group" aria-label="Tema"><button type="button" data-theme-btn="" onclick="setTheme('')">Igual ao sistema</button><button type="button" data-theme-btn="light" onclick="setTheme('light')">Claro</button><button type="button" data-theme-btn="dark" onclick="setTheme('dark')">Escuro</button></div></div>
<div class="card"><div class="ph"><div><h2>Ajuda e sessão</h2><p>${who === "admin" ? "Você está logado como o dono." : "Você está logado com o acesso de revisor: só conversas de teste."}</p></div></div>
<a class="li" href="/admin/help" style="margin:0 -12px">${icon("help", 20, 1.8)}<div class="grow"><div class="t">Ajuda</div><div class="s">Dúvidas comuns sobre DMs e automações</div></div>${icon("chevron")}</a>
<a class="li" href="/logout" style="margin:0 -12px">${icon("logout", 20, 1.8)}<div class="grow"><div class="t">Sair</div></div></a></div>`,
    who,
    env,
  );
}

const HELP: [q: string, a: string][] = [
  [
    "Por que uma DM não foi enviada?",
    "O Instagram só deixa automações mandarem mensagem para alguém dentro de 24 horas da última mensagem, comentário ou toque em botão dessa pessoa. Depois disso a janela fica fechada até ela escrever de novo. Você ainda pode responder à mão pelo app do Instagram, que não tem esse limite.",
  ],
  [
    "Por que o número de Abertas parece baixo?",
    "Abertas conta confirmações de leitura, e o Instagram só manda essas confirmações de quem compartilha. Trate como um piso: pelo menos essa quantidade de gente abriu.",
  ],
  ["Por que não vejo meus botões no computador?", "O Instagram desenha botões e respostas rápidas só no app de celular. No instagram.com a mensagem aparece como texto simples. Teste as automações pelo celular."],
  [
    "Como testo uma automação sem mexer nas estatísticas dela?",
    "Abra a automação, aperte Testar e mande a DM com o código de 3 dígitos para a sua conta a partir de outra conta do Instagram. Isso roda a versão que está na sua tela, quantas vezes você quiser, numa cópia escondida.",
  ],
  [
    "O que os números da Home contam?",
    "Mensagens recebidas não inclui toques em botão. Alcance das automações é quantas pessoas receberam uma DM de automação, não quantas mensagens. Taxa de resposta é a fatia dessas pessoas que escreveu de volta depois. Taxa de cliques é a fatia que tocou em algum botão ou link. As setas comparam com o mesmo número de dias imediatamente anterior ao período.",
  ],
  ["Posso mandar DM para novos seguidores?", "Não pela API do Instagram: ela não tem evento de novo seguidor. Palavra-chave em comentário, resposta de story, palavra-chave em DM e mensagem de boas-vindas são os gatilhos que existem."],
  [
    "Um comentário não gerou DM. O que aconteceu?",
    "Cada pessoa recebe uma DM por automação, então um segundo comentário é ignorado. O Instagram também limita respostas privadas por hora: passando do limite elas esperam numa fila e saem conforme abre espaço. As falhas aparecem em Problemas de entrega, na Home.",
  ],
  ["Para onde foi o botão da IA?", "O closer de IA tem a própria página agora. Ligue ou desligue por lá, por conta, ou de dentro de qualquer conversa no Inbox para valer só naquela conversa."],
];

export async function helpPage(env: Env, who: Role): Promise<Response> {
  return page("Help", `<div class="card">${HELP.map(([q, a]) => `<div class="qa"><h3>${q}</h3><p>${a}</p></div>`).join("")}</div>`, who, env);
}
