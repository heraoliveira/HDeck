# ADR 0017 · Rede (proxy) e dispositivo por grupo

**Data:** 2026-12-14 · **Estado:** aceita (pedido da dona) · **Altera** a regra inegociável 3 do prompt-mestre ("sem proxy, VPN ou disfarce de navegador") e as ADR 0002/0014 na parte da rede das contas

## Pedido
1. Cada grupo pode ter um proxy, e **todas** as contas do grupo só conectam por ele, sem nenhuma possibilidade de sair fora.
2. Sem escolha da dona: cada grupo é identificado como um dispositivo diferente ("cada grupo um computador diferente"), além do proxy.

## Decisão

### Um navegador por grupo
O WebView2 só aceita proxy por **ambiente** (processo do navegador, pasta de dados), não por perfil nem por página. Então cada grupo passa a ter o próprio ambiente, numa pasta própria: `%APPDATA%\HDeck\WebView2-g-<grupo>` (e `…-Aceleracao` para as contas com aceleração por hardware, RN-020). Isso também separa o que é do navegador inteiro e não da conta: o "Local State", os caches de GPU e de shaders, os processos de rede e de GPU. Custo: um processo de navegador e um de rede a mais por grupo ligado (algumas dezenas de MB cada; ver `docs/MEDICOES.md` quando a bancada rodar).

Os perfis das contas mudam de pasta sozinhos na primeira vez que abrem (as pastas antigas `WebView2` e `WebView2-Aceleracao` nunca mais abrem um navegador; servem só de origem). O mesmo mecanismo da ADR 0014 (mover a pasta do perfil quando o perfil não foi aberto nesta execução, com a mesma chave dos cookies em todas as pastas) vale para mudar de grupo. Se não der para mover agora (a conta mudou de grupo depois de abrir nesta execução), a conta **não abre** até reiniciar: abrir onde está seria abrir na rede do grupo antigo.

### Uma ponte de rede por grupo (`adaptadores/node/ponte-proxy.ts`)
O Chromium não manda usuário e senha para proxy SOCKS5, e proxy HTTP com senha no WebView2 pede a senha página a página. Por isso o navegador do grupo não fala com o proxy: fala com uma **ponte** (um proxy HTTP local, `127.0.0.1:<porta aleatória>`) no processo principal do HDeck, e a ponte fala com o proxy do grupo (CONNECT com `Proxy-Authorization` para HTTP; RFC 1928/1929 para SOCKS5, mandando o **nome** do site para o proxy resolver).

- A ponte **nunca** conecta direto quando o grupo tem proxy: falhou o proxy, a conexão falha (502 para o navegador).
- Trocar o proxy troca só a saída da ponte e fecha as conexões abertas; a porta da ponte não muda durante a execução, então o navegador do grupo não precisa reabrir.
- Grupo sem proxy usa a mesma ponte, saindo direto. Assim pôr e tirar o proxy nunca reinicia o navegador do grupo.
- Erro "o site não respondeu ao proxy" (SOCKS5 código ≠ 0, HTTP 5xx) não conta como falha do proxy; 3 falhas do proxy seguidas viram o aviso "Proxy do grupo sem resposta" (RN-191).

Achado na implementação: `createConnection` nas opções de `http.request` é **ignorado** quando há agente, e `agent: false` cria um agente padrão, que conecta direto. O teste de integração pegou isso (o pedido saía direto com o proxy desligado). A ponte troca a conexão no próprio agente.

### Argumentos do navegador do grupo (`nucleo/rede/proxy.ts`)
- `--proxy-server=http://127.0.0.1:<porta>` e `--proxy-bypass-list=<-loopback>`: tudo, até localhost, vai para a ponte.
- `--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"`: o navegador não consegue resolver nome nenhum sozinho. Com proxy não precisa (quem resolve é a ponte/proxy); se algum caminho tentasse sair direto, nem o DNS sairia.
- `--disable-quic`: QUIC é UDP e não passa por proxy.
- `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`: WebRTC sem UDP fora do proxy (não revela o IP do PC nem o da rede local).

### Lives e o resto que fala com a internet em nome de uma conta
- Sessões das lives (`persist:live-<conta>`): `session.setProxy` para a ponte do grupo da conta antes de qualquer carga (página oculta, painel, "Mostrar", login do Electron) e `setWebRTCIPHandlingPolicy('disable_non_proxied_udp')` em cada página.
- Estado público do canal (RN-096) e ping do jogo (RN-130): sessões só em memória apontadas para a ponte do grupo.
- O HDeck em si (atualização, Discord, Telegram) não usa proxy: não fala com os jogos nem com as contas.

### Dispositivo do grupo (`nucleo/rede/dispositivo.ts`)
Uma semente de 32 hex por grupo (sorteada ao criar; os grupos que já existiam ganham uma na migração) gera sempre o mesmo "computador":
- client hints: versão do Windows (10 = `10.0.0`; 11 = `14.0.0`, `15.0.0` ou `19.0.0`). A **versão do navegador nunca muda**: mentir a versão é fácil de pegar, e foi o que fez o Cloudflare recusar o Electron (ADR 0014);
- `navigator.hardwareConcurrency` (4, 6, 8, 12 ou 16; pelo CDP `Emulation.setHardwareConcurrencyOverride` e na página) e `navigator.deviceMemory` (4 ou 8);
- ruído mínimo e fixo por grupo no que o site **lê de volta**: `getImageData`, `toDataURL`/`toBlob` (numa cópia: o canvas da página não muda), `readPixels`, `AudioBuffer.getChannelData`/`copyFromChannel`, `AnalyserNode.getFloatFrequencyData`. Leituras de menos de 64 pixels não são tocadas (jogo que identifica o clique pela cor do pixel). As funções trocadas mantêm `toString`, `name` e `length` das nativas;
- fuso horário da saída do proxy (`Emulation.setTimezoneOverride`), lido no teste do proxy (ipinfo.io pelo próprio proxy). Sem proxy, o fuso do PC.

O script roda no mundo da página, no começo de cada documento e nos iframes (`AddScriptToExecuteOnDocumentCreatedAsync`; nas lives, `Page.addScriptToEvaluateOnNewDocument` pelo depurador do Electron, que agora fica preso à página — a captura das playlists, ADR 0015, para de soltar o depurador e só desliga o `Fetch`). Isso muda a ADR 0014 ("nada é injetado no mundo da página"): é a única exceção, e ela não roda em `challenges.cloudflare.com` nem no login do Google.

## Placa de rede por grupo (RN-193, mesmo dia)
Pedido da dona: um grupo sai pelo Wi-Fi ligado ao roteador do celular (4G) com o PC no cabo, e **nunca** pela rede do PC.
- A ponte prende cada conexão de saída ao IPv4 da placa escolhida (`localAddress`). No Windows (modelo de host forte no envio, o padrão desde o Vista), um pacote com o endereço de uma placa só sai por ela: sem rota nela, a conexão falha — não muda de placa.
- O DNS também sai pela placa: `dns.Resolver` com `setLocalAddress` no IP dela, consultando 1.1.1.1, 8.8.8.8 e 9.9.9.9 (o navegador do grupo não resolve nomes sozinho, RN-191).
- Sem endereço na placa (desligada, celular sem roteador, endereço 169.254.x.x) = erro, nunca a rota padrão.
- Wi-Fi pode reconectar sozinho noutra rede conhecida (o roteador de casa, que é a rede do PC). Por isso a placa Wi-Fi fica presa ao SSID em que estava quando foi escolhida: o HDeck lê `netsh wlan show interfaces` a cada 5 s; noutra rede, nada sai, e qualquer troca de rede fecha as conexões abertas pela placa.
- Só IPv4 (o endereço IPv6 da placa não é usado; destino só com IPv6 falha).
- Para o Wi-Fi ficar ligado junto com o cabo, o Windows não pode desconectá-lo sozinho (política "Minimizar o número de conexões simultâneas"); ver `docs/TESTE-MANUAL.md`.

## Proxy residencial que não deixou entrar no pokeAFK (mesmo dia)
A tela de login abriu pelo proxy, mas o login deu "Sem conexão com o servidor". No código do jogo, essa frase sai quando o WebSocket do canal (`wss://c1…c32.pokeafk.io`) cai **antes** da resposta do servidor; o bloqueio de proxy do jogo é outro (código `vpn`, com outra mensagem). Ou seja: a conexão do canal não abriu ou caiu, e não houve recusa explícita por proxy. Causas prováveis, nesta ordem: proxy **rotativo** (um IP por conexão: a página, a verificação do Cloudflare e o canal saem de IPs diferentes), limite de conexões simultâneas do plano do proxy, ou o vendedor bloqueando portas/WebSocket. O HDeck agora mostra a operadora do IP, avisa proxy rotativo no teste e guarda as conexões que falharam (destino e motivo) para o próximo diagnóstico. Os registros do HDeck (`main.log`) pararam de ser escritos em 28/11 no PC da dona; o `rede.log` é escrito à parte.

## Wi-Fi conectado pelo HDeck (RN-194)
Prender o grupo à placa (RN-193) não bastava: para a placa Wi-Fi ter rede, a dona tinha de conectar o Wi-Fi pelo Windows, e o Windows passa a tratar aquela rede como do PC. Agora o HDeck conecta a placa com `netsh wlan` num perfil com o nome da rede, em modo manual, (o Windows nunca conecta sozinho) e, antes, isola a placa uma vez, com a permissão de administrador: métrica de rota 5000 (o Windows escolhe a rota padrão pela menor métrica, então o PC continua no cabo), sem IPv6 (o Windows prefere IPv6 a IPv4, e o cabo pode não ter IPv6), DNS apontando para o próprio PC, 127.0.0.1 (a resolução "multi-homed" do Windows perguntaria também pela placa; "nenhum DNS" numa rede automática faz o Windows voltar ao DNS do roteador) e a política `fMinimizeConnections = 0` (o Windows não derruba o Wi-Fi por estar no cabo). O tráfego do grupo sai pela placa porque o Windows usa o modelo de host forte: conexão presa ao IP da placa só sai por ela, qualquer que seja a métrica. Limite: se o cabo cair, o Windows passa a usar a rota do Wi-Fi para o PC (é a única que sobra); com o HDeck fechado a placa fica desconectada. Alternativas descartadas: rotear o grupo por uma máquina virtual ou por um driver de filtro (pesado e frágil) e trocar a rede do PC inteiro (é o que a dona não quer).

## Consequências
- Todo o tráfego das contas e das lives passa pelo processo principal do HDeck (a ponte). Copiar bytes entre sockets no Node é barato (sem cópia em JavaScript, só `pipe`), mas um trabalho síncrono longo no processo principal atrasaria a rede das contas; se a bancada mostrar isso, a ponte vai para um `utilityProcess` sem mudar mais nada.
- Um navegador por grupo ligado (mais memória, ver acima). Grupo desligado não tem navegador aberto.
- A senha do proxy não entra no backup (só DPAPI, como o webhook do Discord): ao restaurar noutro PC, o grupo fica sem rede até a dona digitar a senha de novo — nunca sai sem o proxy.

## O que continua igual em todos os grupos (limites conhecidos)
São do PC de verdade, e mudá-los exigiria um navegador modificado:
- resolução e escala da tela (as páginas medem a janela; mentir a tela quebra o layout dos jogos);
- fontes instaladas;
- assinatura da conexão TLS/HTTP2 do Edge (é a mesma de todo Edge da mesma versão, então não identifica o PC);
- o endereço de internet da casa, sem proxy nem outra placa de rede;
- service workers e shared workers (núcleos e memória reais), e os workers das lives criados com a captura da playlist desligada.

## Provas
- `tests/integracao/ponte-proxy.test.ts`: SOCKS5 e HTTP com senha, nome resolvido pelo proxy, proxy fora do ar ou senha errada = 502 e **nenhuma** conexão chega ao site, aviso de queda e de volta, troca de proxy fecha os túneis, o teste do proxy vai pelo proxy.
- `tests/unidade/rede.test.ts`: leitura dos formatos de proxy, argumentos do navegador, distribuição e estabilidade dos dispositivos, o script num "navegador" mínimo (valores trocados, ruído fixo, 1 pixel intocado, funções com cara de nativas, nada mexido no Cloudflare e no Google).
- `tests/unidade/rede-grupos.test.ts`: núcleo (semente por grupo, proxy aplicado e contas reabertas, conta que muda de grupo fecha e reabre, ping e estado do canal pela rede do grupo).
- No Windows, a conferir pela dona (`docs/TESTE-MANUAL.md`): o IP mostrado pelo teste, `https://browserleaks.com/ip` e `/webrtc` numa conta do grupo com proxy, e o login do Cloudflare/Google continuando a passar.

## Reforço do dispositivo (2026-12-27)
Pedido da dona: grupos na mesma rede individualizados ao máximo. Medido no Chromium 159 (a versão do WebView2 dela), com 12 grupos simulados, o que havia não bastava: só 4 assinaturas de canvas e 6 de áudio diferentes. O ruído do canvas caía em pixels transparentes, que voltam ao original ao virar imagem, e o do áudio mexia em 8 amostras, quase sempre fora do trecho lido. Mudou:
- **Desenho:** o ruído vai para onde o desenho varia (bordas), e nunca para área transparente ou lisa. **Áudio:** o volume lido muda em até 0,002%, um valor por grupo.
- **Workers:** o motor segura cada worker novo (`Target.setAutoAttach`, só do tipo `worker`), põe o mesmo script e solta sem esperar resposta. O script não lê `location` num worker: ele ainda não existe nesse ponto e o Chromium cai (medido).
- **Placa de vídeo:** nome no WebGL e no WebGPU, de uma lista de placas comuns para cada número de núcleos. Os limites do WebGL continuam os reais.
- **Marcas das client hints:** a lista era fixa (`Not.A/Brand` 24) e não batia com a versão do Edge, o que deixava todos os grupos com a mesma marca errada. Agora sai da conta do próprio Chromium.
- **IPv4:** com IPv6 na casa, a ponte direta podia sair pelo endereço IPv6 do PC, igual em todos os grupos. Em IPv4 os sites só veem o do roteador.
- **O que um aparelho mostra só à rede da casa** (endereço MAC, nome na rede, IP local) não chega a site nenhum, então não há o que mudar por grupo.

Os grupos que já existiam continuam com o Windows, os núcleos e a memória que tinham (o resto sai de um gerador à parte).
