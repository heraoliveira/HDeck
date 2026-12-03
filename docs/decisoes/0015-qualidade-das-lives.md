# ADR 0015 · Qualidade das lives pela playlist que o player baixou

**Data:** 2026-12-03 · **Estado:** aceita

## Contexto
A qualidade das lives era uma tabela fixa (160p → `{"default":"160p30"}` na Twitch, `160` na Kick) gravada no armazenamento local do player. Canais sem transcodificação, ou cuja menor opção é 360p30, não têm 160p: a preferência gravada não existia e o player ficava com o que quisesse. A dona pediu a **menor qualidade que cada transmissão oferece** (RN-093), sem clicar em nada da live (RN-090).

## Decisão
- As qualidades reais vêm da **playlist HLS mestre** (`#EXT-X-STREAM-INF`, RFC 8216) que o próprio player da Twitch ou da Kick baixa. O HDeck a lê pelo protocolo de depuração do Chromium (`webContents.debugger`, só no processo principal): domínio `Network` com buffers pequenos (1 MB no total, 200 KB por recurso; segmentos de vídeo não ficam na memória) e `Target.setAutoAttach` para ouvir também os Workers, onde os players fazem esses pedidos. Nenhum pedido a mais vai para a rede e nada é injetado no mundo da página.
- A escolha (`nucleo/lives/qualidade.ts`, função pura e testada) é gravada no `localStorage` do player com o modelo de `dados/lives-seletores.json` (`{grupo}` ou `{altura}`); se mudou, a página recarrega **uma** vez. Depois o HDeck confere a altura do `<video>` (até 3 leituras) e desliga a captura.
- Sem playlist em 45 s, nada é gravado (RN-094). "Automática da Twitch/Kick" não liga a captura.

## Alternativas descartadas
- Menu de qualidade do player (cliques): proibido pela RN-090 e frágil.
- API interna do player (objeto do React, `setQuality`): só existe no mundo da página; exigiria injetar código lá.
- Baixar a playlist de novo pelo HDeck: pedido extra e dependente de token da plataforma.
- `session.webRequest`: não dá acesso ao corpo da resposta.

## Consequências
- Mais um uso do protocolo de depuração (já usado pelo vigia de rede das contas, ADR 0005), restrito às páginas de live e desligado depois de conferir.
- O formato da preferência da Kick (`stream_quality` = altura) não foi conferido num canal real: TESTE-MANUAL, item 40.
- Prova no container (Linux, Electron 45, live falsa com Worker e playlist): canal sem 160p ficou em 360p30, com 160p ficou em 160p30, uma recarga por live, vídeo conferido pela altura, tempo assistido contínuo (`docs/MEDICOES.md`, 2026-12-03).
