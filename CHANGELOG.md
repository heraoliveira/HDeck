# Novidades

## Próxima versão

- **Cada grupo mais individual:** mesmo na mesma rede, cada grupo tem agora a sua placa de vídeo, a sua conexão e uma assinatura de desenho e de áudio só dele (antes, grupos diferentes podiam sair com a mesma). Vale também nos processos em segundo plano das páginas. Sem proxy, os grupos saem só em IPv4, para os sites não verem o endereço IPv6 deste PC. O menu `⋯` do grupo mostra o computador dele. Os jogos podem ver um aparelho novo uma vez, na primeira abertura.

- **Apagar não deixa rastro:** apagar uma conta ou um grupo apaga também os avisos, as métricas e o histórico dele; as pastas que o navegador ainda segura saem na próxima vez que o HDeck abre.

- **Lives mais leves:** a live escondida não baixa mais miniaturas, avatares e emotes, não roda animações, não desenha o chat nem a barra lateral e solta a memória sem uso a cada 10 min. O vídeo continua tocando de verdade na menor qualidade, e a live aberta na janela de lives ou no "Mostrar" continua completa. Vale com o modo econômico das lives ligado.

- **Automações (PokeAFK):** no menu da conta, *Automações* faz a rotina diária: rota automática de Kanto até o fim e caça "Mais segura", na conta principal e nas vinculadas, e volta para a principal. Roda na hora (*Executar agora*) ou todo dia num horário escolhido. Usa o login salvo da conta. Os cliques agora são feitos pelo mouse real do Windows, com o cursor visivelmente se movendo até os alvos. Ao começar, o HDeck fecha o painel, mostra a conta e vem para a frente sozinho; se você estiver usando outro programa, o clique espera você voltar ou ficar 10 s sem mexer no PC.

- **Wi-Fi só do grupo:** ao escolher o Wi-Fi como placa do grupo, o HDeck mostra as redes ao alcance; escolha a do celular, digite a senha e o HDeck conecta o Wi-Fi nela sozinho — sem você conectar pelo Windows e sem o PC sair do cabo. Na primeira vez o Windows pede permissão de administrador para isolar a placa (o PC nunca passa a usar esse Wi-Fi). Se o Wi-Fi cair, o HDeck reconecta; ao fechar o HDeck, ele desconecta.

- Teste do proxy mostra a operadora do IP e avisa quando o proxy troca de IP a cada conexão (rotativo), que derruba o login nos jogos. *Rede e dispositivo* lista as conexões do grupo que falharam (também em `logs\rede.log`).

- **Placa de rede por grupo:** em *Rede e dispositivo*, escolha por qual conexão do PC o grupo sai — por exemplo o Wi-Fi ligado ao roteador do celular, com o PC no cabo. Com o Wi-Fi escolhido, o grupo só sai por ele e só na rede do celular: se o Wi-Fi desligar, ficar sem sinal ou conectar em outra rede (como a de casa), o grupo fica sem internet; nunca usa a rede do PC. Os grupos que já existiam continuam no cabo.

- **Proxy por grupo** (no `⋯` do grupo → *Rede e dispositivo*): SOCKS5 ou HTTP, com usuário e senha; dá para colar o proxy como o vendedor entrega. Com proxy, tudo das contas do grupo sai só por ele — jogo, pop-ups, logins, lives, ping e consulta do canal — e, se o proxy cair, as contas ficam sem internet em vez de sair pela internet do PC (sem DNS, QUIC ou WebRTC por fora). O teste mostra o IP, o lugar e o fuso de saída. Aviso novo quando o proxy de um grupo não responde.
- **Cada grupo é um computador diferente** (automático): navegador próprio por grupo (pasta, cookies e cache próprios) e uma identidade própria para os sites — versão do Windows, núcleos do processador, memória, um ruído fixo no desenho (canvas/WebGL) e no áudio, e o relógio no fuso do proxy. A versão do Edge continua a real, e nada muda nas páginas do Cloudflare e do login do Google. Na primeira vez que cada conta abre depois da atualização, a pasta dela muda de lugar sozinha (o login fica).
- Lives com o jogo desligado: o PC podia dormir quando só as lives estavam abertas (o HDeck só impedia com algum jogo ligado), e aí as lives paravam de contar. Agora live aberta também mantém o PC acordado.

- Desempenho: a interface só é redesenhada quando algo muda (antes recebia o estado inteiro do app a cada 5 s, mesmo parada e sem contas); a medição de RAM e CPU do motor segue o ritmo da tela (2 s com o Painel aberto, 5 s fora dele) em vez de rodar a cada 2 s sempre; o painel direito não acorda mais a cada segundo depois do primeiro minuto.
- Sorteio automático das lives: procura sorteios novos na hora em que a opção é ligada (ou a conta abre) e depois a cada 5 min, em vez de a cada 20 s. Depois que um sorteio é encontrado, o acompanhamento segue a cada 15 s como antes. Desligar a opção no meio para na hora: nada mais é enviado, a live volta ao que era e não fica nada agendado. Um sorteio que dure menos de 5 min pode passar sem participação.
- Bancada de desempenho nova (`pnpm bancada`, só no Windows): mede CPU, memória, GPU e memória de vídeo por processo nos cenários sem contas, uma conta, sorteios, aceleração por hardware e interface.

- Sorteio automático das lives, corrigido na Kick: o HDeck escrevia "!sorteio!sorteio" no chat (o editor da Kick mostra o texto colado com atraso) e o sorteio não aceitava; agora vai só "!sorteio" exato. O nome do canal sai certo também quando o cartão mostra "Sorteio na live de X", e o link da Kick mantém o "_" do nome.
- Lives: nova opção **Entrar sozinha nos sorteios das lives**, por conta (no painel de lives da conta; desligada em todas). Ligada, quando o jogo anuncia um sorteio (ex.: "Sorteio na live de RushBrr" no LoL Idle), o HDeck clica no sorteio, abre a live escondida, segue o canal se a conta ainda não segue (o chat só aceita mensagem de seguidor) e, alguns segundos depois, manda **!sorteio** no chat, espera o jogo mostrar "você está participando" e fecha a live depois, se ela não estava aberta antes. O resultado fica no histórico de avisos.
- Lives: o player recebe só a qualidade escolhida (ex.: só o 160p), na live escondida, no painel da janela de lives e no "Mostrar"; ele não consegue mais subir sozinho para 360p ou outra.
- Lives: uma live que acabou e ficava aberta (a página do canal tocava a live de outro canal, ou não mostrava a marca de offline) é fechada como encerrada em até 3 min; o registro passa a dizer o canal e o que a página mostrou.
- Lives: a live aberta na janela de lives (ou no "Mostrar") usa a mesma qualidade mostrada na lista; se o player abrir noutra, o HDeck corrige com uma recarga.
- Consumo das contas: a medição de RAM e CPU não cai inteira quando um navegador das contas sai, para de responder ou uma página fecha no meio; falhas da medição e contas ligadas sem consumo passam a ficar no registro.
- Corrigido: desligar uma conta com "Lives continuam com o jogo desligado" fazia o HDeck cair e reabrir em ciclo (a limpeza de janelas escondidas fechava as lives que deviam ficar, e a medição seguinte tocava na janela fechada).
- Lives: a qualidade ao lado do nome é a real do vídeo (ex.: mostra 360p se o player subiu sozinho) e, se ficar fora da escolhida por uns 2 min, o HDeck aplica a menor de novo (no máximo a cada 10 min).
- Lives da Twitch: o bônus do chat ("Clique para resgatar um bônus!") é resgatado sozinho, conferindo a cada 5 min em todas as lives abertas e tocando.
- Lives da Twitch: o canal offline que mostra a vitrine de outros canais ao vivo ("AO VIVO") na página inicial não fica mais como "Tocando"; a live é dada como encerrada.
- Trocar de conta ou de grupo pela barra lateral (também recolhida, nas miniaturas) já deixa o jogo da conta escolhida pronto para as teclas, sem precisar clicar nele.
- Nova opção no painel de lives de cada conta: **Lives continuam com o jogo desligado** (desligada em todas as contas). Ligada, as lives da conta ficam abertas, ganhando bônus e pontos, mesmo com o jogo desligado.
- Live encerrada que ia para a página do streamer e parecia ativa agora é reconhecida na hora: na Twitch, o vídeo gravado que a página do canal toca não conta mais como live, e o "AO VIVO" de outros canais (barra lateral, recomendados) é ignorado; na Kick, os sinais de ao vivo e offline foram atualizados para a página atual (o selo "Offline" do player).
- Alt+Tab: passar o mouse pela interface a caminho do jogo não tira mais o teclado do jogo; uma lista de opções usada antes não prende mais o teclado na interface; o motor insiste no foco do jogo durante o primeiro segundo depois de a janela voltar.

- Lives na **menor qualidade que cada canal oferece** (nova opção "Menor disponível", padrão das instalações novas): o HDeck lê as qualidades que a própria transmissão mostra; num canal sem 160p usa 360p30 em vez de deixar o player escolher. A qualidade em uso aparece na janela de lives. Quem já usava o HDeck continua com a qualidade que tinha.
- Qualidade escolhida à mão (160p, 360p, 480p, 720p) que o canal não tem vira a mais próxima abaixo, sem forçar uma que não existe.
- Aceleração por hardware da conta também no botão direito da conta, com aviso quando só vale ao reiniciar.
- Correções nas lives: desligar "Ligar de novo", mudar o intervalo ou ligar a opção com a live já encerrada valem na hora; desligar, remover ou trocar o canal de uma live durante a conferência não a reabre mais; um erro ao ler a página não é mais tratado como live encerrada; com "Desligar a live que encerrar" desligado, a volta da live avisa.
- Uma live que cai ou volta ao canal depois de um raid recarrega com a qualidade configurada agora (antes, a da primeira abertura).
- O "Mostrar" não tira mais o player escondido do modo econômico.
- Instalador da CI só é gerado, não publicado (a publicação é `pnpm publicar`); os testes do executável empacotado agora rodam na CI.

- Alt+Tab de volta para o HDeck já deixa o jogo pronto para as teclas (sem precisar clicar nele antes).
- Aceleração por hardware em cada conta (na edição da conta), desligada por padrão: ligada, o jogo fica mais fluido.
- Ao reabrir o HDeck, um grupo volta só com as contas que estavam ligadas, não com todas.
- Arrastar contas na barra lateral (aberta ou recolhida) para mudar a ordem dentro do grupo; Alt+↑/↓ também.
- Se o navegador das contas cair, ele volta sozinho com as contas logadas.
- Barra dos grupos recolhida: as miniaturas das contas ficam na cor do grupo.
- Ctrl+Tab mais rápido: a foto da conta que sai espera a troca terminar, a foto é processada fora da thread das páginas e o teclado vai direto para a conta nova.
- Lives: o botão da lista desliga de verdade; live clicada no jogo abre a janela já nela; a janela lembra o tamanho; RAM/CPU das lives somam na conta e aparecem por live no painel direito.
- Cada instalador sai com versão nova, e instalar fecha o HDeck antes de trocar os arquivos (a versão velha não fica mais). Os seus dados ficam.
- A live selecionada aparece na janela de lives, com o chat.
- Anti-tremor: o tamanho das contas não muda por diferenças de 1–2 px.
- Janela de lives: depois de conectar a Twitch/Kick, o "Conectar" vira um selo de conectada.
- Painel direito recolhido mostra tudo o que está nele (botões e um ícone por bloco).
- Seleções de Otimizar e Fora da tela no estilo de segmentos do app.
- Login da Twitch/Kick (inclusive com Google) abre no motor do Edge e vale para as lives da conta.
- Nenhuma janela fica aberta escondida: lives, logins e pop-ups fecham de verdade; um zelador confere a cada 30 s.
- Barras laterais recolhidas: contas por grupo e cor à esquerda; botões escolhidos à direita.
- Ícone do HDeck na barra de tarefas.
- Otimizar sozinho por conta: por tempo ou quando a página passa de X MB de RAM; otimizar à mão zera o relógio.
- Painel direito personalizável (tirar, pôr de volta e arrastar blocos e botões).
- Janela de lives com filtro por conta; link de live clicado no jogo abre lá, na conta certa.
- Clique em RAM/CPU na barra de título mostra o consumo de cada parte.
- Miniaturas mostram a tela inteira da conta, na proporção certa.
- Foto das contas a cada 5 s por padrão (bem menos CPU).
- Ctrl+Tab e Ctrl+1…9 já deixam a conta pronta para jogar; abrir os avisos marca como lidos.
- Ícone novo no visual do app; barra de rolagem do jogo não faz mais a tela tremer.
- CPU bem menor: contas em foto ou fora da tela param de desenhar entre as fotos ("Economizar" é o novo padrão; timers e rede seguem).
- Login com Google em sites de jogo: a conta é o Edge comum desde o início (sem trocar no meio do login).
- Avisos: por padrão só o que acontece no jogo ou é importante; ping, memória, lives e limite de contas ficam no histórico.
- Grupo novo já vem ligado.
- Correção: campos que paravam de aceitar texto e botões que pediam dois cliques depois de mexer num jogo.
- RAM e CPU com leitura mais estável.
- A conta fica no link em que estava ao recarregar, otimizar, religar ou reabrir o app.
- Nada recarrega sozinho sem você ligar ("Otimizar sozinho" agora vem desligado).
- Painel da conta à direita, que recolhe e expande: ações, lives, consumo da última hora, Otimizar e histórico.
- RAM e CPU de cada conta medidas como no Gerenciador de Tarefas, a cada 2 s.
- Login com Google: no Google a conta se apresenta como o Edge comum.
- O instalador cria atalho na área de trabalho e no menu Iniciar.
- Correção: a conta aparecia preta e não recebia o mouse; o HDeck ficava aberto sem janela se o Windows não abrisse a chave do cofre.
- **As contas agora rodam no Edge (WebView2)**, num motor próprio do HDeck: a verificação "sou humano" do Cloudflare passa. A interface continua a mesma. Cada conta precisa entrar de novo uma vez (as sessões antigas eram do motor anterior e são apagadas).
- Downloads seguidos na mesma conta voltam a pedir confirmação um por um.

## 2026.11.26

Primeira versão.

- Contas com sessão isolada e persistente, em grupos que ligam e desligam; troca de grupo aos poucos.
- Contas seguem rodando com a janela minimizada, na bandeja ou coberta.
- Visões Grade, Principal + miniaturas, Foco e Painel; divisões de tela, inclusive personalizada; conta e grupo em janela própria.
- Modo econômico com fotos; política fora da tela por jogo; otimização programada (recarga por tempo, por memória e limpeza de cache).
- Saúde das contas: recarga quando a conexão cai, página travada ou fechada, site fora do ar, sem internet e volta da suspensão.
- Lives da Twitch e da Kick escondidas, por conta, com volta ao canal, desligar quando encerra e religar quando volta.
- Avisos no Windows, som, selo, Discord e Telegram; textos vigiados; horário de silêncio; Ping dos jogos.
- Cofre de logins com senha mestra opcional e "Preencher login".
- Backup `.hdeck`, atualização automática pelo GitHub Releases, bandeja e atalhos editáveis.
