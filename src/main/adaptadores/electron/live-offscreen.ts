import { type SeletoresPlataforma, seletoresDasLives } from '@shared/dados/catalogo.ts'
import { PADROES } from '@shared/dados/padroes-config.ts'
import type { Live, PlataformaLive } from '@shared/tipos/dominio.ts'
import { dominioDe, dominioPertence } from '@shared/util/texto.ts'
import { BrowserWindow, nativeImage, shell, type WebContents, WebContentsView } from 'electron'
import { z } from 'zod'
import { type EstadoCanal, lerEstadoCanal, urlEstadoCanal } from '../../nucleo/lives/estado-canal.ts'
import {
  escolherVariante,
  filtrarPlaylistMestre,
  lerPlaylistMestre,
  type SituacaoQualidade,
  type VarianteLive,
  VigiaAltura,
  valorDaVariante,
} from '../../nucleo/lives/qualidade.ts'
import type { ResultadoChat, ResultadoSeguir } from '../../nucleo/lives/sorteio.ts'
import type { EstadoLidoLive, EventosLive, FabricaLives, Log, PaginaLive } from '../../nucleo/portas.ts'

/** RN-090: clica no bônus numa página de live; falha ou página fechada = não clicou. */
async function clicarBonus(wc: WebContents | null | undefined, seletor: string): Promise<boolean> {
  if (!wc || wc.isDestroyed()) return false
  try {
    const r = await wc.executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [
      { code: scriptResgatarBonus(seletor) },
    ])
    return r === true
  } catch {
    return false
  }
}

/** Sessão das lives de uma conta (no Electron; as contas em si moram no WebView2, ADR 0014). */
const particaoDa = (contaId: string) => `persist:live-${contaId}`

import { bitmapLogo } from './icones.ts'
import { LiveLeve } from './live-leve.ts'
import { CapturaPlaylist } from './live-playlist.ts'
import { carregarNaRede, sessaoDaRede } from './rede-lives.ts'
import { scriptResgatarBonus } from './scripts-bonus-live.ts'
import { MUNDO_ISOLADO, scriptAlturaVideo, scriptEstadoLive, scriptQualidade } from './scripts-pagina.ts'
import { scriptEnviarChat, scriptSeguirCanal } from './scripts-sorteio.ts'

const estadoSchema = z.object({
  aoVivo: z.boolean(),
  offline: z.boolean(),
  pedeLogin: z.boolean(),
  tocando: z.boolean(),
  gravado: z.boolean(),
})

const prefsPagina = (contaId: string) => ({
  partition: particaoDa(contaId),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  spellcheck: false,
  webviewTag: false,
})

/**
 * Live escondida (Seção 8.2, ADR 0004): BrowserWindow offscreen, sem mostrar, muda, a 1 quadro/s
 * no modo econômico, na partição da conta (RN-081). Ninguém ouve o evento `paint`.
 */
/** Janelas que as lives abriram e ainda valem (o player escondido e o "Mostrar"): o zelador não as fecha. */
export const janelasDasLives = new Map<BrowserWindow, string>()

/** Tempo para a transmissão mostrar suas qualidades depois de carregar (RN-094). */
const ESPERA_OPCOES_MS = 45_000
/** Conferências do vídeo depois de aplicar a qualidade (RN-094): 3 leituras, 10 s entre elas. */
const CONFERIR_ALTURA_MS = 10_000
const CONFERENCIAS_ALTURA = 3
/** Tempo para o player do painel ou do "Mostrar" começar a tocar antes de conferir a qualidade dele. */
const CONFERIR_VISTA_MS = 15_000

class PaginaLiveElectron implements PaginaLive {
  private readonly janela: BrowserWindow
  private visivel: BrowserWindow | null = null
  private readonly captura: CapturaPlaylist
  private readonly leve: LiveLeve
  /** Carregamento (geração) em que a escolha já foi feita a partir da playlist. */
  private escolhaLidaEm = -1
  /** Modo de qualidade do carregamento atual ('minima', '160p'... ou 'auto'). */
  private modo = 'auto'
  /** Variante escolhida para este canal (mantida entre recargas do mesmo modo). */
  private escolha: VarianteLive | null = null
  private disponiveis: string[] = []
  /** No máximo uma recarga por qualidade a cada carregamento: nada de ciclo infinito (RN-094). */
  private recarregou = false
  /** Muda a cada carregamento: temporizadores e leituras de um carregamento antigo não valem mais. */
  private geracao = 0
  private timers: ReturnType<typeof setTimeout>[] = []
  /** O próprio controle mandou fechar (fechar()); senão a janela foi fechada por fora. */
  private fechando = false
  /** Altura real do vídeo quando não bate com a escolhida (ex.: "360p"); null = bate ou não se sabe. */
  private emUso: string | null = null
  private situacao: SituacaoQualidade = 'desconhecida'
  private readonly vigia = new VigiaAltura()

  constructor(
    private readonly live: Live,
    private readonly sel: SeletoresPlataforma,
    private readonly ev: EventosLive,
    private readonly log: Log,
    /** A live aberta no painel da janela de lives, se houver (RN-090: o bônus vale lá também). */
    private readonly naJanela: () => LiveNaJanela | null = () => null,
    private readonly aoFechar: () => void = () => {},
  ) {
    this.janela = new BrowserWindow({
      show: false,
      width: PADROES.liveLargura,
      height: PADROES.liveAltura,
      paintWhenInitiallyHidden: true,
      webPreferences: { ...prefsPagina(live.contaId), offscreen: true, backgroundThrottling: false },
    })
    janelasDasLives.set(this.janela, live.id)
    this.janela.on('closed', () => {
      janelasDasLives.delete(this.janela)
      // Fechada por fora (não pelo controle): o controle abre outra página, nunca usa esta morta.
      if (!this.fechando) ev.fechadaPorFora?.()
    })
    const wc = this.janela.webContents
    this.captura = new CapturaPlaylist(wc, (texto) => this.opcoesLidas(texto), log, this.filtro)
    this.leve = new LiveLeve(wc, sel.semDesenho)
    wc.setAudioMuted(true) // RN-083 / RN-101
    // Live escondida nunca abre janela (pop-up de uma página oculta ficaria escondido e esquecido).
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    // A página em branco que abre antes de pôr o dispositivo do grupo (RN-192) não é a live.
    const daLive = () => wc.getURL() !== 'about:blank'
    wc.on('dom-ready', () => daLive() && this.gravarPreferencia())
    wc.on('did-finish-load', () => daLive() && ev.carregou(wc.getURL()))
    wc.on('did-navigate', (_e, url) => url !== 'about:blank' && ev.navegou(url))
    wc.on('did-navigate-in-page', (_e, url, principal) => {
      if (principal && url !== 'about:blank') ev.navegou(url)
    })
    wc.on('render-process-gone', () => ev.morreu())
  }

  /** A página da live, ou null se a janela já foi destruída (nada pode tocar numa janela morta). */
  private pagina(): WebContents | null {
    if (this.janela.isDestroyed()) return null
    const wc = this.janela.webContents
    return wc.isDestroyed() ? null : wc
  }

  carregar(url: string, qualidade: string): void {
    this.geracao++
    this.limparTimers()
    this.emUso = null
    this.vigia.zerar()
    if (qualidade !== this.modo) this.escolha = null
    this.modo = qualidade
    this.recarregou = false
    if (qualidade === 'auto') {
      this.captura.desligar()
      this.informar('plataforma')
    } else {
      // RN-093: as opções reais vêm da playlist que o player baixar; sem ela, nada é forçado.
      this.captura.ligar()
      const g = this.geracao
      this.depois(ESPERA_OPCOES_MS, () => {
        if (g !== this.geracao || this.disponiveis.length > 0) return
        // A captura continua: se a live começar depois, a playlist dela também chega só com a escolhida.
        this.informar('desconhecida')
      })
    }
    this.disponiveis = []
    if (this.janela.isDestroyed()) return
    // RN-191/RN-192: só carrega depois de pôr a sessão no proxy do grupo e a página no dispositivo dele.
    carregarNaRede(this.janela.webContents, this.live.contaId, particaoDa(this.live.contaId), url)
  }

  /**
   * RN-093: a playlist mestre que o player (desta página ou de outra vista da live) recebe, só com a
   * variante escolhida; null = segue como veio (Automática ou nada a tirar).
   */
  private readonly filtro = (texto: string): string | null =>
    this.modo === 'auto' ? null : filtrarPlaylistMestre(texto, this.modo)

  /** Valor que o player deve achar ao iniciar: a variante já escolhida, ou "auto" na Automática. */
  private valorAtual(): string | null {
    const q = this.sel.qualidade
    if (this.modo === 'auto') return q.auto
    return this.escolha ? valorDaVariante(q.modelo, this.escolha) : null
  }

  /** RN-085: grava a preferência do player (só o localStorage dele) e recarrega uma vez se mudou. */
  private gravarPreferencia(): void {
    const valor = this.valorAtual()
    if (valor === null) return
    void this.gravar(valor).then((mudou) => {
      if (mudou) this.recarregarUmaVez()
    })
  }

  private async gravar(valor: string): Promise<boolean> {
    const wc = this.pagina()
    if (!wc) return false
    try {
      const r = await wc.executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [
        { code: scriptQualidade(this.sel.qualidade.chave, valor) },
      ])
      return r === true
    } catch {
      return false
    }
  }

  private recarregarUmaVez(): void {
    const wc = this.pagina()
    if (this.recarregou || !wc) return
    this.recarregou = true
    wc.reload()
  }

  /** RN-093/RN-094: a playlist mestre chegou; escolhe a variante, grava e confere o vídeo. */
  private opcoesLidas(texto: string): void {
    const variantes = lerPlaylistMestre(texto)
    if (variantes.length === 0) return
    this.disponiveis = variantes.map((v) => v.grupo)
    const escolha = escolherVariante(variantes, this.modo)
    // A captura fica ligada: a mesma playlist chega de novo (o player pede outra vez) e não recomeça nada.
    if (escolha && this.escolhaLidaEm === this.geracao && this.escolha?.grupo === escolha.grupo) return
    if (!escolha) {
      this.captura.desligar()
      this.informar('desconhecida')
      return
    }
    this.escolha = escolha
    const g = this.geracao
    void this.gravar(valorDaVariante(this.sel.qualidade.modelo, escolha)).then((mudou) => {
      if (g !== this.geracao) return
      if (mudou && !this.recarregou) {
        this.informar('aplicada')
        this.recarregarUmaVez()
        return
      }
      this.escolhaLidaEm = g
      this.informar('aplicada')
      this.conferirAltura(g, CONFERENCIAS_ALTURA)
    })
  }

  /** Confere se o vídeo está mesmo na altura escolhida (sem novas tentativas se não estiver). */
  private conferirAltura(g: number, restam: number): void {
    this.depois(CONFERIR_ALTURA_MS, () => {
      if (g !== this.geracao || !this.escolha) return
      const alvo = this.escolha.altura
      void this.alturaDoVideo().then((altura) => {
        if (g !== this.geracao) return
        if (altura === alvo) {
          this.informar('confirmada')
        } else if (restam > 1) this.conferirAltura(g, restam - 1)
        else {
          this.log.aviso('qualidade da live não confirmada', {
            plataforma: this.live.plataforma,
            escolhida: this.escolha?.grupo,
            altura,
          })
          this.emUso = altura > 0 ? `${altura}p` : null
          this.informar('nao_confirmada')
        }
      })
    })
  }

  private async alturaDoVideo(): Promise<number> {
    const wc = this.pagina()
    if (!wc) return 0
    try {
      const r = await wc.executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [
        { code: scriptAlturaVideo(this.sel.video) },
      ])
      return typeof r === 'number' ? r : 0
    } catch {
      return 0
    }
  }

  private informar(situacao: SituacaoQualidade): void {
    this.situacao = situacao
    this.ev.qualidade?.({
      situacao,
      escolhida:
        situacao === 'plataforma' || situacao === 'desconhecida' ? null : (this.escolha?.grupo ?? null),
      emUso: situacao === 'nao_confirmada' ? this.emUso : null,
      disponiveis: [...this.disponiveis],
    })
  }

  private depois(ms: number, fn: () => void): void {
    const t = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== t)
      fn()
    }, ms)
    this.timers.push(t)
  }

  private limparTimers(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
  }

  fechar(): void {
    this.aoFechar()
    this.fechando = true
    this.geracao++
    this.limparTimers()
    this.captura.desligar()
    this.esconder()
    if (!this.janela.isDestroyed()) this.janela.destroy()
  }

  async lerEstado(): Promise<EstadoLidoLive> {
    const wc = this.pagina()
    if (!wc) return { aoVivo: false, offline: false, pedeLogin: false, tocando: false, gravado: false }
    const r = await wc.executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [{ code: scriptEstadoLive(this.sel) }])
    const lido = estadoSchema.parse(r)
    const altura = z.object({ altura: z.number() }).safeParse(r)
    if (altura.success) this.vigiarAltura(altura.data.altura)
    return lido
  }

  /** RN-094: a qualidade mostrada é a real; fora da escolhida por um tempo, aplica de novo. */
  private vigiarAltura(altura: number): void {
    const alvo = this.escolha?.altura
    if (this.modo === 'auto' || !alvo) return
    if (this.situacao !== 'confirmada' && this.situacao !== 'nao_confirmada') return
    const r = this.vigia.ler(alvo, altura, Date.now())
    if (!r) return
    if (r.emUso !== this.emUso || (r.emUso === null) !== (this.situacao === 'confirmada')) {
      this.emUso = r.emUso
      this.informar(r.emUso === null ? 'confirmada' : 'nao_confirmada')
    }
    if (!r.reaplicar) return
    this.log.aviso('qualidade da live mudou sozinha; aplicando de novo', {
      plataforma: this.live.plataforma,
      escolhida: this.escolha?.grupo,
      altura,
    })
    const wc = this.pagina()
    if (wc) this.carregar(wc.getURL(), this.modo)
  }

  /**
   * RN-090: procura o bônus em toda página desta live: a oculta, a janela "Mostrar" e a live aberta no painel
   * da janela de lives. Clicou em qualquer uma = resgatou (o bônus é da conta da Twitch, vale para todas).
   */
  async resgatarBonus(): Promise<boolean> {
    const sel = this.sel.bonus
    if (!sel) return false
    const visivel = this.visivel && !this.visivel.isDestroyed() ? this.visivel.webContents : null
    const paginas = [this.pagina(), visivel, this.naJanela()?.paginaDa(this.live.id)]
    const r = await Promise.all(paginas.map((wc) => clicarBonus(wc, sel)))
    return r.includes(true)
  }

  /** RN-103: escreve e envia o texto no chat da página oculta (a que fica aberta enquanto a live está ligada). */
  async enviarNoChat(texto: string): Promise<ResultadoChat> {
    const chat = this.sel.chat
    const wc = this.pagina()
    if (!chat || !wc) return 'sem_pagina'
    try {
      const r = await wc.executeJavaScriptInIsolatedWorld(
        MUNDO_ISOLADO,
        [{ code: scriptEnviarChat(chat, texto) }],
        true,
      )
      return r === 'enviado' || r === 'sem_chat' ? r : 'nao_enviou'
    } catch {
      return 'nao_enviou'
    }
  }

  /** RN-103: segue o canal na página oculta, se ainda não segue (o chat só aceita mensagem de seguidor). */
  async seguirCanal(): Promise<ResultadoSeguir> {
    const seguir = this.sel.seguir
    const wc = this.pagina()
    if (!wc) return 'sem_pagina'
    if (!seguir) return 'sem_botao'
    try {
      const r = await wc.executeJavaScriptInIsolatedWorld(
        MUNDO_ISOLADO,
        [{ code: scriptSeguirCanal(seguir) }],
        true,
      )
      return r === 'ja_segue' || r === 'seguiu' || r === 'sem_botao' ? r : 'nao_seguiu'
    } catch {
      return 'nao_seguiu'
    }
  }

  /** RN-083: "Mostrar" abre a live numa janela pequena visível, na mesma sessão. */
  mostrar(somLigado: boolean): void {
    const origem = this.pagina()
    if (!origem) return
    if (this.visivel && !this.visivel.isDestroyed()) {
      this.visivel.webContents.setAudioMuted(!somLigado)
      this.visivel.focus()
      return
    }
    this.visivel = new BrowserWindow({
      width: 640,
      height: 400,
      icon: nativeImage.createFromBitmap(bitmapLogo(64), { width: 64, height: 64 }),
      autoHideMenuBar: true,
      title: this.live.canal,
      webPreferences: prefsPagina(this.live.contaId),
    })
    this.visivel.webContents.setAudioMuted(!somLigado)
    this.visivel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const visivel = this.visivel
    janelasDasLives.set(visivel, this.live.id)
    visivel.on('closed', () => janelasDasLives.delete(visivel))
    this.visivel.on('closed', () => {
      this.visivel = null
    })
    this.seguirQualidade(this.visivel.webContents)
    carregarNaRede(
      this.visivel.webContents,
      this.live.contaId,
      particaoDa(this.live.contaId),
      origem.getURL(),
    )
  }

  esconder(): void {
    if (this.visivel && !this.visivel.isDestroyed()) this.visivel.destroy()
    this.visivel = null
  }

  definirEconomico(ligado: boolean): void {
    const wc = this.pagina()
    if (!wc) return
    wc.setFrameRate(ligado ? 1 : 30)
    this.leve.definir(ligado) // RN-104
  }

  /**
   * RN-085/RN-093: outra vista desta live (painel da janela de lives, "Mostrar") é outro player, que decide
   * a qualidade sozinho ao abrir. Grava nele a mesma preferência da página oculta antes de o player começar
   * e confere o vídeo depois: noutra altura, grava de novo e recarrega uma vez.
   */
  seguirQualidade(wc: WebContents): void {
    // O player desta vista recebe a mesma playlist filtrada: só a variante escolhida existe para ele.
    if (this.modo !== 'auto') new CapturaPlaylist(wc, () => {}, this.log, this.filtro).ligar()
    let recarregou = false
    const aplicar = () => {
      const valor = this.valorAtual()
      if (valor === null || wc.isDestroyed()) return
      void wc
        .executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [
          { code: scriptQualidade(this.sel.qualidade.chave, valor) },
        ])
        .catch(() => {})
    }
    wc.on('dom-ready', aplicar)
    wc.on('did-finish-load', () => {
      const t = setTimeout(async () => {
        const alvo = this.modo === 'auto' ? 0 : (this.escolha?.altura ?? 0)
        if (!alvo || recarregou || wc.isDestroyed()) return
        const altura = await wc
          .executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [{ code: scriptAlturaVideo(this.sel.video) }])
          .catch(() => 0)
        if (typeof altura !== 'number' || altura <= 0 || altura === alvo || wc.isDestroyed()) return
        recarregou = true
        this.log.aviso('a live aberta na janela estava noutra qualidade; aplicando a escolhida', {
          plataforma: this.live.plataforma,
          escolhida: this.escolha?.grupo,
          altura,
        })
        aplicar()
        wc.reload()
      }, CONFERIR_VISTA_MS)
      wc.once('destroyed', () => clearTimeout(t))
    })
  }

  pid(): number | null {
    const wc = this.pagina()
    if (!wc) return null
    const p = wc.getOSProcessId()
    return p > 0 ? p : null
  }
}

export class FabricaLivesElectron implements FabricaLives {
  private readonly seletores = seletoresDasLives()

  constructor(
    private readonly log: Log,
    /** Modo de teste: a live falsa (ex.: http://localhost:1234/live/{canal}). */
    private readonly urlDeTeste: string | null = null,
    /** Regra: o login abre no motor do Edge (o Google recusa o Electron). Sem ele, abre aqui mesmo. */
    private readonly loginNoMotor:
      | ((contaId: string, plataforma: PlataformaLive, url: string) => boolean)
      | null = null,
  ) {}

  /** A página oculta de cada live aberta: as outras vistas da live (painel, "Mostrar") seguem a qualidade dela. */
  private readonly ocultas = new Map<string, PaginaLiveElectron>()

  criar(live: Live, eventos: EventosLive): PaginaLive {
    this.log.info('abrindo live', { plataforma: live.plataforma, canal: live.canal })
    const p = new PaginaLiveElectron(
      live,
      this.seletores[live.plataforma],
      eventos,
      this.log,
      () => this.naJanela,
      () => {
        if (this.ocultas.get(live.id) === p) this.ocultas.delete(live.id)
      },
    )
    this.ocultas.set(live.id, p)
    return p
  }

  /** RN-085/RN-093: a live aberta no painel da janela de lives usa a mesma qualidade da página oculta. */
  vistaAberta(liveId: string, wc: WebContents): void {
    this.ocultas.get(liveId)?.seguirQualidade(wc)
  }

  urlDoCanal(plataforma: PlataformaLive, canal: string): string {
    const modelo = this.urlDeTeste ?? this.seletores[plataforma].urlCanal
    return modelo.replace('{canal}', encodeURIComponent(canal))
  }

  canalDaUrl(plataforma: PlataformaLive, url: string): string | null {
    const host = dominioDe(url)
    if (!host) return null
    const modelo = new URL(this.urlDoCanal(plataforma, 'X'))
    const dominios = this.urlDeTeste ? [modelo.hostname] : this.seletores[plataforma].dominios
    if (!dominios.some((d) => dominioPertence(host, d))) return null
    const prefixo = modelo.pathname.replace(/X\/?$/, '')
    const caminho = new URL(url).pathname
    if (!caminho.startsWith(prefixo)) return null
    return decodeURIComponent(caminho.slice(prefixo.length).split('/')[0] ?? '') || null
  }

  /**
   * RN-096: estado público do canal, numa sessão à parte, só em memória e sem cookies (nenhum login vai junto).
   * Na live falsa dos testes não consulta nada.
   */
  async estadoDoCanal(plataforma: PlataformaLive, canal: string, contaId: string): Promise<EstadoCanal> {
    if (this.urlDeTeste) return null
    try {
      // RN-191: pela rede do grupo da conta (o site nunca vê o IP do PC de um grupo com proxy).
      const s = await sessaoDaRede({ contaId })
      const r = await s.fetch(urlEstadoCanal(plataforma, canal), {
        headers: { accept: plataforma === 'kick' ? 'application/json' : 'text/html' },
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      })
      if (r.status !== 200) return null
      return lerEstadoCanal(plataforma, canal, await r.text())
    } catch {
      return null
    }
  }

  /** A live aberta na janela de lives (definida pelo index). */
  naJanela: LiveNaJanela | null = null

  exibidaAgora(): { liveId: string; pid: number } | null {
    return this.naJanela?.atual() ?? null
  }

  abrirLogin(contaId: string, plataforma: PlataformaLive): void {
    const url = plataforma === 'twitch' ? 'https://www.twitch.tv/login' : 'https://kick.com/login'
    // No modo de teste, HDECK_TESTE_LOGIN_MOTOR=1 usa o motor com a página de login da live falsa.
    const urlLogin = this.urlDeTeste
      ? new URL('/live-login', this.urlDoCanal(plataforma, 'x')).toString()
      : url
    if (
      (!this.urlDeTeste || process.env.HDECK_TESTE_LOGIN_MOTOR) &&
      this.loginNoMotor?.(contaId, plataforma, urlLogin)
    )
      return
    const w = new BrowserWindow({
      width: 520,
      height: 760,
      autoHideMenuBar: true,
      icon: nativeImage.createFromBitmap(bitmapLogo(64), { width: 64, height: 64 }),
      webPreferences: prefsPagina(contaId),
    })
    carregarNaRede(
      w.webContents,
      contaId,
      particaoDa(contaId),
      this.urlDeTeste ? this.urlDoCanal(plataforma, 'login') : url,
    )
  }
}

/**
 * A live selecionada aparece dentro da janela de lives (com o chat), na sessão das lives da conta
 * (RN-080): dá para mandar mensagem no chat em promoções e eventos. Sem som até a dona ligar.
 * Uma só por vez; trocar de live ou fechar a janela solta a anterior.
 */
export class LiveNaJanela {
  /** Chamado ao abrir a vista de uma live (a fábrica aplica nela a qualidade da página oculta). */
  aoAbrir: ((liveId: string, wc: WebContents) => void) | null = null
  private view: WebContentsView | null = null
  private janela: BrowserWindow | null = null
  private readonly ouvidas = new WeakSet<BrowserWindow>()
  private chave = ''
  private liveId = ''

  mostrar(
    janela: BrowserWindow,
    liveId: string,
    contaId: string,
    url: string,
    r: { x: number; y: number; largura: number; altura: number },
  ): void {
    const chave = `${contaId}|${url}`
    if (this.view && (this.chave !== chave || this.janela !== janela)) this.fechar()
    if (!this.view) {
      const v = new WebContentsView({ webPreferences: prefsPagina(contaId) })
      v.setBackgroundColor('#08111f')
      v.webContents.setAudioMuted(true)
      // Nada de pop-up escondido (RN-092): links que abririam janela vão para o navegador do Windows.
      v.webContents.setWindowOpenHandler(({ url: destino }) => {
        if (/^https:\/\//.test(destino)) void shell.openExternal(destino)
        return { action: 'deny' }
      })
      janela.contentView.addChildView(v)
      // Um ouvinte por janela, não um por live mostrada (trocar de live muitas vezes não acumula).
      if (!this.ouvidas.has(janela)) {
        this.ouvidas.add(janela)
        janela.once('closed', () => {
          if (this.janela === janela) this.fechar()
        })
      }
      this.aoAbrir?.(liveId, v.webContents)
      carregarNaRede(v.webContents, contaId, particaoDa(contaId), url)
      this.view = v
      this.janela = janela
      this.chave = chave
      this.liveId = liveId
    }
    this.view.setBounds({ x: r.x, y: r.y, width: Math.max(0, r.largura), height: Math.max(0, r.altura) })
  }

  som(ligado: boolean): void {
    this.view?.webContents.setAudioMuted(!ligado)
  }

  fechar(): void {
    const v = this.view
    this.view = null
    this.chave = ''
    if (!v) return
    if (this.janela && !this.janela.isDestroyed()) this.janela.contentView.removeChildView(v)
    if (!v.webContents.isDestroyed()) v.webContents.close()
    this.janela = null
  }

  /** A página da live no painel, se for a desta live (RN-090). */
  paginaDa(liveId: string): WebContents | null {
    const wc = this.view?.webContents
    return wc && !wc.isDestroyed() && this.liveId === liveId ? wc : null
  }

  /** A live aberta agora e o processo dela (para o consumo contar na conta e na live). */
  atual(): { liveId: string; pid: number } | null {
    const wc = this.view?.webContents
    if (!wc || wc.isDestroyed()) return null
    const pid = wc.getOSProcessId()
    return pid > 0 ? { liveId: this.liveId, pid } : null
  }
}
