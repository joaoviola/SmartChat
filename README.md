# 💬 SmartChat

**Automação de DM do Instagram que é sua.** Alguém comenta uma palavra-chave no seu reel e recebe sua DM com o link em cerca de um segundo. Respostas de story, palavras-chave em DM, um construtor visual de fluxos, uma caixa de entrada ao vivo e seus números — tudo incluído.

Roda na **sua** conta Cloudflare, pela API oficial do Instagram. Seus contatos e conversas ficam no seu banco de dados, e não há cobrança por contato. Se você já usou Manychat, vai se achar aqui.

Baseado no [FewChat](https://github.com/jasonc00person/fewchat), de **[Jason Cooperson](https://github.com/jasonc00person)**.
Adaptado e ampliado por **[João Viola](https://www.instagram.com/jviola.oficial/)**.

> [!NOTE]
> **Rodar custa US$ 5 por mês.** O software é gratuito, e instalar e testar também, mas o uso real exige o plano Workers Paid da Cloudflare.

---

## Deploy na Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/joaoviola/SmartChat)

O botão cria o Worker, o banco D1 e a fila na sua conta, e abre o formulário da própria Cloudflare para você colar as chaves. **As chaves são digitadas no painel da Cloudflare, nunca no repositório e nunca no chat de um agente** — viram secrets criptografados do Worker, que ninguém lê de volta.

> [!IMPORTANT]
> O botão sozinho **não termina a instalação**. Este projeto monta `wrangler.jsonc` e `src/brand.ts` a partir de `templates/` com as suas respostas, e esses arquivos não estão no repositório de propósito (é onde ficam o seu @ do Instagram, o id do seu banco e o seu endereço). Depois do botão você ainda roda `npm run setup` uma vez.

### Deploy automático com um agente

Funciona com Claude Code, Cursor, Codex ou qualquer agente que rode comandos no seu computador. Clone, abra a pasta com o agente e mande:

```
Leia SETUP.md e instale este projeto na minha conta da Cloudflare.
Meu Instagram é @SEU_HANDLE, meu negócio é NOME, meu email é EMAIL.
Não me peça segredos no chat: quando precisar do App secret da Meta,
me diga em que linha do .env eu devo colar.
```

O agente lê [`SETUP.md`](SETUP.md), que é o runbook escrito para ele: cria os recursos na Cloudflare, sobe o Worker, guia os cliques do app da Meta e confere tudo com `npm run check`.

### Instalação manual

```bash
git clone https://github.com/joaoviola/SmartChat.git
cd SmartChat
npm install
npm run setup -- --handle=SEU_HANDLE --business="NOME" --email=EMAIL
```

---

## O que o sistema faz

### Automações

Construtor visual de fluxos, com nós que você liga arrastando:

| Nó | Para quê |
|---|---|
| **Enviar Mensagem** | texto, botões e respostas rápidas |
| **Imagem ou Carrossel** | uma imagem, ou até 10 cartões que a pessoa desliza |
| **Atraso Inteligente** | espera e continua |
| **Condição** | divide por etiqueta, estágio, palavra-chave ou se a pessoa te segue |
| **Ações** | etiqueta, estágio, pausa, repasse para a IA, disparar outra automação |
| **Pedir contato** | nome, telefone e e-mail pela própria conversa |
| **Sorteio** | teste A/B |

**Gatilhos:** comentário em post ou reel, DM com palavra-chave, resposta de story, menção em story, e mensagem de boas-vindas.

**Imagens e carrossel.** Cada cartão aceita um arquivo enviado (até 5 MB, guardado no seu R2) ou o endereço de uma imagem hospedada. Uma imagem sozinha sai como imagem simples, sem destino de clique. Dois ou mais cartões viram carrossel em 1:1, o formato do feed do Instagram.

**Captura de contato.** A DM do Instagram não tem formulário — a Meta não renderiza HTML ali. Então o nó pergunta e a pessoa responde na própria conversa:

```
bot:     antes de continuar, como posso te chamar?
pessoa:  João
bot:     e qual seu WhatsApp? manda com o código do país
pessoa:  923 000 000      → guarda +244923000000
```

O telefone é normalizado para E.164 com Angola (+244) como padrão, aceitando o que as pessoas realmente escrevem: com espaço, traço, parêntese, `00244` na frente ou só os nove dígitos. Número de outro país passa se vier com o código. **E-mail é opcional** — deixe a pergunta vazia e ele nem é pedido.

Duas decisões que evitam o pior caso: errando duas vezes o fluxo **segue sem o dado** em vez de insistir (insistir é o que faz a pessoa bloquear), e a resposta é consumida **antes** da busca por palavra-chave (senão uma resposta que por acaso fosse um gatilho perderia o contato).

O nó tem duas saídas, **Capturado** e **Desistiu**, e exporta um **CSV por automação** — com BOM, ponto e vírgula e CRLF, que é o que o Excel em português abre sem assistente de importação.

**Vários links nomeados.** Cadastre quantos quiser nas Configurações e use `{{LINK:nome}}` em qualquer mensagem, botão ou resposta da IA. O editor mostra um botão de inserir para cada um.

### Caixa de entrada

Ao vivo por WebSocket, com busca e filtros, conversa completa com mídia, contagem regressiva da janela de 24 horas, resposta à mão, reação, responder-a, pausar/retomar, etiquetas e um interruptor de IA por conversa.

### Números

Mensagens recebidas, pessoas que escreveram, novos contatos, alcance das automações, taxa de resposta e taxa de cliques — cada um comparado com o período anterior. Mensagens por dia, o que as pessoas fizeram com suas DMs de automação, melhores automações e execuções por gatilho.

### A IA (opcional, desligada por padrão)

Responde DMs na sua voz, com Claude, seguindo um roteiro que **você escreve pelo painel** — sem abrir arquivo nenhum.

- **Treinar a IA** (`IA → Treinar a IA`): 28 perguntas em português sobre o que você vende, preço, quem compra e como você escreve. As respostas montam o roteiro na hora do envio.
- **Base de conhecimento** (`IA → Base de conhecimento`): textos colados, arquivos `.txt`/`.md`/`.html` ou páginas do seu site buscadas pela URL. A IA consulta isso para responder dúvidas.
- **Aprende sozinha:** quando a IA te repassa uma pergunta e você responde à mão, ela guarda sua resposta e usa com todo mundo depois.
- **Aviso de IA:** a primeira resposta automática de cada conversa pode avisar que há um assistente de IA. Liga e desliga na página da IA.

A IA só liga quando as 28 respostas estiverem preenchidas e houver uma `ANTHROPIC_API_KEY`.

### Sua marca

Nome e logo configuráveis nas Configurações — por emoji, URL ou upload de arquivo. Vale para a barra lateral, a tela de login, o favicon e o ícone do app.

**Instalável como app** no celular: abra o endereço no navegador e use "Adicionar à Tela de Início" (iPhone) ou "Instalar app" (Android).

---

## Dentro das regras da Meta

O sistema respeita os limites da plataforma por construção, não por disciplina de quem usa:

- **Janela de 24 horas.** Nenhuma mensagem automática sai fora dela. Os follow-ups param de ser escritos 20h após a última mensagem da pessoa, com margem deliberada.
- **Resposta privada a comentário:** uma por comentário, dentro da janela de 7 dias, com expiração automática.
- **Limites de requisição:** 750 respostas privadas por hora com folga, e um sistema de espera compartilhado que congela o orçamento afetado ao primeiro sinal de bloqueio, dobrando o tempo enquanto insistir.
- **Uma DM por pessoa por automação.** Segundo comentário da mesma pessoa é ignorado.
- **Resposta em até 30 segundos** no piloto automático, que é o que a política de mensagens da Meta espera.
- **Só APIs oficiais.** Nada de automação de navegador ou API não documentada.
- **Captura com consentimento.** A política de privacidade declara a coleta de nome, telefone e e-mail, para que serve, por quanto tempo fica e como sair (responder PARAR). Pergunta sem resposta além da janela de 24h expira sozinha.

---

## Comandos

```bash
npm run setup       # o instalador: pode rodar de novo quando quiser
npm run check       # olha a instalação no ar e diz o que funciona
npm run update      # traz a versão nova
npm run preview     # o console em localhost:8791 com dados de exemplo
npm test            # a suíte de testes
npm run typecheck
npm run deploy
npx wrangler tail   # logs ao vivo
```

---

## O que você precisa

- **Conta profissional do Instagram** (Business ou Creator) — grátis, trocar leva um minuto no app
- **Conta no Facebook**, para o site de desenvolvedores da Meta
- **Conta Cloudflare** — criada durante a instalação se você não tiver
- **Node.js 22 ou mais novo**

---

## Créditos

O código original é o **[FewChat](https://github.com/jasonc00person/fewchat)**, de **[Jason Cooperson](https://github.com/jasonc00person)**, publicado sob licença MIT. Toda a arquitetura de base é dele: o Worker na Cloudflare, o construtor visual de fluxos, o runtime das automações, a caixa de entrada ao vivo, o tratamento dos limites da Meta e o instalador.

Este repositório é uma adaptação mantida por **[João Viola](https://www.instagram.com/jviola.oficial/)**, com o seguinte acrescentado sobre o original:

**Português do Brasil**
- Console, páginas públicas e textos de DM traduzidos por inteiro
- Roteiro da IA traduzido — o idioma do prompt decide o idioma das respostas
- O funil de estágios acompanha a nova redação

**Treinar a IA pelo painel**
- As 28 perguntas do roteiro viram um formulário no console, em português e com exemplos de negócio em geral
- Ninguém precisa abrir arquivo `.ts` para configurar a IA
- Base de conhecimento com texto colado, arquivo (`.txt`/`.md`/`.html`) e páginas do site buscadas pela URL

**Captura de contato para SMS**
- Nó que pede nome, telefone e e-mail pela conversa, com validação angolana (+244)
- Exportação em CSV por automação, pronta para carregar numa ferramenta de envio
- Políticas de privacidade e termos atualizadas para declarar a coleta

**Imagens e carrossel nas automações**
- Nó de imagem com upload (5 MB, guardado no R2) ou endereço colado
- Carrossel de até 10 cartões em 1:1, o formato do feed do Instagram
- Prévia no canvas que desliza como o usuário final vê

**Vários links nomeados**
- `{{LINK:nome}}` em qualquer mensagem, botão ou resposta da IA, além do link principal
- Botão de inserir no editor para cada link cadastrado

**Marca própria e instalação como app**
- Nome e logo configuráveis por emoji, URL ou upload
- Manifesto e service worker para instalar na tela inicial do celular

**Outros ajustes**
- Aviso de IA (`disclose_ai`) como configuração em runtime, com interruptor no painel
- Cache de verificação de "te segue" (só positivos, 6 h) para poupar o orçamento de requisições do app
- Login com Instagram no celular quando há Unified login
- Suporte a domínio próprio no instalador

## Licença

MIT, como o original. Veja [LICENSE](LICENSE).
