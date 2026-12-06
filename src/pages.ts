// Páginas públicas que a Meta exige antes de o app entrar em Live (política de privacidade, termos, instruções de
// exclusão de dados).
import { BUSINESS, CONTACT_EMAIL, IG_HANDLE, SITE } from "./brand";
import { FAVICON } from "./theme";

const PRIVACY = `<h1>Política de Privacidade</h1>
<p>Última atualização: 28 de outubro de 2026.</p>
<p>Este app é operado por ${BUSINESS} (${SITE}) para gerenciar mensagens diretas e comentários do Instagram da conta @${IG_HANDLE}. Não é oferecido a outras empresas ou pessoas.</p>
<h2>O que coletamos</h2>
<p>Quando você envia uma mensagem direta para @${IG_HANDLE}, ou comenta em um de seus posts, reels ou vídeos ao vivo, recebemos o texto da mensagem ou do comentário, seu ID de usuário atribuído pelo Instagram e seu nome de usuário e nome públicos, através da API oficial do Instagram.</p>
<h2>Como usamos</h2>
<p>Apenas para ler e responder suas mensagens, e para enviar o material que você pediu quando seu comentário inclui uma palavra-chave que a conta divulgou (por exemplo "Comente IA e eu te mando o guia"). As respostas podem ser redigidas por um modelo de IA (o Claude, da Anthropic), e uma pessoa pode revisá-las antes do envio. Não vendemos seus dados, não os usamos para publicidade e não os compartilhamos com ninguém.</p>
<h2>Retenção</h2>
<p>O histórico da conversa é mantido pelo tempo necessário para dar continuidade à conversa, e é excluído quando solicitado.</p>
<h2>Contato</h2>
<p>${CONTACT_EMAIL}</p>`;

const DELETION = `<h1>Exclusão de Dados</h1>
<p>Para excluir tudo o que este app guardou sobre você (suas mensagens, nome de usuário e ID), envie um email para ${CONTACT_EMAIL} de qualquer endereço, ou mande a DM "apagar meus dados" (ou "delete my data") para @${IG_HANDLE}, incluindo seu nome de usuário do Instagram. Excluímos dentro de 7 dias e confirmamos por resposta.</p>`;

const TERMS = `<h1>Termos de Uso</h1>
<p>Última atualização: 28 de outubro de 2026.</p>
<p>O FewChat é uma ferramenta interna operada por ${BUSINESS} (${SITE}) para a conta do Instagram @${IG_HANDLE}. Não é oferecida a outras empresas ou pessoas, e não há nada para se cadastrar.</p>
<p>Se você mandar mensagem ou comentar em @${IG_HANDLE}, pode receber respostas escritas ou redigidas com ajuda de IA e revisadas por uma pessoa. As respostas são informativas e não constituem orientação profissional, financeira ou jurídica. Você pode parar a qualquer momento simplesmente não respondendo, ou pedir para falar com uma pessoa dizendo isso.</p>
<p>Seus dados são tratados conforme nossa <a href="/privacy">Política de Privacidade</a>. Para solicitar a exclusão, veja <a href="/data-deletion">Exclusão de Dados</a>.</p>
<p>Dúvidas: ${CONTACT_EMAIL}</p>`;

const PAGES: Record<string, [string, string]> = {
  "/privacy": ["Política de Privacidade", PRIVACY],
  "/terms": ["Termos de Uso", TERMS],
  "/data-deletion": ["Exclusão de Dados", DELETION],
};

export function legalPage(path: string): Response {
  const [title, body] = PAGES[path] ?? PAGES["/privacy"];
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>${FAVICON}
<style>body{margin:0;background:#fff;color:#1b1b1b;font:16px/1.6 system-ui,sans-serif}main{max-width:680px;margin:0 auto;padding:24px 16px}</style>
</head><body><main>${body}</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
