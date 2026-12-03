import { type SeletoresPlataforma, seletoresDasLives } from '@shared/dados/catalogo.ts'
import { PADROES } from '@shared/dados/padroes-config.ts'
import type { Live, PlataformaLive } from '@shared/tipos/dominio.ts'
import { dominioDe, dominioPertence } from '@shared/util/texto.ts'
import { BrowserWindow, nativeImage, shell, WebContentsView } from 'electron'
import { z } from 'zod'
import {
  escolherVariante,
  lerPlaylistMestre,
  type SituacaoQualidade,
  type VarianteLive,
  valorDaVariante,
} from '../../nucleo/lives/qualidade.ts'
import type { EstadoLidoLive, EventosLive, FabricaLives, Log, PaginaLive } from '../../nucleo/portas.ts'

/** Sessão das lives de uma conta (no Electron; as contas em si moram no WebView2, ADR 0014). */
const particaoDa = (contaId: string) => `persist:live-${contaId}`

import { bitmapLogo } from './icones.ts'
import { CapturaPlaylist } from './live-playlist.ts'
import { MUNDO_ISOLADO, scriptAlturaVideo, scriptEstadoLive, scriptQualidade } from './scripts-pagina.ts'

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

class PaginaLiveElectron implements PaginaLive {
  private readonly janela: BrowserWindow
  private visivel: BrowserWindow | null = null
  private readonly captura: CapturaPlaylist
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

  constructor(
    private readonly live: Live,
    private readonly sel: SeletoresPlataforma,
    private readonly ev: EventosLive,
    private readonly log: Log,
  ) {
    this.janela = new BrowserWindow({
      show: false,
      width: PADROES.liveLargura,
      height: PADROES.liveAltura,
      paintWhenInitiallyHidden: true,
      webPreferences: { ...prefsPagina(live.contaId), offscreen: true, backgroundThrottling: false },
    })
    janelasDasLives.set(this.janela, live.id)
    this.janela.on('closed', () => janelasDasLives.delete(this.janela))
    const wc = this.janela.webContents
    this.captura = new CapturaPlaylist(wc, (texto) => this.opcoesLidas(texto), log)
    wc.setAudioMuted(true) // RN-083 / RN-101
    // Live escondida nunca abre janela (pop-up de uma página oculta ficaria escondido e esquecido).
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('dom-ready', () => this.gravarPreferencia())
    wc.on('did-finish-load', () => ev.carregou(wc.getURL()))
    wc.on('did-navigate', (_e, url) => ev.navegou(url))
    wc.on('did-navigate-in-page', (_e, url, principal) => {
      if (principal) ev.navegou(url)
    })
    wc.on('render-process-gone', () => ev.morreu())
  }

  carregar(url: string, qualidade: string): void {
    this.geracao++
    this.limparTimers()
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
        this.captura.desligar()
        this.informar('desconhecida')
      })
    }
    this.disponiveis = []
    void this.janela.loadURL(url).catch(() => {})
  }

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
    const wc = this.janela.webContents
    if (wc.isDestroyed()) return false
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
    const wc = this.janela.webContents
    if (this.recarregou || wc.isDestroyed()) return
    this.recarregou = true
    wc.reload()
  }

  /** RN-093/RN-094: a playlist mestre chegou; escolhe a variante, grava e confere o vídeo. */
  private opcoesLidas(texto: string): void {
    const variantes = lerPlaylistMestre(texto)
    if (variantes.length === 0) return
    this.disponiveis = variantes.map((v) => v.grupo)
    const escolha = escolherVariante(variantes, this.modo)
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
          this.captura.desligar()
          this.informar('confirmada')
        } else if (restam > 1) this.conferirAltura(g, restam - 1)
        else {
          this.captura.desligar()
          this.log.aviso('qualidade da live não confirmada', {
            plataforma: this.live.plataforma,
            escolhida: this.escolha?.grupo,
            altura,
          })
          this.informar('nao_confirmada')
        }
      })
    })
  }

  private async alturaDoVideo(): Promise<number> {
    const wc = this.janela.webContents
    if (wc.isDestroyed()) return 0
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
    this.ev.qualidade?.({
      situacao,
      escolhida:
        situacao === 'plataforma' || situacao === 'desconhecida' ? null : (this.escolha?.grupo ?? null),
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
    this.geracao++
    this.limparTimers()
    this.captura.desligar()
    this.esconder()
    if (!this.janela.isDestroyed()) this.janela.destroy()
  }

  async lerEstado(): Promise<EstadoLidoLive> {
    const wc = this.janela.webContents
    if (!wc || wc.isDestroyed())
      return { aoVivo: false, offline: false, pedeLogin: false, tocando: false, gravado: false }
    const r = await wc.executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [{ code: scriptEstadoLive(this.sel) }])
    return estadoSchema.parse(r)
  }

  /** RN-083: "Mostrar" abre a live numa janela pequena visível, na mesma sessão. */
  mostrar(somLigado: boolean): void {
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
    void this.visivel.loadURL(this.janela.webContents.getURL()).catch(() => {})
  }

  esconder(): void {
    if (this.visivel && !this.visivel.isDestroyed()) this.visivel.destroy()
    this.visivel = null
  }

  definirEconomico(ligado: boolean): void {
    if (!this.janela.isDestroyed()) this.janela.webContents.setFrameRate(ligado ? 1 : 30)
  }

  pid(): number | null {
    const wc = this.janela.webContents
    if (!wc || wc.isDestroyed()) return null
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

  criar(live: Live, eventos: EventosLive): PaginaLive {
    this.log.info('abrindo live', { plataforma: live.plataforma })
    return new PaginaLiveElectron(live, this.seletores[live.plataforma], eventos, this.log)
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
    void w.loadURL(this.urlDeTeste ? this.urlDoCanal(plataforma, 'login') : url).catch(() => {})
  }
}

/**
 * A live selecionada aparece dentro da janela de lives (com o chat), na sessão das lives da conta
 * (RN-080): dá para mandar mensagem no chat em promoções e eventos. Sem som até a dona ligar.
 * Uma só por vez; trocar de live ou fechar a janela solta a anterior.
 */
export class LiveNaJanela {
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
      void v.webContents.loadURL(url).catch(() => {})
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

  /** A live aberta agora e o processo dela (para o consumo contar na conta e na live). */
  atual(): { liveId: string; pid: number } | null {
    const wc = this.view?.webContents
    if (!wc || wc.isDestroyed()) return null
    const pid = wc.getOSProcessId()
    return pid > 0 ? { liveId: this.liveId, pid } : null
  }
}
