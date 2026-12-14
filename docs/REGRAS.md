# HDeck · Livro de regras de negócio

> Fonte única do que o HDeck **faz**. O prompt-mestre (`estrutura/prompt-hdeck-v2.md`) diz **como** construir.
> Na fundação, este arquivo é copiado para `docs/REGRAS.md`, e a partir daí só aquele vale.

## Como usar este arquivo

- Cada regra tem um código **RN-xxx** que nunca muda nem é reaproveitado. Regra que deixa de valer fica marcada **[revogada em AAAA-MM-DD, motivo]**, sem ser apagada.
- Toda regra ativa tem pelo menos um teste que cita o código (`// RN-012` ou no nome do teste). `pnpm regras` confere isso no CI.
- Regra nova ou alterada pela dona entra aqui **no mesmo commit** do código, com a origem.
- Em conflito sobre comportamento, vale este arquivo; em conflito sobre segurança, vale a Seção 0 do prompt-mestre.
- Valores entre parênteses são os **padrões**; os ajustáveis aparecem nas Configurações.
- Origem: **D** = pedido da dona · **R** = observado na referência (IdleDeck) e adotado · **P** = decisão de projeto (revisável pela dona).
- `pnpm regras` confere o **vínculo**: a RN aparece no nome de um teste (`it`/`test`); citação em comentário não conta. Se o teste prova mesmo a regra é coisa da revisão das asserções. O relatório (`docs/rastreio.md`) mostra arquivo, linha e nome de cada teste.

## O que entra neste livro

1. **Regras gerais do aplicativo** (seções 1 a 6 e 8 a 16): valem para qualquer jogo.
2. **Integração com jogos:** a regra geral fica aqui (RN-012, RN-013, RN-034, RN-062, RN-064, RN-124); o que é de cada jogo (domínios, conexão principal, limite de contas, "dá bônus por live", canvas) mora no catálogo `src/shared/dados/jogos.json`, e onde cada jogo mostra os sorteios das lives (RN-103) em `src/shared/dados/sorteios-jogos.json`, validados no carregamento.
3. **Integração com a Twitch e a Kick** (seção 7): a regra fica aqui; seletores, endereços e o formato da preferência de qualidade de cada player moram em `src/shared/dados/lives-seletores.json`, validado no carregamento.
4. **Decisões técnicas** (como algo é feito) ficam nos ADRs em `docs/decisoes/`, não aqui.

## Glossário

**Conta:** uma página de um jogo com sessão própria. **Grupo:** conjunto ordenado de contas. **Ligada:** carregada na memória. **Ativa:** a última conta em que o usuário clicou. **Visível:** aparece em algum espaço da tela. **Foto:** captura da conta mostrada no lugar dela. **Live:** página de um canal da Twitch ou da Kick ligada a uma conta. **Jogo do catálogo:** jogo com ajustes conhecidos em `dados/jogos.json`.

---

## 1. Princípios

- **RN-001** O HDeck não joga pelo usuário: não clica, não digita, não usa macro, não resolve captcha ou verificação humana, não envia formulários. As únicas exceções são o botão de resgatar bônus das lives da Twitch (RN-090) e o sorteio automático das lives (RN-103): o clique no cartão do sorteio no jogo, o botão "Seguir" do canal do sorteio (quando a conta ainda não segue) e a mensagem "!sorteio" no chat da live, só nas contas com a opção ligada. (D/R; alterada D 2026-12-03 e 2026-12-04)
- **RN-002** O HDeck não usa VPN. **Proxy só por grupo** (RN-190): sem proxy no grupo, as contas e lives dele saem pelo IP do usuário; com proxy, só pelo proxy (RN-191). Ele não se faz passar por outro navegador, com uma única exceção: o login do Google numa janela do Electron (RN-154). Identidade apresentada às páginas:
  - **contas** (motor WebView2): o Microsoft Edge comum da mesma versão (user agent com `Edg/`), sem a marca "Microsoft Edge WebView2" nas client hints;
  - **lives e janelas do Electron**: o Chrome da mesma versão, sem os tokens `Electron/…` e `HDeck/…` no user agent.
  - Em cima disso, cada grupo é um **computador diferente** (RN-192): muda o que identifica o aparelho, nunca a versão do navegador. (R; alterada D 2026-11-27; detalhada P 2026-12-03; alterada D 2026-12-14)
- **RN-003** O HDeck não tem anúncios, telemetria, analytics nem conta online. (D)
- **RN-004** O HDeck só se conecta a: sites dos jogos abertos, Twitch/Kick com live ligada, Discord/Telegram se configurados, o servidor de atualização e, só quando a dona testa ou salva o proxy de um grupo, o `ipinfo.io` **pelo próprio proxy** (para mostrar o IP, o lugar e o fuso de saída, RN-190). (P; alterada D 2026-12-14)
- **RN-005** O HDeck não bloqueia nem altera anúncios ou conteúdo dos sites dos jogos e das lives. (P)
- **RN-006** Toda frase da interface é pt-BR simples e direta. (D)
- **RN-007** Todos os painéis, menus, diálogos e o HUD seguem a estilização do app (tema do HFinance, tokens de `estilos/tokens.css`); nada de menu nativo do sistema dentro do app (a bandeja do Windows é a exceção). Clicar ou passar o mouse num controle da interface devolve o teclado que ficou na página de uma conta: nenhum campo deixa de aceitar texto e nenhum botão pede dois cliques. (D, 2026-11-27)
- **RN-008** À direita fica o painel da conta selecionada, que recolhe e expande como o dos grupos: estado, Início, Recarregar, Som, Destacar, lives, consumo de RAM e CPU da última hora, Otimizar (com o horário do automático) e o histórico da conta; Foco, Desligar e Mais no rodapé. Recolhido, mostra o avatar e tudo o que está no painel, na mesma ordem: cada botão e um ícone para cada bloco (clicar abre o painel nele); a barra dos grupos recolhida mostra as contas de cada grupo em miniatura, todas na cor do grupo, com clique e botão direito. Totalmente personalizável: cada bloco (botões, lives, consumo, Otimizar, histórico, endereço, zoom, fora da tela, notas) e cada botão sai, volta e muda de lugar. (D, 2026-11-27; personalização 2026-11-28)

## 2. Contas

- **RN-010** Cada conta tem sessão isolada e persistente: cookies, armazenamento, cache e login não são compartilhados com nenhuma outra conta. (D)
- **RN-011** A sessão de uma conta sobrevive a fechar o app, reiniciar o PC e atualizar o HDeck. (D)
- **RN-012** Uma conta pertence a exatamente um grupo e a um jogo (do catálogo ou criado pelo usuário). (P)
- **RN-013** Ao adicionar uma conta por URL, o domínio sugere o jogo do catálogo; o usuário pode trocar. (P)
- **RN-014** Uma conta tem: nome, cor, ícone, grupo, ordem, URL, zoom, som ligado/desligado, política fora da tela, lives, notas, aceleração por hardware (RN-020). (P; alterada D 2026-12-01)
- **RN-015** Apagar uma conta pede confirmação; "apagar também os dados de login" apaga a sessão dela do disco. Sem essa opção, só a conta some da lista e a sessão é apagada também (não existe sessão órfã). (P)
- **RN-016** "Duplicar configuração" cria conta nova com o mesmo jogo e ajustes e **sessão nova e vazia**. (P)
- **RN-017** Uma conta está sempre em um destes estados: desligada, carregando, ativa, econômica, escondida, caída, recarregando, travada, com aviso, erro. O estado aparece no cartão da conta. (P)
- **RN-018** A conta fica no link em que está: recarregar, otimizar, reabrir o app ou religar a conta voltam ao último link do jogo (o endereço cadastrado só vale na primeira vez, no "Início" e depois de limpar os dados). Um link de outro domínio (login de terceiros) não conta. (P; alterada D 2026-11-27)
- **RN-019** Conta solta em janela própria continua a mesma página, sem recarregar; fechar a janela devolve a conta ao grupo. A janela lembra monitor, posição e tamanho. (R)
- **RN-020** **Aceleração por hardware** em cada conta (desligada; as contas que já existiam também ficam desligadas): ligada, a página desenha com a placa de vídeo (jogo mais fluido, mais memória de vídeo); desligada, desenha pelo processador (sem processo de GPU para essas contas). Fica na edição da conta e no painel do botão direito (RN-021); as duas mexem na mesma opção da conta. Conta que ainda não abriu desde que o HDeck abriu já abre do jeito escolhido; numa conta que já abriu nesta execução, a troca vale ao reiniciar o HDeck (desligar e ligar a conta não basta). O login e os dados da conta (cookies, armazenamento local, IndexedDB) não se perdem na troca. Não confundir com a aceleração da interface e das lives (Configurações → Avançado). (D, 2026-12-01; alterada D 2026-12-03)
- **RN-021** O botão direito numa conta (barra lateral aberta ou recolhida, moldura da conta) abre o painel da conta no estilo do app (RN-007), com a opção **Aceleração por hardware** ("Usa a placa de vídeo para desenhar o jogo. Pode melhorar a fluidez, mas também aumentar o uso de memória de vídeo."). Ligar ou desligar muda só aquela conta e fica guardado. Se a conta já abriu nesta execução e a escolha é diferente da que está em uso, o painel avisa que vale quando o HDeck reiniciar. O botão direito não abre, não ativa e não liga a conta. (D, 2026-12-03)

## 3. Grupos

- **RN-030** Grupo ligado = contas carregadas; grupo desligado = nenhuma conta dele na memória. Grupo novo já vem ligado. (R; alterada D 2026-11-27)
- **RN-031** "Trocar para este grupo" desliga todos os outros grupos e liga este. (R)
- **RN-032** Ligar contas (abrir o app, ligar grupo, trocar grupo, voltar da suspensão) é escalonado: uma conta a cada N s (3 s). (P)
- **RN-033** Ao abrir o app, restaura os grupos que estavam ligados e, dentro deles, **só as contas que estavam ligadas**: um grupo com várias contas e só uma ligada volta só com ela (opções: todos, que liga todas as contas de todos os grupos; nenhum). Conta que esperava a vez de abrir (RN-032) conta como ligada. Contas sem registro (de antes desta regra) seguem o grupo. Vale também para a reabertura depois de um erro (RN-070) e para a volta das contas depois de um backup com sessões (RN-161). (P; alterada D 2026-12-01)
- **RN-034** Antes de ligar contas, se o total de contas ligadas de um jogo passar do limite que o catálogo declara para ele, o app avisa e pede confirmação; não impede. (R)
- **RN-035** Cada grupo lembra a sua visão e o seu modo de divisão. (P)
- **RN-036** Contas podem ser arrastadas entre grupos e reordenadas com o mouse na barra lateral, aberta ou recolhida; a barra lateral mostra cada grupo expansível com as contas dele. A ordem vale para a lista, para o "Automático" das divisões e para Ctrl+1…9. Mudar a ordem dentro do grupo não pede confirmação; Alt+↑/↓ numa conta faz o mesmo pelo teclado; Esc cancela o arrasto; soltar não abre a conta. (D, alterada 2026-11-27 e 2026-12-01)
- **RN-037** Cada grupo tem um endereço padrão: a conta nova do grupo começa nele, e o usuário pode trocar. Adicionar conta não pede para escolher jogo; o jogo sai do endereço. (D, 2026-11-27)
- **RN-038** Arrastar (ou mover) uma conta para outro grupo pede confirmação. (D, 2026-11-27)

### 3.1 Rede e dispositivo de cada grupo

- **RN-190** **Proxy por grupo** (sem proxy em todos os grupos, também nos que já existiam): no `⋯` do grupo → *Rede e dispositivo*. Tipos: SOCKS5 (o proxy resolve os nomes) e HTTP, com usuário e senha opcionais. Dá para colar como o vendedor entrega (`host:porta`, `host:porta:usuário:senha`, `usuário:senha@host:porta`, `socks5://…`, `http://…`) e os campos se preenchem. A senha fica guardada só pela proteção do Windows (funciona com o cofre trancado), nunca aparece de novo na tela, no registro, no estado da interface nem no backup; em branco ao editar = mantém a guardada. **Testar** abre uma conexão pelo proxy até o `ipinfo.io` e mostra o IP, o lugar e o fuso de saída; **Salvar** testa antes e guarda o lugar e o fuso (salva mesmo se o teste falhar, avisando que as contas ficam sem internet até o proxy responder). Pôr, trocar ou tirar o proxy vale na hora: as conexões abertas pelo caminho antigo fecham, as contas ligadas do grupo abrem de novo num processo novo (o login fica) e as lives delas recarregam. (D, 2026-12-14)
- **RN-191** **Nada do grupo sai fora do proxy.** Com proxy no grupo, **toda** conexão das contas dele sai pelo proxy, sem exceção e sem opção para desligar: as páginas do jogo, os pop-ups e logins (Google, Discord, Twitch, Kick), as lives (página oculta, painel da janela de lives, "Mostrar", login), o estado público do canal (RN-096) e o ping do jogo (RN-130). Como: cada grupo tem uma ponte própria (um proxy local em 127.0.0.1) e um navegador próprio que só conhece essa ponte; o navegador não resolve nomes sozinho (nenhuma consulta de DNS pela rede do PC), não usa QUIC (UDP), não deixa o WebRTC abrir UDP fora do proxy, e nem localhost sai direto. Sem proxy, o grupo usa a mesma ponte, saindo pela internet do PC. Se o proxy não responde, a conexão falha (a página mostra erro de rede e o HDeck segue as regras de queda); **nunca** cai para a internet do PC. Proxy que falha 3 vezes seguidas vira aviso "Proxy do grupo sem resposta" (uma vez até ele voltar); site que não respondeu ao proxy não conta. Sem a ponte do grupo pronta, a conta e as lives dela não abrem (tentam de novo em 5 s). Conta que muda de grupo fecha no navegador do grupo antigo e abre no do grupo novo; se o perfil dela foi aberto nesta execução noutro grupo e não dá para mudar de pasta agora, ela **não abre** até o HDeck reiniciar (nunca abre na rede do grupo antigo). Fora do grupo: o HDeck em si (atualização, Discord, Telegram) não usa proxy, porque não fala com os jogos nem com as contas. (D, 2026-12-14)
- **RN-192** **Cada grupo é um computador diferente** (automático, sem opção): cada grupo nasce com uma semente própria e se apresenta aos sites, sempre do mesmo jeito, como um PC com Windows 10 ou 11 (versão nas client hints), um número de núcleos (4, 6, 8, 12 ou 16), uma memória (4 ou 8 GB), e um ruído mínimo e fixo no que o site lê de volta de um desenho (canvas, WebGL) e de um áudio processado — o que a pessoa vê e ouve não muda, e leituras de menos de 64 pixels (um jogo que lê o pixel do clique) não são tocadas. Com proxy, o relógio das páginas fica no fuso da saída do proxy. Cada grupo também tem o próprio navegador (pasta, cookies, cache e chave de cifra próprios). A versão do navegador nunca muda (o Cloudflare recusa navegador que mente a versão), e nada é mexido nas páginas de verificação do Cloudflare nem no login do Google. Vale nas contas, nos pop-ups e logins delas e nas lives. Os grupos que já existiam ganham um computador próprio na atualização; as contas deles mudam de pasta sozinhas na próxima vez que abrem (o login fica). Continuam iguais em todos os grupos, porque são do PC de verdade (ADR 0017): a resolução da tela, as fontes instaladas e a assinatura de conexão (TLS) do Edge. (D, 2026-12-14)

## 4. Visões e divisão de tela

- **RN-040** Visões: Grade, Principal + miniaturas, Foco (abas) e Painel. (R)
- **RN-041** Divisões: 1, 2 lado a lado, 2 empilhadas, 1+2, 1+3, 2×2, 3×2, 3×3, 4×4 e Personalizada. Cada espaço mostra uma conta escolhida ou "Automático" (ordem do grupo). (D) Diferenças de 1–2 px (arredondamento da escala do Windows) não mudam o tamanho da conta, para o jogo não tremer (D, 2026-11-28).
- **RN-042** Espaços nunca se sobrepõem e sempre cabem na área disponível, em qualquer tamanho de janela. (P)
- **RN-043** A conta ativa tem a borda destacada. Clicar numa conta a torna ativa. (R)
- **RN-044** Ao abrir um diálogo por cima das contas, elas aparecem como foto e continuam rodando; ao fechar, voltam ao vivo. (P)
- **RN-045** Painel: estado, tempo online, quedas do dia, recargas, último dado recebido, RAM, CPU e lives de cada conta, de todos os grupos; histórico de 30 dias. RAM e CPU são medidas como no Gerenciador de Tarefas (memória privada; CPU em % do PC inteiro), somando os processos da conta, e atualizam a cada 2 s com o Painel aberto e a cada 5 s fora dele (o motor só mede nesse ritmo; quando uma conta ou live abre ou fecha, a parte nova aparece logo na medição seguinte, sem esperar outro ciclo). Clicar no consumo da barra de título mostra quanto cada parte usa: cada grupo, a interface, o desenho das contas (GPU) e a base do navegador. (R; alterada D 2026-11-27 e 2026-11-28)

## 5. Rodar escondido e economia

- **RN-050** Conta com política "Manter farmando" roda a 100% (timers, animações e rede) com a janela minimizada, na bandeja, coberta, ou com a conta fora da tela. (D/R)
- **RN-051** A política fora da tela é por jogo, no menu "⋯" do grupo: "Economizar" (padrão) ou "Manter farmando"; a conta pode ter exceção própria. A conta começa em "Seguir o grupo". "Economizar": a conta que não está ao vivo (foto ou fora da tela) para de desenhar e acorda só para cada foto; timers e rede seguem a 100%. "Manter farmando": continua desenhando, para jogos que param quando a página fica oculta. (R; alterada D 2026-11-27, CPU)
- **RN-052** Com o **Modo econômico** ligado (ligado), toda conta visível que não é a ativa aparece como foto atualizada a cada N s (5 s; opções 1, 2, 5, 10, 30 s) e continua farmando normalmente. Com "Economizar", ela só desenha na hora da foto (RN-051). A foto mostra a tela inteira da conta, reduzida e na proporção certa (a página é desenhada no tamanho do espaço grande da janela), em todas as divisões. (R; alterada D 2026-11-28)
- **RN-053** Clicar numa conta em foto a põe ao vivo e a torna ativa. Opcional: voltar a ser foto após X sem mexer (desligado; 30 s, 1 min, 5 min). (R/P)
- **RN-054** Fotos não são capturadas para contas cujo espaço não está na tela. (P)
- **RN-055** Com contas ligadas **ou lives abertas** (as de contas desligadas, com a RN-102, também), o PC é impedido de dormir (ligado); a tela pode apagar. (P; alterada D 2026-12-14)
- **RN-056** Otimização programada (cada item desligado por padrão, global ou por grupo):
  - recarregar contas a cada 2, 4, 6, 12 ou 24 h;
  - recarregar a conta cuja memória passar de 1; 1,5; 2 ou 3 GB;
  - limpar o cache de arquivos das contas a cada 1 ou 7 dias (nunca cookies, armazenamento ou login). (D)
- **RN-058** **Otimizar** reabre a conta num processo novo (o login continua) e solta a memória que o jogo acumulou. Manual (painel do grupo, da conta e ações em lote) e sozinho só se a dona ligar, **por conta** (contas do mesmo grupo podem ter regras diferentes): desligado (padrão), por tempo (30 min, 1, 2, 4 h) ou quando a página passa de X MB de RAM (300 MB a 2 GB). Uma conta por vez e nunca a conta em uso. Otimizar à mão ou pelo grupo zera o relógio da conta. (D, alterada 2026-11-28)
- **RN-057** Recargas programadas são uma conta por vez, com 20 s entre elas, e nunca recarregam a conta ativa usada nos últimos 60 s (ela fica para o fim da fila). (P)

## 6. Saúde: quedas e recargas

- **RN-060** **Recarregar sozinho quando a conexão cair** (ligado): se a conexão principal do jogo cair e não voltar em 45 s (15–300 s), a conta recarrega. (R)
- **RN-061** Recargas por queda seguem a espera 45 s → 2 min → 5 min → 15 min; após 4 falhas seguidas, param e o usuário é avisado. Um carregamento bem-sucedido zera a contagem. (P)
- **RN-062** A conexão principal é a declarada no catálogo; sem declaração, é a que mais recebeu dados no primeiro minuto. Quedas de outras conexões (chat, anúncios) não recarregam. (P)
- **RN-063** **Recarregar ao voltar da suspensão** (ligado): ao acordar o PC, espera a internet e recarrega as contas ligadas, escalonado. (R)
- **RN-064** **Avisar se ficar sem receber dados** (Nunca; 1, 2, 5, 10, 30 min): só para jogos que mandam dados o tempo todo; o padrão de cada jogo vem do catálogo. (R)
- **RN-065** Página travada por mais de 30 s recarrega (ligado). (R)
- **RN-066** Página que fechar sozinha (erro, falta de memória) recarrega com a mesma espera da RN-061, e o motivo fica no histórico. Se o navegador das contas inteiro cair, o motor das páginas reabre e as contas voltam com o login. (R; alterada P 2026-12-01)
- **RN-067** Sem internet: o app espera, confere a cada 10 s e, quando volta, recarrega só as contas que caíram. (R)
- **RN-068** Site fora do ar (falha ao carregar ou erro do servidor): mesma espera da RN-061 e aviso. (R)
- **RN-069** Toda queda, recarga, travamento e volta fica registrada no histórico da conta. (R)
- **RN-070** Se a interface do HDeck cair, ela volta sozinha sem recarregar as contas. Se o app fechar por erro, reabre sozinho (até 3 vezes em 10 min) e restaura os grupos ligados. (P)

## 7. Lives da Twitch e da Kick

- **RN-080** Uma conta pode ter várias lives (Twitch ou Kick + canal). O botão "Lives" aparece nas contas dos jogos marcados no catálogo como "dá bônus por live", ou em todas se o usuário ligar a opção. A janela de lives mostra as lives com filtro por conta (Twitch e Kick, ligar/desligar tudo, abrir por link ou nome). Depois que a conta entra na Twitch ou na Kick, o "Conectar" daquela plataforma some (vira um selo de conectada). Selecionar uma live mostra a live com o chat dentro dessa janela, sem som até a dona ligar. Live clicada no jogo abre a janela já nela (nova ou existente); a janela abre do tamanho em que foi fechada; o botão de ligar/desligar da lista desliga de verdade (player escondido e o da janela). RAM e CPU das lives entram na conta e aparecem por live no painel da conta. Um link de live da Twitch ou da Kick clicado no jogo vira live daquela conta e abre nessa janela. O painel direito mostra as lives ligadas da conta. (R; alterada D 2026-11-28)
- **RN-081** A live usa a sessão da própria conta: o login na Twitch/Kick é por conta e serve também ao vínculo feito dentro do jogo. (P)
- **RN-082** **Lives nas contas** (ligado): liga o sistema; desligado fecha todas as lives. (R)
- **RN-083** As lives tocam sem som e não aparecem na tela. "Mostrar" abre a live numa janela pequena (um segundo player, na mesma sessão); fechar volta ao modo escondido. O player escondido continua tocando e econômico enquanto a janela está aberta. (D/R; alterada P 2026-12-03)
- **RN-084** **Modo econômico das lives** (ligado): todo player escondido desenha no mínimo possível (1 quadro/s). Desligado, desenha a 30 quadros/s. Vale na hora para os players abertos. (R; alterada P 2026-12-03)
- **RN-085** **Qualidade das lives** (instalação nova: **Menor disponível**; opções Menor disponível, 160p, 360p, 480p, 720p e Automática da Twitch/Kick): vale para as lives que abrirem ou recarregarem depois da mudança, inclusive a recarga depois de o player cair, a volta ao canal (RN-087), a recarga depois do login e a conferência (RN-089): toda recarga usa a configuração vigente, nunca a da primeira abertura. "Automática da Twitch/Kick" deixa a plataforma escolher (grava só o "auto" do player) e é diferente de "Menor disponível". Quem já usava o HDeck continua com a qualidade que tinha. (R; alterada D 2026-12-03)
- **RN-086** **Lives por conta** (Sem limite; 1, 2, 3, 5): diminuir não fecha as já abertas, só impede abrir novas além do limite. (R)
- **RN-087** **Voltar sozinha ao canal cadastrado** (ligado): se a página for para outro canal (raid, host, clique), volta ao canal cadastrado. (R)
- **RN-088** **Desligar a live que encerrar** (ligado): a live encerrada (offline confirmado, RN-096) sai da memória e fica na lista como "encerrada", com aviso. Desligada, o player encerrado continua aberto e a leitura a cada 30 s percebe a volta (avisa "voltou"). Ligar a opção com uma live encerrada aberta fecha o player na hora. (R; alterada P 2026-12-03)
- **RN-089** **Ligar de novo quando voltar ao vivo** (desligado), conferindo a cada (2 h; 30 min, 1, 2, 4, 6 h): o app reabre a live encerrada para ver se voltou; voltou (ao vivo, RN-096), fica ligada e avisa; offline confirmado, fecha de novo e confere no próximo intervalo. A opção "conferir a cada" só fica ativa com esta ligada. Temporizadores e mudanças de opção seguem a RN-097. (R; alterada P 2026-12-03)
- **RN-090** O HDeck não interage com a live (chat, anúncios, menus do player, predições) e não simula ações humanas, com duas exceções (e o "!sorteio" da RN-103): (1) **bônus da Twitch**: em toda live da Twitch aberta e tocando, procura o botão de resgatar bônus do chat na primeira leitura e depois a cada 5 min, e clica nele se estiver lá e habilitado (a Kick não tem esse botão; sem opção, sempre ligado; a janela oculta da live tem 1280×720 para o chat aparecer); (2) **qualidade** (RN-093 a RN-095): lê a lista de qualidades que o próprio player baixou e grava a preferência de qualidade no armazenamento local do player, recarregando a página uma vez se ela mudou. (D; alterada D 2026-12-03)
- **RN-091** Se a live pedir login, a conta mostra "Entre na Twitch/Kick desta conta" e avisa. (P)
- **RN-092** Nenhuma janela fica aberta escondida: a live desligada (ou de conta desligada, salvo com a RN-102) fecha o player; live escondida não abre pop-up; pop-ups e logins de uma conta fecham com ela; ao sair do HDeck não sobra motor nem navegador. Um zelador confere a cada 30 s e fecha qualquer janela escondida que não seja da interface nem de uma live ligada. (D, 2026-11-28)
- **RN-093** **Menor disponível:** com esta qualidade, cada live usa a menor qualidade que **aquela transmissão** oferece, lida da lista de qualidades (playlist HLS mestre) que o player da Twitch ou da Kick baixou, nunca de uma tabela fixa. Escolhe a menor resolução vertical; empatando, os menores quadros por segundo; empatando, o menor bitrate. Variantes só de áudio nunca são escolhidas. Ex.: 160p30, 360p30, 480p30, 720p60 → 160p30; 360p30, 480p30, 720p60 → 360p30; 480p30, 720p30, 1080p60 → 480p30; 720p30, 1080p60 → 720p30. A qualidade em uso aparece na janela de lives ao lado do estado. **O player só recebe a escolhida:** a playlist mestre que chega ao player (da página oculta, do painel da janela de lives e do "Mostrar") vem só com a variante escolhida, sem as outras nem a de áudio, então nem a escolha automática do player nem uma preferência antiga podem subir a qualidade; a Automática não mexe na playlist. (D, 2026-12-03; alterada D 2026-12-04)
- **RN-094** A escolha é gravada só se a transmissão mostrar a lista e conferida depois: o HDeck recarrega a página **no máximo uma vez** por carregamento para aplicar a qualidade e confere a altura do vídeo que está tocando (até 3 leituras, 10 s entre elas). Se não conferir, fica registrado. Depois, a altura do vídeo continua vigiada a cada leitura (30 s): a janela de lives mostra a qualidade **real** do vídeo (ex.: 360p) quando ela não bate com a escolhida, e, se continuar fora dela por 4 leituras seguidas (anúncios passam antes disso), o HDeck aplica a qualidade de novo recarregando o player, no máximo uma vez a cada 10 min. A live aberta no painel da janela de lives ou no "Mostrar" é outro player: recebe a mesma preferência antes de começar e, se 15 s depois estiver noutra altura, é aplicada de novo com uma recarga. Se a lista não aparecer em 45 s (offline, erro, player diferente), nada é gravado e o player fica com o que já tinha; não há ciclo de tentativas. A lista é lida de novo em todo carregamento (recarga, recuperação, volta ao canal, conferência), então vale também se o canal mudar as qualidades. (D/P, 2026-12-03)
- **RN-095** **Qualidade manual** (160p, 360p, 480p, 720p) continua valendo: se o canal tem aquela resolução, usa ela (com os menores quadros por segundo); se não tem, usa a maior que não passa dela; se todas passam, a menor que existe. Nunca força uma qualidade que a transmissão não oferece. (D/P, 2026-12-03)
- **RN-096** **Estado lido da live:** ao vivo = sinal de ao vivo ou vídeo **ao vivo** (sem duração) tocando, e nenhum sinal de offline; offline confirmado = sinal de offline, ou um **vídeo gravado** tocando (vídeo anterior, clipe ou trailer que a Twitch e a Kick tocam na página do canal quando a live acaba; anúncios de menos de 60 s não contam), e nenhum sinal de ao vivo (um player ao vivo recomendado tocando na tela offline não conta); sinais de ao vivo de outros canais (barra lateral, recomendados e vitrines de canais da página inicial do canal offline) não contam; com sinal de offline e nenhum vídeo ao vivo tocando, um sinal de ao vivo que sobrou não impede o offline confirmado; pede login = a plataforma pede login e não há vídeo; desconhecido = falha ao ler, página carregando, sinais contraditórios ou nenhum sinal. **Desconhecido sozinho não é offline:** numa live aberta não muda nada (a próxima leitura é em 30 s; 3 seguidas vão para o registro), mas 6 leituras desconhecidas seguidas (3 min) **com indício de offline** dão a live como encerrada: a página mostra a marca de offline (mesmo tocando a live de outro canal) ou não toca nenhum vídeo ao vivo (a página mudou e não mostra a marca); uma leitura com vídeo ao vivo tocando e sem marca de offline, ou uma falha ao ler, não conta e recomeça a contagem; na conferência, lê de novo até 3 vezes, 20 s entre elas, e só então fecha a página sem avisar "encerrou" e confere no próximo intervalo. Pedido de login na conferência deixa a página aberta para o login e avisa (RN-091). **Página parada no "ao vivo":** a página da live aberta há horas pode não perceber que a transmissão acabou (fica no layout de ao vivo) ou parar de responder. Por isso, leitura que não responde em 20 s é falha de leitura (não prende as próximas), e a live tocando confere a cada 5 min o **estado público do canal**, de fora do player e sem login nem cookies (Twitch: a página pública do canal, que só traz "isLiveBroadcast" com o canal ao vivo; Kick: a API pública do canal, com "livestream" nulo quando offline). Canal offline em duas consultas seguidas (1 min entre elas) recarrega a página da live, e a página nova decide pelas leituras normais (tela do canal offline ou vídeo gravado → encerrada). A consulta sozinha nunca encerra a live; resposta que não dá para entender não vale como offline; depois de uma recarga por esse motivo, a próxima consulta da live só em 1 h. (D/P, 2026-12-03; alterada D 2026-12-04; alterada D 2026-12-06)
- **RN-097** **Temporizadores das lives:** cada live tem no máximo um temporizador (a conferência agendada ou o prazo da conferência em curso) e uma leitura por vez; resposta que chega depois de a live mudar de página é ignorada. As opções valem na hora (RN-174): desligar "Ligar de novo" cancela a espera e interrompe a conferência em curso (fecha a página, sem reagendar); ligar agenda as lives já encerradas; mudar o intervalo reagenda. O intervalo é contado de quando a live foi vista encerrada (ou da última conferência); se esse momento já passou, confere na hora. Desligar ou remover a live, trocar o canal dela, desligar a conta ou o grupo (salvo com a RN-102), desligar "Lives nas contas" e sair do HDeck cancelam tudo o que estava pendente: nenhuma conferência reabre uma live que deixou de valer. (D, 2026-12-03)
- **RN-098** **Live leve:** o player escondido roda a 1 quadro/s no modo econômico (RN-084), mudo, numa página fora da tela, na menor qualidade (RN-093) por padrão; o "Mostrar" não tira o player escondido do modo econômico; live desligada fecha a página e solta o processo; a leitura da lista de qualidades fica ligada enquanto a página existe (ela só segura as playlists .m3u8 por um instante, para entregar ao player só a escolhida, RN-093) e é desligada na Automática. (D, 2026-12-03)
- **RN-099** **Tempo assistido preservado:** nenhuma economia pode pausar o vídeo, parar a reprodução, mudar a velocidade, esconder a página do ponto de vista do site (ela continua "visível") nem estrangular os timers da página. Uma economia que faça a Twitch ou a Kick deixar de contar o tempo assistido é um defeito, mesmo que gaste menos. (D, 2026-12-03)
- **RN-102** **Lives continuam com o jogo desligado** (desligada em todas as contas, também nas que já existiam): opção de cada conta, no painel de lives da conta (janela de lives e lives do painel da conta). Ligada, as lives ligadas da conta ficam abertas com o jogo desligado (desligar a conta ou o grupo não as fecha) e abrem ao abrir o HDeck mesmo que a conta não abra; desligar a opção com o jogo desligado fecha as lives. "Lives nas contas" desligado (RN-082) e o limite por conta (RN-086) continuam valendo. (D, 2026-12-03)
- **RN-103** **Entrar sozinha nos sorteios das lives** (desligada em todas as contas, também nas que já existiam): opção de cada conta, no painel de lives da conta (janela de lives e lives do painel da conta). Ligada, e com "Lives nas contas" ligado (RN-082), o HDeck procura sorteios novos no painel de eventos do jogo da conta rodando (só nos jogos com sorteios no catálogo `src/shared/dados/sorteios-jogos.json`, ex.: LoL Idle): na hora em que a conta passa a valer (opção ligada, jogo carregado, HDeck aberto) e depois a cada 5 min (300 s), uma leitura por vez, sem acumular; se o painel ainda não apareceu (jogo carregando) ou a leitura falhou, lê de novo em 30 s, no máximo 4 vezes. Um sorteio que aparece e acaba entre duas procuras (dura menos de 5 min) pode passar sem participação: limitação aceita pela dona. A procura de 5 min não vale para o sorteio já encontrado: o acompanhamento dele segue os tempos abaixo. Para cada sorteio anunciado em que a conta ainda não está participando (e que não é dela): (1) clica no cartão do sorteio como a pessoa faria; o link da live que o jogo abre não abre a janela de lives (tudo corre escondido); se o jogo não abrir nada em 6 s, o link sai do nome do canal que o cartão mostra, em minúsculas e com o "_" como está (o cartão com um sorteio só mostra a frase "Sorteio na live de X": vale o nome do canal, e o sorteio continua o mesmo quando a frase muda); (2) liga a live na conta (cria se não existir), escondida e muda como qualquer live; (3) espera ela tocar (até 90 s); se a conta ainda não segue o canal (o chat só aceita mensagem de seguidor), clica em "Seguir" no canal da live (nunca em outro canal da página) e espera 5 s; já seguindo, não clica em nada; então escreve "!sorteio" no chat e envia, só se o campo tiver exatamente "!sorteio" (nunca texto repetido; tenta até 4 vezes, 5 s entre elas, enquanto o chat carrega); (4) confere o painel do jogo a cada 15 s até ele mostrar "você está participando" (até 3 min); sem confirmação em 90 s, manda "!sorteio" mais uma vez; (5) deixa a live como estava: a que já estava ligada continua ligada; a que existia desligada é desligada de novo; a criada para o sorteio é removida (também se o HDeck for fechado no meio do sorteio). Entrou ou não, fica no histórico de avisos (como as lives, só no histórico até a dona ligar o aviso). Um sorteio por conta de cada vez; terminado um, a procura volta na hora (outro sorteio do painel não espera 5 min); um sorteio que não confirmou é tentado de novo depois de 10 min, no máximo 3 vezes; o que sumiu do painel acabou. **Sorteio novo do mesmo canal:** o canal pode abrir outro sorteio logo depois do anterior, sem o cartão sumir do painel entre duas procuras; ele é novo (entra como qualquer sorteio, com as 3 tentativas zeradas) quando o jogo mostra que a conta não participa de um sorteio daquele canal em que ela já tinha entrado, ou quando a contagem regressiva do cartão termina mais de 1 min depois da que foi lida antes. **Página da live que não responde** em 30 s não prende os sorteios da conta: ao seguir, conta como falha do passo; ao mandar a mensagem, nenhum "!sorteio" é mandado de novo naquela tentativa (a página ainda pode enviar quando voltar), só o painel continua sendo conferido. Desligar a opção, desligar "Lives nas contas", a conta parar ou recarregar, ou fechar o HDeck cancela na hora a participação em curso: nenhuma mensagem nem clique sai depois disso, a live volta ao que era uma vez só, nada fica agendado, não vai para o histórico como falha e não conta como tentativa. Limite de lives por conta (RN-086) e login na Twitch/Kick da conta (RN-091) continuam valendo: sem eles a tentativa não confirma. (D, 2026-12-04; alterada D 2026-12-05; alterada D 2026-12-06)

### 7.1 Estados de uma live

| Estado | Quando | Player |
|---|---|---|
| Desligada | live desligada, conta ou grupo desligado (sem a RN-102), "Lives nas contas" desligado, limite por conta cheio (RN-086) ou HDeck fechando | fechado, nada agendado |
| Abrindo | ligou e a página ainda não terminou de carregar | aberto |
| Tocando | página carregou ou leitura ao vivo | aberto |
| Pede login | leitura pede login (RN-091) | aberto (para o login) |
| Encerrada | leitura offline confirmado (avisa "encerrou") ou conferência sem volta | fechado com RN-088 ligada; aberto sem ela |
| Conferindo | chegou a hora da conferência (RN-089) | aberto até concluir |

Transições:
- Desligada → Abrindo: a live passa a dever estar aberta. Qualquer estado → Desligada: ela deixa de dever (cancela temporizador e leitura, RN-097).
- Abrindo → Tocando: a página carregou. Abrindo/Tocando/Pede login → Encerrada: leitura **offline confirmado**. Abrindo/Tocando → Pede login: leitura pede login. Pede login/Encerrada (player aberto) → Tocando: leitura ao vivo (de Encerrada, avisa "voltou").
- Encerrada → Conferindo: com "Ligar de novo", quando o intervalo vence. Conferindo → Tocando: ao vivo (avisa "voltou"). Conferindo → Encerrada: offline confirmado, ou desconhecido depois das tentativas (RN-096), ou "Ligar de novo" desligado. Conferindo → Pede login: a plataforma pede login.
- Tocando → Encerrada também com 6 leituras desconhecidas seguidas com indício de offline (RN-096).
- Tocando → Tocando com a página recarregada: canal offline no estado público em duas consultas seguidas (RN-096); a página nova é que pode levar a Encerrada.
- Nunca: leitura desconhecida sem indício de offline (vídeo ao vivo tocando e nenhuma marca de offline, ou falha ao ler) não leva a Encerrada; nenhuma transição vem de uma página já fechada; "Ligar de novo" desligado não leva a Conferindo.
- Em qualquer estado com player aberto: raid/host leva de volta ao canal (RN-087); a página que cai recarrega (RN-085); a qualidade segue RN-093 a RN-095; o modo econômico segue RN-084.

## 8. Som

- **RN-100** **Som dos jogos** (Todas; Só a conta ativa; Nenhuma). "Conta ativa" = a última em que o usuário clicou. O som próprio da conta (ligado/desligado) vale por cima. (R)
- **RN-101** Lives são sempre mudas, exceto quando "Mostrar" é usado e o usuário liga o som. (P)

## 9. Avisos

- **RN-110** Canais: notificação do Windows, som, selo na barra de tarefas (contador), Discord (webhook) e Telegram (bot). Cada um liga/desliga; Discord e Telegram têm botão "Testar". (R)
- **RN-111** O que avisa (cada item liga/desliga por canal): conta caiu e não voltou; sem dados; texto vigiado; página travou ou fechou; site fora do ar; sem internet há mais de X min (5); memória acima do limite; live encerrou/voltou; login pedido; perto do limite de contas. Ping lento ou com erro é um item próprio. Por padrão só avisa o que acontece no jogo ou é importante; ping, memória, lives e limite de contas ficam só no histórico até a dona ligar. (R/P; alterada D 2026-11-27)
- **RN-112** Avisos iguais seguidos viram um só ("3 contas de X caíram"). Nenhum aviso é perdido: todos ficam no histórico. Abrir o painel de avisos marca todos como lidos. (P; alterada D 2026-11-28)
- **RN-113** Horário de silêncio (desligado): avisos só vão para o histórico, sem som e sem notificação. (P)
- **RN-114** Avisos para Discord e Telegram funcionam mesmo com o cofre trancado. (P)
- **RN-115** Discord/Telegram: até 3 novas tentativas (5 s, 30 s, 2 min), respeitando o "espere" dos serviços, e no máximo 1 mensagem a cada 3 s por canal. (P)
- **RN-116** Clicar na notificação leva à conta. (R)

## 10. Textos vigiados

- **RN-120** O usuário cadastra textos; se algum aparecer na tela de uma conta, o app avisa. O app só lê, não interage. (R)
- **RN-121** A comparação ignora maiúsculas e acentos. Escopo de cada texto: todas as contas, um grupo ou uma conta. (P)
- **RN-122** A varredura é a cada 5 s (2–60 s) e inclui contas em foto ou fora da tela. (P)
- **RN-123** O mesmo texto na mesma conta avisa uma vez; avisa de novo só depois de sumir e voltar. (P)
- **RN-124** Em jogos desenhados só em canvas o texto não pode ser lido; a configuração avisa isso. (P)

## 11. Ping

- **RN-130** Para cada jogo com conta ligada, o app mede a cada 5 min (1–30) o tempo de resposta do site, mostra no Painel (atual, média 1 h, gráfico 24 h) e avisa acima de 1.000 ms ou com 3 erros seguidos. O ping sai pela rede do grupo da primeira conta ligada do jogo (RN-191): com proxy, pelo proxy. (P; alterada D 2026-12-14)

## 12. Logins salvos (cofre)

- **RN-140** Por conta: usuário/e-mail e senha, guardados só no PC, cifrados e ligados ao usuário do Windows. (R)
- **RN-141** Senha mestra opcional; com ela, o cofre pede a senha ao abrir e tranca sozinho após 15 min sem uso. Sem a senha mestra não há recuperação, e o app avisa isso ao criar. (R/P)
- **RN-142** "Preencher login" só preenche os campos; nunca envia o formulário. (R)
- **RN-143** Senhas nunca aparecem em log, Painel, histórico ou backup sem cifra. Mostrar uma senha exige cofre destrancado e dura 10 s. (P)

## 13. Segurança e privacidade

- **RN-150** Downloads sempre pedem confirmação com nome, origem e tamanho; executáveis e instaladores são sempre bloqueados. (R)
- **RN-151** Pop-ups de login (Google, Discord, Twitch, Kick, carteiras) abrem na sessão da conta e fecham ao terminar; outros pop-ups e abas novas pedem confirmação mostrando o endereço. (R)
- **RN-152** Câmera, microfone, localização e acesso a dispositivos são sempre negados às páginas; notificações das páginas só se o usuário ligar na conta. (P)
- **RN-153** Páginas só navegam em `https:` (e `http:` em localhost). (P)
- **RN-154** Login com Google funciona dentro do app: **regra: todo login (contas, pop-ups, Twitch e Kick das lives) abre no motor do Edge**, nunca numa janela do Electron. Nele, as contas se apresentam como o Edge comum desde a primeira navegação (RN-002) e, só nas páginas de login do Google, sem o objeto `chrome.webview` (que denuncia o navegador embutido); o user agent continua o do Edge. O login da Twitch/Kick feito lá é copiado para a sessão das lives da conta. **Exceção do Electron:** se uma janela do Electron chegar a uma página de login do Google (accounts.google.com, accounts.youtube.com, myaccount.google.com) — o que só acontece quando o motor não está disponível ou no modo de teste —, enquanto estiver nela a página e os pedidos se apresentam como o Firefox (`UA_LOGIN_GOOGLE`) e os cabeçalhos de client hints (`Sec-CH-UA*`) não são enviados; ao sair da página volta a identidade normal. Limitação conhecida: o `navigator.userAgentData` da página continua o do Chromium. Se mesmo assim o Google recusar, a conta mostra a orientação de usar outro método de login do jogo. (D, alterada 2026-11-27; exceção do Electron documentada P 2026-12-03)

## 14. Backup e dados

- **RN-160** Exportar backup gera um arquivo com configurações, grupos, contas e textos vigiados; o cofre entra só cifrado com uma senha de backup. (P)
- **RN-161** "Incluir dados de login dos jogos" copia as sessões; o app avisa que quem tiver o arquivo entra nas contas e desliga as contas durante a cópia. (P)
- **RN-162** Importar backup numa instalação nova restaura tudo o que foi exportado. (P)
- **RN-163** Histórico de métricas e eventos: 30 dias; depois de 48 h as métricas ficam agrupadas por hora. (P)

## 15. Geral e atualização

- **RN-170** Iniciar com o Windows (desligado), abrindo na bandeja. (R/P)
- **RN-171** Fechar no X manda para a bandeja (ligado); sair de verdade pelo menu da bandeja, com confirmação se houver contas ligadas. (P)
- **RN-172** Só uma cópia do app abre; abrir de novo traz a janela existente. (P)
- **RN-173** Atualizações baixam sozinhas e são aplicadas ao fechar ou em "Reiniciar agora"; o app nunca reinicia sozinho com contas ligadas. (P)
- **RN-174** Toda configuração vale na hora, salvo as marcadas "vale ao reiniciar". (P)
- **RN-175** A busca das Configurações encontra pelo título, pela descrição e por palavras-chave. (R)
- **RN-177** Ao voltar para o HDeck (Alt+Tab, barra de tarefas), o teclado vai direto para o jogo da conta ativa que está ao vivo naquela janela: a primeira tecla (ex.: "B" do inventário) já chega ao jogo, sem clique. Não vale com um diálogo aberto, com o cursor num campo de texto da interface (uma lista de opções já usada não conta como campo de texto) ou quando a volta foi por um clique na interface. Passar o mouse pela interface a caminho do jogo não tira o teclado do jogo (só parar o mouse num controle ou clicar). Na janela solta, vai para a conta dela. (D, 2026-12-01; alterada D 2026-12-03)
- **RN-178** Trocar de conta ou de grupo pela interface (barra lateral aberta ou recolhida, miniaturas, moldura da conta) também deixa o teclado no jogo da conta que ficou ativa e ao vivo: a primeira tecla já chega ao jogo, sem clique. Um clique na interface logo depois (ex.: num campo de texto) fica com o teclado; com um diálogo aberto, não vai para o jogo. (D, 2026-12-03)
- **RN-182** **Trabalho só quando precisa (desempenho):** a interface só recebe o estado do app quando ele muda (cada envio redesenha a interface; nada é reenviado igual); o motor das páginas mede RAM e CPU no ritmo em que elas são mostradas (RN-045); os tempos mostrados no painel direito ("ligada há", "próxima otimização em") só acordam quando o texto muda (a cada segundo no primeiro minuto, depois a cada minuto). Nada disso deixa a informação mais lenta do que antes. (D, 2026-12-05)
- **RN-176** Atalhos padrão: Ctrl+1…9 (conta), Ctrl+Tab (próxima), F5 (recarregar conta), Ctrl+Shift+R (recarregar grupo), Ctrl+M (som da conta), Ctrl+E (modo econômico), Ctrl+K (paleta), Ctrl+, (configurações), F11 (tela cheia da conta), Ctrl+L (preencher login), Ctrl+Alt+1…9 (grupo). Todos editáveis; valem também com o foco dentro de uma conta. Trocar de conta pelo teclado já deixa a conta pronta para jogar (o teclado vai para ela, sem clique). (R/P; alterada D 2026-11-28)

## 16. Ações em lote

- **RN-180** Disponíveis por grupo, por seleção no Painel e na paleta: recarregar, recarregar sem cache, ligar/desligar, trocar para este grupo, silenciar/ativar som, modo econômico, política fora da tela, igualar zoom, preencher login, ligar/desligar lives, limpar cache, tirar foto de todas, mover para grupo. (D)
- **RN-181** Ações em lote que carregam páginas seguem o escalonamento da RN-032 e mostram o progresso. (P)

---

## Antes de entregar (lista do assistente)

- [ ] Toda mudança de comportamento tem RN nova ou alterada aqui, no mesmo commit.
- [ ] `pnpm verificar` verde (inclui `pnpm regras` e `pnpm knip`).
- [ ] Nenhuma frase de interface fora de `i18n/pt-BR.json`; textos simples (RN-006).
- [ ] Nenhuma conexão de rede nova fora da RN-004 (ou ADR aprovando).
- [ ] Nenhuma página criada sem passar pelo endurecimento central.
- [ ] Nada que a dona trouxe foi trocado ou removido sem pedido.
- [ ] MEDICOES.md atualizado se a mudança mexe em desempenho.

## Histórico

- 2026-12-14 · v21 · pedido da dona: RN-190 (proxy por grupo), RN-191 (nada do grupo sai fora do proxy) e RN-192 (cada grupo é um computador diferente) novas, seção 3.1; RN-002, RN-004 e RN-130 alteradas para caber nelas; RN-055 alterada (live aberta de conta desligada também impede o PC de dormir: com só lives abertas o PC podia dormir e as lives paravam). ADR 0017.- 2026-12-06 · v20 · pedido da dona (Aurelion não entrou nos sorteios de Eograde e EnfermeiroDeUBS): RN-103 alterada (sorteio novo do mesmo canal logo depois do anterior é reconhecido pela confirmação perdida ou pela contagem regressiva do cartão; página da live que não responde em 30 s não prende o sorteio).
- 2026-12-06 · v19 · pedido da dona (live do gratis150ml encerrada há horas seguia ativa): RN-096 alterada (leitura da página com limite de 20 s; a live tocando confere o estado público do canal a cada 5 min e, offline duas vezes seguidas, recarrega a página para a leitura normal decidir) e tabela 7.1; RN-045 detalhada (conta ou live que abre ou fecha atualiza o consumo sem esperar o próximo ciclo).
- 2026-12-05 · v18 · auditoria de desempenho pedida pela dona: RN-103 alterada (procura sorteios novos na hora e depois a cada 5 min, não mais a cada 20 s; cancelamento na hora; limitação dos sorteios de menos de 5 min); RN-045 detalhada (2 s com o Painel aberto, 5 s fora dele); RN-182 nova (estado só quando muda, medição no ritmo da tela, relógio do painel direito).
- 2026-12-04 · v17 · RN-103 corrigida: o "!sorteio" vai exato (na Kick saía "!sorteio!sorteio"), o nome do canal sai da frase do cartão e o link da Kick mantém o "_".
- 2026-12-04 · v16 · pedido da dona: RN-103 e RN-001 alteradas (segue o canal antes do "!sorteio" quando a conta ainda não segue).
- 2026-12-04 · v15 · pedido da dona: RN-103 nova (entrar sozinha nos sorteios das lives anunciados no jogo, por conta, desligada); RN-001 e RN-090 com essa exceção.
- 2026-12-04 · v14 · pedido da dona: RN-093 alterada (o player da live recebe a playlist só com a qualidade escolhida, na página oculta, no painel e no "Mostrar") e RN-098 (a leitura das qualidades fica ligada).
- 2026-12-04 · v13 · pedido da dona: RN-096 alterada (live com indício de offline por 3 min é dada como encerrada: marca de offline com a live de outro canal tocando, ou nenhum vídeo ao vivo tocando) e tabela 7.1.
- 2026-12-04 · v12 · pedido da dona: RN-094 alterada (a live aberta no painel e no "Mostrar" segue a qualidade da página oculta).
- 2026-12-03 · v11 · pedidos da dona: RN-090 alterada (resgata sozinho o bônus das lives da Twitch, a cada 5 min) e RN-001 com essa exceção; RN-096 alterada (vitrine de canais ao vivo da página do canal offline não segura a live como tocando); RN-094 alterada (qualidade mostrada é a real do vídeo; fora da escolhida, aplica de novo a cada 10 min no máximo).
- 2026-12-03 · v10 · pedido da dona: RN-178 nova (trocar de conta ou de grupo pela interface deixa o teclado no jogo).
- 2026-12-03 · v9 · pedidos da dona: RN-102 nova (lives continuam com o jogo desligado, por conta, desligada); RN-096 alterada (vídeo gravado tocando na página do canal = live encerrada; sinais de ao vivo de outros canais não contam); RN-092, RN-097 e tabela 7.1 com a exceção da RN-102; RN-177 alterada (lista de opções não prende o teclado; passar o mouse pela interface não tira o teclado do jogo).
- 2026-12-03 · v8 · auditoria e pedidos da dona: RN-021 (aceleração pelo botão direito) e RN-093 a RN-099 (menor qualidade disponível, conferência da qualidade, qualidade manual sem forçar, estado lido da live, temporizadores, live leve, tempo assistido) novas; seção 7.1 (estados da live) e "O que entra neste livro" novas; RN-020, RN-083, RN-084, RN-085 (Menor disponível como padrão de instalações novas, recargas com a qualidade vigente), RN-088, RN-089 e RN-090 (exceção só da qualidade) alteradas; RN-002 e RN-154 detalhadas para bater com a implementação (identidade das contas, das lives e exceção do Firefox no login do Google em janela do Electron).
- 2026-12-01 · v7 · pedidos da dona: RN-020 nova (aceleração por hardware por conta, desligada), RN-177 nova (Alt+Tab volta para o jogo); RN-014, RN-033 (reabre só as contas que estavam ligadas) e RN-036 (arrastar com o mouse, também recolhida, e Alt+↑/↓) alteradas; RN-066 (navegador das contas caiu) alterada na revisão.
- 2026-11-28 · v6 · pedidos da dona: RN-092 nova (nada aberto escondido); RN-154 (todo login no motor do Edge) e RN-008 (painéis recolhidos) alteradas.
- 2026-11-28 · v5 · pedidos da dona: RN-008 (personalizável), RN-045 (detalhamento), RN-051 (conta segue o grupo), RN-052 (5 s, foto proporcional), RN-058 (Otimizar sozinho por conta, por tempo ou RAM), RN-080 (janela de lives e links), RN-112 (avisos lidos ao abrir) e RN-176 (trocar de conta já foca) alteradas.
- 2026-11-27 · v4 · pedidos da dona: RN-030 (grupo novo ligado), RN-051/052 (Economizar padrão, foto não desenha entre fotos), RN-111 (avisos discretos), RN-154 e RN-002 (identidade Edge desde o início) e RN-007 (teclado volta à interface) alteradas.
- 2026-11-27 · v3 · pedidos da dona: RN-008 nova (painel direito); RN-018 (fica no link atual), RN-058 (nada recarrega sozinho sem ela ligar) e RN-154 (Google vê o Edge comum) alteradas; RN-045 (RAM e CPU como no Gerenciador de Tarefas) alterada.
- 2026-11-27 · v2 · pedidos da dona: RN-007, RN-037, RN-038, RN-058 novas; RN-002, RN-036 e RN-154 alteradas.

- 2026-11-26 · v1 · criação a partir do prompt-mestre v2 (RN-001 a RN-181).
