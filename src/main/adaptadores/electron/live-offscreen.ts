import { type SeletoresPlataforma, seletoresDasLives } from '@shared/dados/catalogo.ts'
import { PADROES } from '@shared/dados/padroes-config.ts'
import type { Live, PlataformaLive } from '@shared/tipos/dominio.ts'
import { dominioDe, dominioPertence } from '@shared/util/texto.ts'
import { BrowserWindow, nativeImage, shell, WebContentsView } from 'electron'
import { z } from 'zod'
import type { EstadoLidoLive, EventosLive, FabricaLives, Log, PaginaLive } from '../../nucleo/portas.ts'

/** RN-090: de quanto em quanto tempo a live da janela procura o botão de bônus. */
const BONUS_A_CADA_MS = 30_000

/** Sessão das lives de uma conta (no Electron; as contas em si moram no WebView2, ADR 0014). */
const particaoDa = (contaId: string) => `persist:live-${contaId}`

import { bitmapLogo } from './icones.ts'
import { scriptResgatarBonus } from './scripts-bonus-live.ts'
import { MUNDO_ISOLADO, scriptEstadoLive, scriptQualidade } from './scripts-pagina.ts'

const estadoSchema = z.object({
  aoVivo: z.boolean(),
  offline: z.boolean(),
  pedeLogin: z.boolean(),
  tocando: z.boolean(),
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

class PaginaLiveElectron implements PaginaLive {
  private readonly janela: BrowserWindow
  private visivel: BrowserWindow | null = null
  private qualidadeAplicada = false

  constructor(
    private readonly live: Live,
    private readonly sel: SeletoresPlataforma,
    ev: EventosLive,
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
    wc.setAudioMuted(true) // RN-083 / RN-101
    // Live escondida nunca abre janela (pop-up de uma página oculta ficaria escondido e esquecido).
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('did-finish-load', () => ev.carregou(wc.getURL()))
    wc.on('did-navigate', (_e, url) => ev.navegou(url))
    wc.on('did-navigate-in-page', (_e, url, principal) => {
      if (principal) ev.navegou(url)
    })
    wc.on('render-process-gone', () => ev.morreu())
  }

  carregar(url: string, qualidade: string): void {
    const wc = this.janela.webContents
    this.qualidadeAplicada = false
    wc.once('dom-ready', () => {
      // RN-085: grava a preferência do player e recarrega uma vez se mudou.
      const valor = this.sel.qualidade.valores[qualidade]
      if (!valor || this.qualidadeAplicada) return
      this.qualidadeAplicada = true
      void wc
        .executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [
          { code: scriptQualidade(this.sel.qualidade.chave, valor) },
        ])
        .then((mudou) => {
          if (mudou === true && !wc.isDestroyed()) wc.reload()
        })
        .catch(() => {})
    })
    void this.janela.loadURL(url).catch(() => {})
  }

  fechar(): void {
    this.esconder()
    if (!this.janela.isDestroyed()) this.janela.destroy()
  }

  async lerEstado(): Promise<EstadoLidoLive> {
    const wc = this.janela.webContents
    if (!wc || wc.isDestroyed()) return { aoVivo: false, offline: false, pedeLogin: false, tocando: false }
    const r = await wc.executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [{ code: scriptEstadoLive(this.sel) }])
    return estadoSchema.parse(r)
  }

  async resgatarBonus(): Promise<boolean> {
    const wc = this.janela.webContents
    if (!this.sel.bonus || !wc || wc.isDestroyed()) return false
    const r = await wc.executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [
      { code: scriptResgatarBonus(this.sel.bonus) },
    ])
    return r === true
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
    return new PaginaLiveElectron(live, this.seletores[live.plataforma], eventos)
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
  private readonly seletores = seletoresDasLives()
  /** RN-090: a live mostrada aqui também resgata o bônus sozinha. */
  private bonus: ReturnType<typeof setInterval> | null = null
  private view: WebContentsView | null = null
  private janela: BrowserWindow | null = null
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
      janela.once('closed', () => this.fechar())
      void v.webContents.loadURL(url).catch(() => {})
      this.view = v
      this.janela = janela
      this.chave = chave
      this.liveId = liveId
      this.bonus = setInterval(() => void this.resgatarBonus(), BONUS_A_CADA_MS)
    }
    this.view.setBounds({ x: r.x, y: r.y, width: Math.max(0, r.largura), height: Math.max(0, r.altura) })
  }

  som(ligado: boolean): void {
    this.view?.webContents.setAudioMuted(!ligado)
  }

  private async resgatarBonus(): Promise<void> {
    const wc = this.view?.webContents
    if (!wc || wc.isDestroyed()) return
    const host = dominioDe(wc.getURL())
    if (!host) return
    const sel = Object.values(this.seletores).find((s) => s.dominios.some((d) => dominioPertence(host, d)))
    if (!sel?.bonus) return
    await wc
      .executeJavaScriptInIsolatedWorld(MUNDO_ISOLADO, [{ code: scriptResgatarBonus(sel.bonus) }])
      .catch(() => {})
  }

  fechar(): void {
    if (this.bonus) clearInterval(this.bonus)
    this.bonus = null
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
