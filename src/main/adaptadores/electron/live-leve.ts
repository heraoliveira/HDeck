import { seletoresDasLives } from '@shared/dados/catalogo.ts'
import type { Session, WebContents } from 'electron'
import { ALIVIAR_A_CADA_MS, cssLeve } from '../../nucleo/lives/leveza.ts'

/** Páginas ocultas em modo leve agora, por id: a sessão é a mesma do painel e do "Mostrar", que baixam tudo. */
const leves = new Set<number>()
const sessoesComFiltro = new WeakSet<Session>()

/** Um filtro por sessão: só imagens dos endereços do catálogo, e só as pedidas por uma página oculta leve. */
function filtrarImagens(s: Session): void {
  if (sessoesComFiltro.has(s)) return
  sessoesComFiltro.add(s)
  const { twitch, kick } = seletoresDasLives()
  s.webRequest.onBeforeRequest(
    { urls: [...twitch.imagensDispensaveis, ...kick.imagensDispensaveis], types: ['image'] },
    (d, cb) => cb({ cancel: d.webContentsId !== undefined && leves.has(d.webContentsId) }),
  )
}

/**
 * RN-104: a página oculta de uma live sem as imagens da plataforma, sem animações, sem desenhar o chat e
 * soltando a memória sem uso de tempos em tempos. O vídeo continua sendo baixado e tocado (RN-099).
 */
export class LiveLeve {
  private readonly id: number
  private readonly css: string
  private chaveCss: string | null = null
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly wc: WebContents,
    semDesenho: string | undefined,
  ) {
    this.id = wc.id
    this.css = cssLeve(semDesenho)
    filtrarImagens(wc.session)
    wc.on('dom-ready', () => {
      this.chaveCss = null // documento novo: a folha do anterior foi embora com ele
      if (this.timer) void this.porCss()
    })
    wc.once('destroyed', () => this.definir(false))
  }

  definir(ligado: boolean): void {
    if (ligado === (this.timer !== null)) return
    if (ligado) {
      leves.add(this.id)
      this.timer = setInterval(() => this.aliviar(), ALIVIAR_A_CADA_MS)
      void this.porCss()
      return
    }
    leves.delete(this.id)
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    const chave = this.chaveCss
    this.chaveCss = null
    if (chave && !this.wc.isDestroyed()) void this.wc.removeInsertedCSS(chave).catch(() => {})
  }

  private async porCss(): Promise<void> {
    if (this.wc.isDestroyed() || this.chaveCss) return
    const chave = await this.wc.insertCSS(this.css, { cssOrigin: 'user' }).catch(() => null)
    if (!chave || this.wc.isDestroyed()) return
    // Desligado enquanto a folha entrava: sai de novo.
    if (this.timer) this.chaveCss = chave
    else void this.wc.removeInsertedCSS(chave).catch(() => {})
  }

  /** O Chromium solta caches e lixo da página como faria com pouca memória no PC. */
  private aliviar(): void {
    if (this.wc.isDestroyed() || !this.wc.debugger.isAttached()) return
    void this.wc.debugger
      .sendCommand('Memory.simulatePressureNotification', { level: 'moderate' })
      .catch(() => {})
  }
}
