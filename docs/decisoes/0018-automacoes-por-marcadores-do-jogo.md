# ADR 0018 · Automações dirigidas pelos marcadores do próprio jogo

- **Data:** 2026-12-16
- **Regras:** RN-195 (RN-142, RN-140)

## Contexto
A dona quer uma rotina diária na PokeAFK: rota automática de Kanto e caça "Mais segura" na conta principal e nas três vinculadas, agendada ou na hora. As contas do HDeck ficam quase sempre escondidas (fora da tela ou em foto), em janelas de tamanhos diferentes.

## Decisão
A rotina roda no núcleo (`nucleo/automacoes`) como uma máquina de etapas que lê a tela e clica por **marcadores do próprio jogo** — atributos `data-*` e classes do HTML que o jogo gera (por exemplo `[data-arp="go"]` para "Começar a rota", `.arc .arc-n` para o placar "X de N", `.mc-pick-tag.is-safe` para "Mais segura", `[data-ah-switch]` para trocar de conta) —, e nunca por posição na tela, imagem ou OCR. Cada leitura ou clique é um script curto num mundo isolado da página (o mesmo caminho do "Preencher login"), com gesto de usuário. O placar vem do texto que o jogo publica (o índice e o tamanho da lista da rota), por isso é exato.

A rotina só depende de uma porta pequena (`executar(script)`), então é testada inteira contra uma PokeAFK falsa com os mesmos marcadores (happy-dom), incluindo troca de conta com senha, rota que para, captcha e "Parar".

Senhas: a rotina usa o login salvo da conta (RN-140) e só enquanto o cofre está aberto; nenhuma senha vai para a config, o registro ou o resumo.

## Alternativas descartadas
- **Cliques por coordenada (ou por imagem):** quebram com outro tamanho de janela, com a conta escondida e a cada mudança de layout do jogo.
- **Tecla M para o mapa:** depende do foco do teclado na página; o botão do mapa tem marcador próprio.
- **Rota em lista (VIP):** custa ouro e a dona pediu "A pé".

## Consequências
Se o jogo trocar os marcadores, a etapa falha com uma mensagem que diz qual seletor faltou (aparece no resumo), e o conserto é trocar o seletor em `pagina-pokeafk.ts`. A automação não passa por verificação humana: se o jogo pedir captcha, para e avisa.
