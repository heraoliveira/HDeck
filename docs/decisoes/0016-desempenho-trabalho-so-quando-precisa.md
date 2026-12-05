# ADR 0016 · Desempenho: trabalho só quando precisa

**Data:** 2026-12-05 · **Estado:** aceita

## Contexto
A dona pediu uma auditoria de CPU, RAM e GPU com atenção aos sorteios automáticos (RN-103), à aceleração por hardware (RN-020) e ao HUD, com evidência antes de mudar e sem limitar o app artificialmente. A bancada antiga (`tools/bancada`) usava a API de antes do motor WebView2 e a opção global de aceleração, que não existe mais: não media o app atual.

## O que foi medido e encontrado
Medições de interface no container (Linux, Xvfb, motor das páginas falso; números relativos, não do PC da dona) e leitura do código. Os números do PC da dona (Windows 11, RTX 3060 Ti) ficam em `docs/MEDICOES.md`, da bancada nova.

| Achado | Evidência | Decisão |
|---|---|---|
| O estado inteiro do app ia para a interface a cada 5 s, com ou sem contas e sem nada mudar (a varredura de textos chamava `emitirEstado` sempre) | 12 envios/min, 43 KB/min sem contas e 83 KB/min com 5 contas; cada envio troca o `loja.snap` e recalcula a interface | **Corrigido:** o envio só sai quando o JSON do estado muda; a varredura não pede envio (o que ela muda já avisa) |
| O motor .NET media RAM e CPU de todos os processos a cada 2 s sempre, mas o núcleo só lia a cada 5 s com o Painel fechado | Código: `setInterval` de 2 s no `index.ts` e `metricasFundoSeg = 5` | **Corrigido:** o motor mede quando o núcleo lê (2 s com o Painel, 5 s fora); a CPU continua sendo a média desde a medição anterior |
| Procura de sorteios a cada 20 s, sem primeira leitura imediata ao ligar e com o temporizador sempre ativo | Código (`LER_SORTEIOS_A_CADA_MS`) | **Mudado a pedido:** na hora em que a conta passa a valer e depois a cada 300 s; sem conta valendo, nenhum temporizador |
| Desligar o sorteio no meio deixava esperas de até 15 s correndo; `enviar` podia mandar "!sorteio" depois de desligar; parar e ligar rápido deixava a tentativa velha apagar a nova | Código + testes novos | **Corrigido:** `AbortController` por participação; esperas canceláveis; a live volta uma vez só |
| Painel direito recalculava a cada 1 s | CDP: só script (o Svelte não muda texto igual, 1 layout/min depois do 1º minuto) | **Ajustado:** acorda só quando o texto do tempo muda (1 s no 1º minuto, depois por minuto) |

No PC da dona (`docs/MEDICOES.md`, 2026-12-05): envios do estado 13/min → 0; medições do motor 32–33/min → 13/min; leituras de sorteio a cada 20 s → 300 s; cancelamento sem aviso falso e limpeza de 16–35 s → 1 s.

Interface no container, 60 s em estado estável depois de 70 s (ms de tarefas do Chromium da interface por minuto): sem contas 24 → 7; 5 contas com o painel direito 58 → 11; tela Painel 66 → 55; minimizado 45 → 10.

## Hipóteses descartadas ou adiadas (sem evidência de ganho)
- **HUD pesado por animações ou `requestAnimationFrame`:** não há animação contínua nem rAF em laço; o Svelte só toca no DOM quando o texto muda. O custo do HUD já era pequeno; o desperdício era o estado reenviado.
- **Página temporária do sorteio sem vídeo (só o chat):** o chat avulso da Twitch/Kick não tem o botão "Seguir" nem o player que confirma "tocando"; mudaria o fluxo que funciona hoje e não dá para provar no container. A live do sorteio já abre na menor qualidade e a 1 quadro/s (modo econômico) e fecha ao terminar; o custo dela é medido no cenário D da bancada.
- **Encerrar o navegador acelerado quando a última conta com aceleração fecha:** o WebView2 já encerra o navegador quando a última página dele fecha (o `navegadorSaiu` "Normal" que o app ignora). Confirmado no PC da dona (cenário F, 6 rodadas): 0 processos com a pasta `-Aceleracao` 20 s depois de fechar a conta.
- **Aceleração por hardware ruim para o desempenho:** no PC da dona, com a conta selecionada, ela tira 4–6 pontos de CPU e custa ~70–120 MB de VRAM e ~35–65 MB de RAM a mais; em segundo plano dá na mesma. Fica por conta, desligada por padrão, como já era (RN-020).
- **Consultar os cookies das lives a cada 3 s com a janela de lives aberta:** só enquanto a janela está aberta e custa uma leitura local; trocar por evento exigiria um evento IPC novo.

## Consequências
- `docs/REGRAS.md`: RN-103 (5 min, cancelamento, limitação dos sorteios curtos), RN-045 (ritmo das medições) e RN-182 (nova).
- Um sorteio que aparece e acaba em menos de 5 min pode passar sem participação (aceito pela dona).
- Valores de RAM e CPU com o Painel fechado chegam com até um ciclo (5 s) de atraso, como já era o ritmo da tela.
- A bancada nova só roda no Windows (contadores de desempenho do sistema).
