import type { WebContents } from 'electron'
import type { Log } from '../../nucleo/portas.ts'

/** Playlists de mídia já vistas (sem a query): não vale a pena ler o corpo delas de novo. */
const MAX_MIDIAS = 64

const ehPlaylist = (url: string, mime: string) => /mpegurl/i.test(mime) || /\.m3u8(\?|$)/i.test(url)

type Mensagem = {
  sessionId?: string
  requestId?: string
  response?: { url: string; mimeType: string }
}

/**
 * RN-093: descobre as qualidades que a transmissão oferece lendo a playlist HLS mestre que o
 * próprio player baixou (Twitch e Kick usam HLS). Usa o protocolo de depuração do Chromium só pelo
 * processo principal, sem nada na página: não clica, não baixa nada a mais, não muda o player.
 * Os players baixam a playlist num Worker, então os workers (e iframes de outro site) também são ouvidos.
 * O buffer do Network fica pequeno (os segmentos de vídeo não são guardados) e tudo é desligado
 * assim que a qualidade é confirmada.
 */
export class CapturaPlaylist {
  private ligada = false
  private readonly pedidos = new Map<string, string>()
  private readonly midias = new Set<string>()

  constructor(
    private readonly wc: WebContents,
    private readonly aoAchar: (texto: string) => void,
    private readonly log: Log,
  ) {}

  ativa(): boolean {
    return this.ligada
  }

  ligar(): void {
    if (this.ligada || this.wc.isDestroyed()) return
    const d = this.wc.debugger
    try {
      if (!d.isAttached()) d.attach('1.3')
    } catch (e) {
      this.log.aviso('qualidade da live: depuração indisponível', { erro: String(e) })
      return
    }
    this.ligada = true
    d.on('message', this.mensagem)
    d.once('detach', this.soltou)
    void this.preparar(undefined)
  }

  desligar(): void {
    if (!this.ligada) return
    this.ligada = false
    this.pedidos.clear()
    if (this.wc.isDestroyed()) return
    const d = this.wc.debugger
    d.removeListener('message', this.mensagem)
    d.removeListener('detach', this.soltou)
    try {
      if (d.isAttached()) d.detach()
    } catch {
      // Já solto (página fechada ou processo caído).
    }
  }

  private readonly soltou = () => {
    this.ligada = false
    this.pedidos.clear()
    if (!this.wc.isDestroyed()) this.wc.debugger.removeListener('message', this.mensagem)
  }

  private async preparar(sessionId: string | undefined): Promise<void> {
    const d = this.wc.debugger
    try {
      // Buffers pequenos: o corpo de uma playlist cabe; segmentos de vídeo não ficam na memória.
      await d.sendCommand(
        'Network.enable',
        { maxTotalBufferSize: 1_000_000, maxResourceBufferSize: 200_000 },
        sessionId,
      )
      await d.sendCommand(
        'Target.setAutoAttach',
        { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
        sessionId,
      )
    } catch {
      // Alvo fechou no meio (worker que terminou, página recarregando): nada a fazer.
    } finally {
      if (sessionId) await d.sendCommand('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {})
    }
  }

  private readonly mensagem = (_e: unknown, metodo: string, p: Mensagem, sessionId?: string) => {
    if (!this.ligada) return
    if (metodo === 'Target.attachedToTarget' && p.sessionId) {
      void this.preparar(p.sessionId)
      return
    }
    const chave = `${sessionId ?? ''}|${p.requestId ?? ''}`
    if (metodo === 'Network.responseReceived' && p.response) {
      if (!ehPlaylist(p.response.url, p.response.mimeType)) return
      const base = p.response.url.split('?')[0] ?? p.response.url
      if (!this.midias.has(base)) this.pedidos.set(chave, base)
      return
    }
    if (metodo === 'Network.loadingFinished' || metodo === 'Network.loadingFailed') {
      const base = this.pedidos.get(chave)
      if (base === undefined) return
      this.pedidos.delete(chave)
      if (metodo === 'Network.loadingFinished' && p.requestId)
        void this.lerCorpo(p.requestId, base, sessionId)
    }
  }

  private async lerCorpo(requestId: string, base: string, sessionId: string | undefined): Promise<void> {
    try {
      const r = (await this.wc.debugger.sendCommand('Network.getResponseBody', { requestId }, sessionId)) as {
        body: string
        base64Encoded: boolean
      }
      const texto = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body
      if (texto.includes('#EXT-X-STREAM-INF')) {
        if (this.ligada) this.aoAchar(texto)
        return
      }
      if (this.midias.size >= MAX_MIDIAS) this.midias.clear()
      this.midias.add(base)
    } catch {
      // Corpo descartado do buffer ou alvo fechado: a próxima playlist mestre resolve.
    }
  }
}
