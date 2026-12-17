# Teste manual

Roteiro do que depende de sites reais, contas reais ou do hardware e não dá para automatizar (Seção 15.1). Tempo: ~1 h.
Preencha **Resultado** com ✅, ❌ (e o que aconteceu) ou ⏳ (não feito).

Execução de 2026-11-26 (assistente, no PC da dona, sem contas reais): os itens que não precisam de login foram conferidos; os que precisam das contas da dona ficaram ⏳ para ela.

| # | Item | Como | Resultado |
|---|---|---|---|
| 1 | Instalador no Windows 11 | `dist\HDeck-Setup-<versão>.exe`; instala sem admin, atalho no menu Iniciar, abre | ⏳ dona (o executável empacotado abriu a interface em teste automático: `tests/seguranca`) |
| 2 | Instalador no Windows 10 22H2 | Mesmo do item 1 numa máquina Windows 10 | ⏳ dona |
| 3 | Desinstalar | Pergunta se apaga os dados; "Não" mantém `%APPDATA%\HDeck` | ⏳ dona |
| 4 | Atualização | Publicar uma versão maior no GitHub Releases; o app baixa e mostra "Reiniciar agora"; com contas ligadas não reinicia sozinho | ⏳ dona (comportamento coberto por `tests/integracao/atualizador.test.ts`) |
| 5 | Login real em pokeidle.io | Adicionar 2 contas, entrar com logins diferentes, fechar e abrir o app: cada uma continua com o seu | ⏳ dona |
| 6 | Login real no NarutoIdle (local) | Mesmo do item 5 | ⏳ dona |
| 7 | Twitch: qualidade 160p | Ligar uma live; "Mostrar" e conferir no player que está em 160p | ⏳ dona (agora a qualidade padrão é "Menor disponível": ver item 39) |
| 8 | Twitch: tempo assistido conta | Deixar 30 min escondida; os pontos do canal sobem | ⏳ dona (com a live falsa: 60/60 s contados, ADR 0004) |
| 9 | Twitch: raid | Num canal que faz raid, a live volta ao canal cadastrado | ⏳ dona |
| 10 | Twitch: live encerrada e volta | Live encerra → sai da memória como "encerrada"; com "Ligar de novo", volta quando o canal entra ao vivo | ⏳ dona |
| 11 | Kick: itens 7 a 10 | Mesmo roteiro na Kick (os seletores da Kick em `dados/lives-seletores.json` ainda não foram conferidos num canal real; ver também o item 40) | ⏳ dona |
| 12 | Login com Google | Num jogo com "Entrar com Google": se o Google recusar, a conta mostra a orientação de usar outro método | ⏳ dona |
| 13 | Suspensão real do PC | Ligar contas, suspender, acordar: recarregam aos poucos depois que a internet volta | ⏳ dona |
| 14 | Dois monitores com escalas diferentes | Conta solta no segundo monitor (125%/150%); fechar e abrir o app: a janela volta no mesmo lugar | ⏳ dona |
| 15 | Notificação do Windows | Configurações → Avisos → testar; clicar leva à conta | ⏳ dona |
| 16 | Discord e Telegram reais | Colar o webhook / token + chat id, "Testar" chega | ⏳ dona (servidor falso: ok nos testes) |
| 17 | Sem internet | Desligar o Wi-Fi 6 min: aviso "Sem internet"; ao voltar, só as contas que caíram recarregam | ⏳ dona |
| 18 | Bandeja | Fechar no X → bandeja; menu: Mostrar, Modo econômico, Silenciar, Pausar avisos 1 h, Sair (confirma com contas ligadas) | ⏳ dona |
| 19 | Iniciar com o Windows | Ligar a opção e "Abrir na bandeja"; reiniciar o PC: abre só na bandeja | ⏳ dona |
| 20 | Memória com a conta logada | Uma conta do pokeidle logada por 2 h: anotar a RAM no Painel antes e depois de "Otimizar" | ⏳ dona |
| 21 | Login com Google (correção) | "Entrar com Google" no jogo: a tela de "navegador não seguro" não aparece mais (no motor WebView2 a conta se apresenta como o Edge comum na página do Google) | ⏳ dona |
| 22 | Cloudflare "sou humano" (motor WebView2) | Abrir o pokeidle numa conta e fazer o login: a verificação do Cloudflare passa. Cada conta precisa entrar de novo uma vez depois desta versão | ⏳ dona |
| 23 | Conta solta e grupo em janela própria (WebView2) | Soltar uma conta, mover a janela, fechar: a conta volta para a principal sem recarregar. Listas suspensas do jogo abrem no lugar certo depois de mover a janela | ⏳ dona |
| 24 | Fica no link atual (RN-018) | Ir para outra tela do jogo, desligar e ligar a conta, fechar e abrir o HDeck, "Otimizar": a conta volta na mesma tela, não no endereço inicial | ⏳ dona |
| 25 | Sem recarga sozinha (RN-058) | Deixar a conta jogando 2 h com outra tela por cima: nada recarrega (o histórico do painel direito mostra qualquer recarga com o motivo) | ⏳ dona |
| 26 | RAM e CPU (RN-045) | Comparar o painel direito e a barra de título com o Gerenciador de Tarefas: números próximos, atualizando a cada 2 s | ⏳ dona |
| 27 | Atalhos do instalador | Instalar: aparece o HDeck na área de trabalho e no menu Iniciar | ⏳ dona |
| 28 | CPU com várias contas (Economizar) | 3 contas, modo econômico ligado: a CPU do HDeck fica perto da de uma conta só; as fotos seguem atualizando e o jogo segue rodando nas contas em foto | ⏳ dona |
| 29 | Login com Google no site do jogo | "Entrar com Google" no pokeafk: volta logado | ⏳ dona |
| 30 | Teclado depois de mexer no jogo | Clicar no jogo, depois criar/apagar grupos e contas e digitar nos nomes: o texto entra e os botões funcionam com um clique | ⏳ dona |
| 31 | Gerenciador de Tarefas | Abrir o Gerenciador de Tarefas: o grupo "HDeck" deve trazer o motor e os processos do Edge das contas (se aparecerem separados como "hdeck-motor", avisar) | ⏳ dona |
| 32 | Painel direito personalizado | Personalizar: tirar e pôr blocos e botões, arrastar a ordem; fechar e abrir o app mantém | ⏳ dona |
| 33 | Lives pelo jogo | Clicar numa live da Twitch/Kick dentro do jogo: abre na janela de lives, na conta certa | ⏳ dona |
| 34 | Miniaturas | "Principal + miniaturas": cada miniatura mostra a tela inteira do jogo, reduzida | ⏳ dona |
| 35 | Alt+Tab volta para o jogo (RN-177) | Jogar, Alt+Tab para outro programa, Alt+Tab de volta e apertar "B" (inventário) sem clicar: o jogo abre o inventário. Com o cursor num campo de texto do HDeck, o campo continua recebendo o texto | ⏳ dona |
| 36 | Aceleração por hardware (RN-020) | Editar uma conta, ligar "Aceleração por hardware", reiniciar o HDeck: a conta volta **logada** e mais fluida; o Gerenciador de Tarefas mostra um processo de GPU do Edge a mais. Desligar e reiniciar: continua logada | ⏳ dona |
| 37 | Reabrir só as ligadas (RN-033) | Grupo com 3 contas, desligar 2, fechar e abrir o HDeck: só a que estava ligada abre | ⏳ dona |
| 38 | Arrastar contas (RN-036) | Na barra lateral (aberta e recolhida), arrastar uma conta para cima e para baixo no grupo: a ordem muda na hora, sem perguntar; para outro grupo, pergunta | ⏳ dona |
| 39 | Menor qualidade disponível na Twitch (RN-093) | Instalação nova (ou Qualidade = "Menor disponível"). Ligar a live de um canal que tem 160p e de um que **não** tem (ex.: canal pequeno sem transcodificação, ou que começa em 360p30): na janela de lives aparece "Tocando · 160p30" num e "· 360p30" (ou a menor dele) no outro; "Mostrar" e conferir no menu de qualidade do player | ⏳ dona |
| 40 | Qualidade na Kick (RN-093/RN-095) | Mesmo do item 39 num canal da Kick. **Conferir se a Kick respeita a chave `stream_quality`** do armazenamento local (formato gravado: só a altura, ex. `360`): se a janela de lives não mostrar a qualidade ou o player ficar em outra, anotar a chave e o valor que a Kick usa (F12 → Application → Local Storage → kick.com) para corrigir `dados/lives-seletores.json` | ⏳ dona |
| 41 | Tempo assistido com a menor qualidade e modo econômico (RN-099) | Live escondida 30 min em "Menor disponível" com o modo econômico ligado: os pontos do canal sobem como no item 8. Se não subirem, a economia é um defeito (não usar) | ⏳ dona |
| 42 | Aceleração pelo botão direito (RN-021) | Botão direito numa conta (lateral aberta e recolhida): o painel tem "Aceleração por hardware" com a explicação. Ligar numa conta já aberta: aparece "Vale quando o HDeck reiniciar". Reiniciar: a conta volta **logada**, com o processo de GPU do Edge; as outras contas não mudaram | ⏳ dona |
| 43 | Trocar opções das lives durante a espera (RN-097) | Com "Ligar de novo" e uma live encerrada: desligar a opção (a live não reabre mais); ligar de novo com intervalo de 30 min (confere em até 30 min do encerramento) | ⏳ dona (coberto por testes automáticos com o relógio falso) |
| 44 | Live encerrada na Twitch e na Kick (RN-096) | Uma live ligada encerra de verdade: em até 30 s ela fica "encerrada" (com aviso), mesmo que a página vá para o canal tocando um vídeo anterior. Uma live ao vivo continua "tocando" com anúncio passando | ⏳ dona |
| 45 | Lives continuam com o jogo desligado (RN-102) | Na janela de lives, ligar a opção numa conta e desligar o jogo dela: as lives continuam abertas (RAM das lives na conta). Desligar a opção: as lives fecham. Reabrir o HDeck com a conta desligada: as lives abrem | ⏳ dona |
| 46 | Alt+Tab com a tecla do jogo (RN-177) | Clicar no jogo, Alt+Tab para outro programa e de volta, apertar "B" sem clicar: o jogo responde. Repetir depois de clicar num botão e numa lista da interface, e passando o mouse pela barra lateral até o jogo | ⏳ dona |
| 47 | Trocar de conta pela barra lateral (RN-178) | Com a barra recolhida, clicar na miniatura de outra conta e apertar "B" sem clicar no jogo: o jogo da conta nova responde. Repetir trocando de grupo | ⏳ dona |
| 48 | Sorteio a cada 5 min num sorteio real (RN-103) | LoL Idle com a opção ligada numa conta: ao ligar a opção, o registro mostra uma leitura na hora; com um sorteio anunciado, a conta entra (aviso "entrou no sorteio") em até 5 min | ⏳ dona |
| 49 | Desligar o sorteio no meio (RN-103) | Durante uma participação real (live do sorteio aberta), desligar a opção: nenhum "!sorteio" a mais no chat público, a live criada some da lista, nenhum aviso de falha | ⏳ dona |
| 50 | Aceleração por hardware no jogo real (RN-020) | Com o Gerenciador de Tarefas na aba Detalhes (colunas GPU, Mecanismo da GPU, Memória dedicada da GPU): a mesma conta logada com e sem aceleração, selecionada e em segundo plano. Comparar com a bancada (cenário F, `docs/MEDICOES.md`) | ⏳ dona |
| 51 | Uso longo (RN-182) | HDeck aberto 24 h com as contas de sempre: a memória da interface (processo "HDeck" da interface no Gerenciador de Tarefas) não cresce sem parar | ⏳ dona |
| 52 | Proxy do grupo (RN-190) | `⋯` do grupo → Rede e dispositivo: colar o proxy, Testar (aparece o IP, o lugar e o fuso do proxy), Salvar. Numa conta do grupo, abrir `https://browserleaks.com/ip`: o IP é o do proxy | ⏳ dona |
| 53 | Nada sai fora do proxy (RN-191) | Com o proxy salvo, abrir `https://browserleaks.com/webrtc` e `https://browserleaks.com/dns` numa conta do grupo: nenhum IP do PC nem DNS do provedor. Desligar o proxy no painel do vendedor (ou pôr uma porta errada): as contas do grupo mostram erro de rede, não carregam pelo IP do PC, e chega o aviso "Proxy do grupo sem resposta" | ⏳ dona |
| 54 | Dois grupos, dois computadores (RN-192) | Abrir `https://browserleaks.com/canvas` (e `/javascript`) numa conta de cada grupo: a assinatura do canvas, os núcleos, a memória e a versão do Windows mudam entre grupos e ficam iguais ao recarregar no mesmo grupo. Login com Google e a verificação do Cloudflare continuam passando | ⏳ dona |
| 55 | Mudar a conta de grupo (RN-191) | Com a conta desligada, arrastar para um grupo com proxy e ligar: abre logada e pelo proxy. Ligada: fecha e reabre no grupo novo (se ela já tinha aberto noutro grupo nesta execução, só abre depois de reiniciar o HDeck) | ⏳ dona |
| 57 | Placa de rede (RN-193) | Com o PC no cabo, ligar o roteador do celular e conectar o Wi-Fi do PC nele. Em *Rede e dispositivo* do grupo, escolher o Wi-Fi: aparece o IP da operadora do celular; `https://browserleaks.com/ip` numa conta do grupo mostra esse IP e as outras contas mostram o do cabo. Desligar o roteador do celular: o grupo fica sem internet (as outras seguem). Se o Wi-Fi do PC cair sozinho quando o cabo está ligado, no Editor de Política de Grupo: Rede → Gerenciador de Conexões do Windows → "Minimizar o número de conexões simultâneas" = Desabilitado (ou 0) | ⏳ dona |
| 58 | Wi-Fi só do grupo (RN-194) | Com o PC no cabo e o Wi-Fi do Windows **desconectado**, ligar o roteador do celular. Em *Rede e dispositivo* do grupo, escolher o Wi-Fi, a rede do celular e a senha, *Conectar*: o Windows pede administrador uma vez; aparece o IP da operadora. O ícone de rede do Windows continua no cabo, e `https://browserleaks.com/ip` fora do HDeck mostra o IP de casa. Desligar o roteador do celular e religar: o grupo volta sozinho em até 30 s. Fechar o HDeck: o Wi-Fi desconecta | ⏳ dona |
| 59 | Automação da PokeAFK com mouse real (RN-195) | Em *Automações* → *Executar agora*, confira que o painel fecha sozinho, a conta aparece ao vivo e o cursor se move visivelmente até cada botão e que os cliques abrem mapa, rota, contas e guia; a rota termina e a caça liga. Durante o movimento, alterne para outro aplicativo: o clique deve ser cancelado e nenhum clique pode atingir o outro app. Volte ao HDeck (ou fique 10 s sem mexer no PC): a rotina continua sozinha; *Parar* interrompe. Agendar para daqui a 2 min com o HDeck minimizado: ele abre e roda no horário | ⏳ dona |
| 56 | Lives com o jogo desligado e o PC sem mexer (RN-055/RN-102) | Só lives abertas (todas as contas com o jogo desligado e a opção ligada), deixar o PC parado além do tempo de suspensão do Windows: o PC não dorme e as lives seguem tocando | ⏳ dona |

## Observações
- A contagem real do tempo assistido (itens 8 e 41) é o maior risco: se não contar com a página offscreen, trocar para o plano B do ADR 0004. O servidor falso só prova que o player continua tocando, não que a Twitch/Kick conta.
- Compatibilidade com o Windows 10 22H2 (item 2) e com escalas de monitor diferentes (item 14) só fica comprovada depois desses itens; a CI roda no Windows Server (windows-latest).
- Os seletores da Twitch e da Kick mudam com o tempo; se um item falhar, corrigir `src/shared/dados/lives-seletores.json` (sem mexer em código).
