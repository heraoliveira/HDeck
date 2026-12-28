# Medições (Seção 13)

**2026-11-26** · Ryzen 5 5600X (12 threads), 24 GB, Windows 11 (10.0.26200) · Electron 45.5.0 · `pnpm bancada` (BANCADA_MIN=15) + `pnpm provas`. Resultado bruto: `tools/bancada/resultados/`.

| Medida | Meta | Medido | Situação |
|---|---|---|---|
| Interface parada, sem contas | ≤ 150 MB, ≤ 1% CPU | 380 MB, 0,1% | ❌ RAM acima (soma de todos os processos do Chromium: main, GPU, rede, interface) |
| Custo extra do HDeck por conta | ≤ 15 MB, ≤ 0,3% CPU | 14,2 MB, 0,47% | ✅ RAM / ❌ CPU levemente acima |
| 30 contas, 9 visíveis em econômico | interface ≥ 55 fps | 180 fps ao rolar a lateral; 3,8 GB, 14% CPU | ✅ |
| Econômico vs ao vivo (9 em grade) | CPU ≤ 40% do ao vivo | 11,4% vs 10,4% (110%) | ❌ sem ganho com o jogo falso |
| Timers escondidos 15 min (minimizada → bandeja → coberta) | ≥ 95% | 100% | ✅ |
| Live offscreen | ≤ 3% CPU, sem pausar 30 min | 0,05%, sem pausa em 60 s (prova) | ✅ (30 min reais: TESTE-MANUAL) |
| Abrir o app até a interface | ≤ 2 s | 0,74 s | ✅ |
| Recarga após queda | ≤ 1 s após a espera | 15,0–15,9 s com espera de 15 s (E2E) | ✅ |
| Vigia CDP por conta | ≤ 2% CPU | +0,02% | ✅ |

## Desvios e causa provável
- **Modo econômico sem ganho:** o jogo falso quase não desenha (canvas pequeno); o custo de desenhar é baixo e a foto a cada 1 s soma captura + JPEG. A view em foto fica invisível, mas a captura força a pintura. Próximo passo: medir com um jogo real pesado e, se o ganho seguir baixo, subir o padrão da foto para 2–5 s ou usar `beginFrameSubscription` (ADR 0003).
- **RAM ociosa 380 MB:** é a soma de todos os processos do Electron (o processo de GPU sozinho passa de 100 MB). A meta de 150 MB parece irreal para Chromium 156; ficou registrada como revisável pela dona.
- **CPU por conta 0,47%:** inclui o batimento de travamento (5 s) e o vigia; dá para espaçar o batimento para 10 s se preciso.

## 2026-11-27 · uma conta num jogo real (ADR 0013)
`node tools/bancada/memoria-real.ts https://pokeidle.io/ 60` (sem login):

| | Total | Página do jogo | CPU total |
|---|---|---|---|
| Antes | 652 MB | 183 MB | 7,8% |
| Depois (processos compartilhados + sem BFCache) | 648 MB | 179 MB | 2,0% |

Os ~470 MB fixos (principal, GPU, rede, interface) são divididos por todas as contas. Com login, o jogo cresce com o tempo; "Otimizar sozinho a cada 1 h" reabre a conta num processo novo e devolve essa memória. A medição com a conta logada fica para a dona (TESTE-MANUAL, item 20).

## 2026-11-27 · contas no WebView2 (ADR 0014)
Uma conta ao vivo na tela em https://ultimatepokeidle.com (sem login), medido com o "conjunto de trabalho privado" do Windows (o mesmo número do Gerenciador de Tarefas), somando Electron, motor e WebView2:

| | Memória privada | CPU (12 núcleos) |
|---|---|---|
| HDeck com o motor WebView2 | ~730 MB | ~4% |

Processos: interface Electron ~215 MB, motor .NET ~20 MB, navegador WebView2 ~45 MB, GPU do WebView2 ~300 MB (memória de vídeo contada como privada), rede e armazenamento ~25 MB, página do jogo ~170–230 MB. Desligar o isolamento por site juntou os renderers num só, mas não diminuiu o total; ele ficou ligado.

Provas (`pnpm provas`, 20 s por cenário): timers 99,9% minimizada, 99,9% na bandeja e 100% coberta, para a conta ao vivo e para a conta fora da tela; foto fora da tela atualizando (9 ticks em 2 s); vigia de rede com 20 msg/s: CPU 5,2% sem e 4,7% com (sem diferença mensurável).

## 2026-11-27 · CPU com 3 contas no pokeafk.io (ADR 0014)
`node tools/bancada/cpu-real.ts https://pokeafk.io/ 3 1 <política>` (modo econômico ligado, 1 conta ao vivo e 2 em foto, 20 s, 12 núcleos):

| Política fora da tela | CPU total do HDeck | Cada conta em foto | GPU do WebView2 |
|---|---|---|---|
| Manter farmando (antes, padrão) | ~22% | ~4,4% | ~7,5% |
| Economizar (agora, padrão) | ~11% | ~0,9% | ~4,1% |

A conta ao vivo gasta o que a página do jogo pede (~3,5–4%, como numa aba do Edge).

## 2026-11-28 · investigação de CPU e RAM, 3 contas no pokeafk.io (ADR 0014)
`FOTO=<s> node tools/bancada/cpu-real.ts https://pokeafk.io/ 3 1` (Economizar, modo econômico, 1 conta ao vivo e 2 em foto; RAM = memória privada, como no Gerenciador de Tarefas):

| Foto a cada | CPU total | Conta em foto | GPU das contas | RAM total |
|---|---|---|---|---|
| 1 s (antes) | ~9,4% | ~0,9% | ~3,5% | — |
| 5 s (novo padrão) | ~6–7,5% | ~0,15–0,25% | ~2,5–3% | ~550–610 MB |

Por processo (5 s): interface Electron ~110 MB e ~0,2% (principal, GPU, interface); motor .NET ~25 MB; navegador das contas ~40 MB; GPU das contas ~125 MB; cada página ~75–95 MB. O resto da CPU é a própria conta ao vivo (~3,5%) e o desenho dela na GPU.

O que já foi descartado: o vigia de rede (sem custo mensurável), desligar a aceleração da interface (GPU do Electron ~36 MB), desligar o isolamento por site (não diminuiu). Modo de memória baixa do Edge nas contas ocultas: ~3–4 MB a menos por conta numa página leve; fica ligado (em jogos pesados solta mais).

## 2026-12-03 · lives: menor qualidade e modo econômico (ambiente da nuvem, não é o PC da dona)
**Ambiente:** container Linux na nuvem, Xeon 2,3 GHz com 4 vCPU, 16 GB, sem placa de vídeo (Xvfb, renderização por software), Electron 45.5.0. **Não** substitui a medição no Windows: lá a live usa a GPU e o vídeo real da Twitch/Kick. Live falsa (`tests/fixtures`): vídeo de `canvas.captureStream` no tamanho da variante escolhida, playlist HLS mestre baixada num Worker; não há segmentos de vídeo de verdade, então **banda não foi medida**. CPU = soma de `percentCPUUsage` do `app.getAppMetrics()`; RAM = soma do conjunto de trabalho de todos os processos (no Linux não há memória privada).

**Adaptador real das lives** (`FabricaLivesElectron`, script em `/tmp`, 25 s de aquecimento e média de 10 amostras em 30 s):

| Cenário | Qualidade em uso | CPU total | RAM total | Processos | Tempo assistido em 30 s |
|---|---|---|---|---|---|
| 1 live, Menor disponível, econômico | 160p30 | 0,5% | 475 MB | 4 | 30 s |
| 1 live, Automática (a maior), econômico | 720p60 | 0,7% | 502 MB | 4 | 30 s |
| 1 live, Menor disponível, sem econômico | 160p30 | 0,9% | 488 MB | 4 | 30 s |
| 1 live, Automática, sem econômico | 720p60 | 1,5% | 508 MB | 4 | 30 s |
| 3 lives, Menor disponível, econômico | 160p30 | 0,9% | 717 MB | 6 | 30 s cada |
| 3 lives, fechar todas e reabrir | 160p30 | 0,9% | 697 MB | 6 (3 depois de fechar) | 30 s cada |
| 5 lives, Menor disponível, econômico | 160p30 | 1,6% | 944 MB | 8 | 30 s cada |
| 5 lives, Automática, econômico | 720p60 | 2,6% | 1.083 MB | 8 | 30 s cada |

Qualidade escolhida pelo adaptador, com a mesma live falsa: canal com 160p30/360p30/480p30/720p60 → 160p30; sem 160p (360p30/480p30/720p60) → 360p30; só 720p30 com "160p" manual → 720p30; "480p" manual → 480p30; sem playlist → nada gravado ("desconhecida" em 45 s). Cada live recarregou uma vez (2 playlists mestre por canal) e a altura do vídeo bateu com a escolhida.

**Prova** (`tests/provas/provas.spec.ts`, `PROVA_SEG=20`, só o processo da página):

| Player | CPU | Memória | Pausas | Tempo assistido |
|---|---|---|---|---|
| 1 quadro/s, 160p30 | 0,15% | 113 MB | 0 | 20/20 s |
| 1 quadro/s, 720p60 | 0,42% | 136 MB | 0 | 20/20 s |
| 30 quadros/s, 160p30 | 0,27% | 112 MB | 0 | 20/20 s |
| 30 quadros/s, 720p60 | 0,67% | 129 MB | 0 | 20/20 s |

**Leitura:** o modo econômico (1 quadro/s) está mesmo sendo aplicado e corta perto de metade da CPU do player; a menor qualidade corta mais um pouco de CPU e ~10–25 MB por live; nenhum dos dois pausou o vídeo nem parou o tempo assistido. Live fechada solta o processo dela (de 6 para 3 processos). Antes desta versão o "Mostrar" tirava o player escondido do modo econômico (30 quadros/s enquanto a janela estava aberta); agora não tira (RN-098). **Pendente no Windows:** CPU, RAM, GPU e banda com a Twitch e a Kick de verdade (`pnpm bancada` + Gerenciador de Tarefas), e os 30 min de tempo assistido real (TESTE-MANUAL, itens 8 e 41).

## 2026-12-05 · auditoria de desempenho, antes e depois (ADR 0016)
**Ambiente:** PC da dona, Ryzen 5 5600X, 24 GB, Windows 11 (10.0.26200), Electron 45.5.0. `pnpm bancada` (`tools/bancada`), medianas de 3 repetições, aquecimento 30 s, medição 60 s; CPU = % do PC inteiro; RAM = memória privada da árvore de processos do HDeck de teste; GPU e VRAM pelos contadores do Windows. O HDeck da própria dona ficou aberto nas duas rodadas (cópia separada, não entra na soma, mas divide o PC). Jogo https://pokeafk.io/, live real lofigirl (sem login) e live falsa local para os sorteios. "Antes" = bancada nova com o código de `main` cefd4c4 (00:18–02:18); "depois" = mesmo PC com as correções (05:48–07:45). Resultado bruto no PC: `.dados-teste\auditoria\antes-2026-12-05T05-18-00.*` e `depois-2026-12-05T10-45-27.*`.

**O que as correções mudaram (determinístico, igual em todas as fases):**

| Medida | Antes | Depois |
|---|---|---|
| Envios do estado inteiro para a interface | 13/min (47–103 KB/min) | 0/min sem mudança |
| Medições do motor .NET (todos os processos) | 32–33/min | 13/min (33/min com a tela Painel aberta, RN-045) |
| Leituras de sorteio com o sorteio ligado e nenhum sorteio, em 90 s | 5 (a cada 20 s) | 0 (a cada 300 s) |
| Sorteio cancelado (desligar, desligar lives, fechar o app) | aviso "não conseguiu entrar"; limpeza 2 s / 16–17 s / 35 s | sem aviso; limpeza 2 s / 1 s / 1 s |
| Mensagens no chat depois de cancelar · processos que sobram ao fechar o app | 0 · 0 | 0 · 0 |

**Uso de recursos:**

| Fase | CPU antes → depois | RAM antes → depois |
|---|---|---|
| A1 sem contas, visível | 0,05% → 0,05% | 110,7 → 110,8 MB |
| B uma conta, sorteio desligado | 2,15% → 1,12% | 189 → 180 MB |
| D participação em sorteio (durante) | 3,54% → 1,84% | 237 → 229 MB |

A queda de CPU em B e D combina com o motor medindo 2,5× menos (cada medição percorre todos os processos do WebView2), mas é uma rodada de cada lado num PC em uso: trate como indicação, não como ganho garantido.

**Aceleração por hardware (cenário F, a mesma conta com e sem aceleração):**

| Fase | Sem aceleração (antes / depois) | Com aceleração (antes / depois) |
|---|---|---|
| F1 selecionada e visível: CPU | 14,36% / 8,76% | 8,34% / 4,66% |
| F1: RAM | 294 / 290 MB | 360 / 325 MB |
| F1: VRAM dedicada | 52,9 / 48,3 MB | 170,6 / 122,3 MB |
| F3 em segundo plano, 4 contas: CPU | 2,87% / 1,63% | 2,46% / 1,62% |
| F4 selecionada com outras 3: CPU | 11,12% / 5,25% | 7,59% / 4,29% |
| Processos do navegador acelerado 20 s depois de fechar a última conta acelerada | 0 / 0 | 0 / 0 |

Nas duas rodadas, com a conta selecionada, a aceleração tira de 4 a 6 pontos de CPU e custa ~70–120 MB a mais de VRAM e ~35–65 MB a mais de RAM; em segundo plano (a conta não desenha) dá na mesma. O navegador acelerado já fecha sozinho com a última conta acelerada: não há ambiente de GPU parado ocupando memória. A diferença de CPU do F entre antes e depois é maior do que as correções explicam (elas não mexem no desenho da página); o jogo e o vídeo da página mudam de uma hora para outra, então essa diferença não é atribuída às correções.

**Longa duração (G):** 5 contas por 10 min, memória privada entre 244 e 274 MB sem tendência de subir; heap da interface 5,2 MB, 1.349 nós e 48 ouvintes estáveis; 30 trocas de tela: heap 4,3 → 5,2 MB, ouvintes 48 → 48.

**Limites da bancada:** "E carregando: durante" sai sem amostra (janela de 2 s menor que o intervalo do amostrador); nos cenários D e E as colunas da interface não são medidas; D#1 na live real sem login não consegue mandar mensagem (esperado; o sorteio de verdade foi provado com a live falsa em D#2/D#3).

## 2026-12-27 · página oculta das lives só com o vídeo (RN-104; ambiente da nuvem, não é o PC da dona)
**Ambiente:** container Linux sem placa de vídeo, Electron 45.5.0, o `LiveLeve` de verdade numa página de teste feita para isto: vídeo de canvas 160p a 30 quadros/s, chat com 10 mensagens/s e emotes animados, uma imagem do CDN da Twitch. Janela oculta 1280×720 a 1 quadro/s nos dois casos; 10 s de aquecimento, 20 s de medição, 3 repetições (todas a menos de 0,1 ponto e 2 MB umas das outras). Só o processo da página.

| | CPU | RAM (conjunto de trabalho) | Pausas | Tempo assistido |
|---|---|---|---|---|
| Antes | 3,8% | 197 MB | 0 | 30/30 s |
| Página leve | 0,9% | 122 MB | 0 | 30/30 s |

Soltar a memória (a cada 10 min) devolveu mais 4–6 MB logo depois de 30 s de uso, sem pausa. **Leitura:** o ganho é o do chat animado desta página; na Twitch e na Kick de verdade o número será outro. **Pendente no Windows:** medir com lives reais e confirmar que pontos e bônus continuam contando.
