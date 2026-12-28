import type { WebContents } from 'electron'
import type { Log } from '../../nucleo/portas.ts'

/** Páginas em que o depurador fica preso (o dispositivo do grupo, RN-192): a captura não o solta. */
export const depuradorFixo = new WeakSet<WebContents>()
/** RN-192: script do dispositivo do grupo de cada página de live, para os workers dela também. */
export const scriptDosWorkers = new WeakMap<WebContents, string>()

/** Playlists de mídia já vistas (sem a query): seguem direto, sem ler o corpo. */
const MAX_MIDIAS = 64

type Cabecalho = { name: string; value: string }

type Mensagem = {
  sessionId?: string
  targetInfo?: { type?: string }
  requestId?: string
  request?: { url: string }
  responseStatusCode?: number
  responseHeaders?: Cabecalho[]
}

/** Cabeçalhos que deixam de valer quando o corpo muda (o Chromium recalcula o tamanho). */
const SEM_VALOR_NO_CORPO_NOVO = new Set(['content-length', 'content-encoding', 'transfer-encoding'])

/**
 * RN-093: as qualidades que a transmissão oferece vêm da playlist HLS mestre que o próprio player
 * baixa (Twitch e Kick usam HLS). O protocolo de depuração do Chromium, só pelo processo principal e
 * sem nada na página, segura cada resposta .m3u8 por um instante:
 * - a mestre é lida (`aoAchar`) e, se `filtrar` devolver outra, o player recebe só a variante
 *   escolhida, então não tem outra qualidade para usar (nem a automática dele);
 * - as de mídia seguem como vieram (o corpo delas só é olhado uma vez por endereço).
 * Os players baixam a playlist num Worker, então os workers (e iframes de outro site) também são
 * ouvidos. Nada é baixado a mais e nenhum outro pedido é tocado.
 */
export class CapturaPlaylist {
  private ligada = false
  private readonly midias = new Set<string>()

  constructor(
    private readonly wc: WebContents,
    private readonly aoAchar: (texto: string) => void,
    private readonly log: Log,
    private readonly filtrar: (texto: string) => string | null = () => null,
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
    if (!this.ouvindo) {
      this.ouvindo = true
      d.on('message', this.mensagem)
      d.once('detach', this.soltou)
    }
    void this.preparar(undefined)
  }

  desligar(): void {
    if (!this.ligada) return
    this.ligada = false
    if (this.wc.isDestroyed()) return
    const d = this.wc.debugger
    if (depuradorFixo.has(this.wc)) {
      // RN-192: o depurador também segura o dispositivo do grupo nesta página: em vez de soltar, para só a
      // captura. Continua ouvindo para deixar seguir (sem mexer) qualquer resposta que ainda chegue presa,
      // e solta os workers, que levam a captura deles junto.
      void d.sendCommand('Fetch.disable').catch(() => {})
      void d
        .sendCommand('Target.setAutoAttach', {
          autoAttach: false,
          waitForDebuggerOnStart: false,
          flatten: true,
        })
        .catch(() => {})
      for (const sessionId of this.sessoes)
        void d.sendCommand('Target.detachFromTarget', { sessionId }).catch(() => {})
      this.sessoes.clear()
      return
    }
    this.ouvindo = false
    d.removeListener('message', this.mensagem)
    d.removeListener('detach', this.soltou)
    try {
      // Soltar o depurador libera qualquer resposta ainda segura.
      if (d.isAttached()) d.detach()
    } catch {
      // Já solto (página fechada ou processo caído).
    }
  }

  /** Sessões dos workers presas à captura (soltas ao desligar quando o depurador fica). */
  private readonly sessoes = new Set<string>()
  private ouvindo = false

  private readonly soltou = () => {
    this.ligada = false
    this.ouvindo = false
    this.sessoes.clear()
    if (!this.wc.isDestroyed()) this.wc.debugger.removeListener('message', this.mensagem)
  }

  private async preparar(sessionId: string | undefined, worker = false): Promise<void> {
    const d = this.wc.debugger
    // RN-192: antes da primeira linha do worker (ele está seguro até runIfWaitingForDebugger).
    const script = worker ? scriptDosWorkers.get(this.wc) : undefined
    if (script) void d.sendCommand('Runtime.evaluate', { expression: script }, sessionId).catch(() => {})
    try {
      await d.sendCommand(
        'Fetch.enable',
        { patterns: [{ urlPattern: '*.m3u8*', requestStage: 'Response' }] },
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

  private readonly mensagem = (_e: unknown, metodo: string, p: Mensagem, sessao?: string) => {
    // A página principal chega com sessão vazia, e o Electron recusa comandos com sessão vazia.
    const sessionId = sessao || undefined
    if (!this.ligada) {
      // Desligada com o depurador preso (RN-192): resposta presa segue como veio.
      if (metodo === 'Fetch.requestPaused' && p.requestId) void this.seguir(p.requestId, sessionId)
      return
    }
    if (metodo === 'Target.attachedToTarget' && p.sessionId) {
      this.sessoes.add(p.sessionId)
      void this.preparar(p.sessionId, p.targetInfo?.type === 'worker')
      return
    }
    if (metodo === 'Target.detachedFromTarget' && p.sessionId) {
      this.sessoes.delete(p.sessionId)
      return
    }
    if (metodo === 'Fetch.requestPaused' && p.requestId) void this.resposta(p, p.requestId, sessionId)
  }

  private seguir(requestId: string, sessionId: string | undefined): Promise<unknown> {
    return this.wc.debugger.sendCommand('Fetch.continueRequest', { requestId }, sessionId).catch(() => {})
  }

  private async resposta(p: Mensagem, requestId: string, sessionId: string | undefined): Promise<void> {
    const url = p.request?.url ?? ''
    const base = url.split('?')[0] ?? url
    const status = p.responseStatusCode ?? 0
    if (this.midias.has(base) || status < 200 || status >= 300) return void this.seguir(requestId, sessionId)
    try {
      const r = (await this.wc.debugger.sendCommand('Fetch.getResponseBody', { requestId }, sessionId)) as {
        body: string
        base64Encoded: boolean
      }
      const texto = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body
      if (!texto.includes('#EXT-X-STREAM-INF')) {
        if (this.midias.size >= MAX_MIDIAS) this.midias.clear()
        this.midias.add(base)
        return void this.seguir(requestId, sessionId)
      }
      this.aoAchar(texto)
      const filtrada = this.filtrar(texto)
      if (filtrada === null) return void this.seguir(requestId, sessionId)
      await this.wc.debugger.sendCommand(
        'Fetch.fulfillRequest',
        {
          requestId,
          responseCode: status,
          responseHeaders: (p.responseHeaders ?? []).filter(
            (h) => !SEM_VALOR_NO_CORPO_NOVO.has(h.name.toLowerCase()),
          ),
          body: Buffer.from(filtrada, 'utf8').toString('base64'),
        },
        sessionId,
      )
    } catch {
      // Alvo fechou ou o corpo não veio: a resposta segue como estava.
      await this.seguir(requestId, sessionId)
    }
  }
}
