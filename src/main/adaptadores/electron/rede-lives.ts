import { type Session, session, type WebContents } from 'electron'
import type { Log } from '../../nucleo/portas.ts'
import { metadadosDoAgente, type PerfilDispositivo } from '../../nucleo/rede/dispositivo.ts'
import { depuradorFixo, scriptDosWorkers } from './live-playlist.ts'

/** RN-191/RN-192: a ponte de rede e o dispositivo do grupo de uma conta. */
export type RedeDaConta = { porta: number; perfil: PerfilDispositivo; fuso: string; script: string }

/**
 * Quem sabe a rede de cada conta (o index liga isto ao núcleo e às pontes). Sem rede (null), nada da conta
 * carrega: as lives nunca saem fora da rede do grupo (RN-191).
 */
export const redeDasContas: { daConta: (contaId: string) => RedeDaConta | null; log: Log | null } = {
  daConta: () => null,
  log: null,
}

const proxyAplicado = new WeakMap<Session, string>()

/** Põe a sessão no proxy da ponte do grupo (vale para tudo o que usar a sessão). */
const apontando = new WeakMap<Session, Promise<void>>()

/**
 * Põe a sessão no proxy da ponte do grupo. Uma troca por vez por sessão (duas páginas da mesma conta
 * abrindo juntas não se atrapalham), e só fecha as conexões abertas quando a sessão já usava outra ponte
 * (a conta mudou de grupo): fechar à toa derrubaria a página que acabou de começar a carregar.
 */
function apontar(s: Session, porta: number): Promise<void> {
  const regra = `http://127.0.0.1:${porta}`
  const antes = apontando.get(s) ?? Promise.resolve()
  const agora = antes
    .catch(() => {})
    .then(async () => {
      const anterior = proxyAplicado.get(s)
      if (anterior === regra) return
      // Nem localhost sai direto (<-loopback>): tudo passa pela ponte.
      await s.setProxy({ mode: 'fixed_servers', proxyRules: regra, proxyBypassRules: '<-loopback>' })
      if (anterior) await s.closeAllConnections()
      proxyAplicado.set(s, regra)
    })
  apontando.set(s, agora)
  return agora
}

/** Sessão (só em memória) que sai pela rede do grupo de uma conta: estado público do canal (RN-096). */
export async function sessaoDaRede(contaOuRota: { contaId: string } | { porta: number }): Promise<Session> {
  const porta = 'porta' in contaOuRota ? contaOuRota.porta : redeDasContas.daConta(contaOuRota.contaId)?.porta
  if (!porta) throw new Error('a rede do grupo não está pronta')
  const s = session.fromPartition(`hdeck-rede-${porta}`)
  await apontar(s, porta)
  return s
}

/** Script do dispositivo posto em cada página (id no protocolo e o texto), para trocar se o grupo mudar. */
const scriptsPostos = new WeakMap<WebContents, { id: string; script: string }>()

/**
 * RN-192 nas lives: a página se apresenta como o computador do grupo (Windows, núcleos, fuso, memória e
 * ruído de desenho e áudio), pelo protocolo de depuração do Chromium, antes do primeiro documento.
 */
/**
 * Os comandos vão antes da primeira navegação e sem esperar resposta: a página ainda não tem processo, e
 * o Chromium guarda os comandos e os aplica quando o processo da página nasce, antes do primeiro
 * documento. Esperar a resposta aqui faria a live esperar à toa (ou para sempre).
 */
function aplicarDispositivo(wc: WebContents, r: RedeDaConta): void {
  if (wc.isDestroyed()) return
  const d = wc.debugger
  depuradorFixo.add(wc)
  if (!d.isAttached()) d.attach('1.3')
  const versao = process.versions.chrome ?? ''
  const enviar = (metodo: string, p?: Record<string, unknown>): Promise<unknown> =>
    d.sendCommand(metodo, p).catch((e: unknown) => {
      redeDasContas.log?.aviso('a live não aceitou parte do dispositivo do grupo', {
        metodo,
        erro: String(e),
      })
    })
  void enviar('Emulation.setUserAgentOverride', {
    userAgent: wc.getUserAgent(),
    userAgentMetadata: metadadosDoAgente('Google Chrome', versao, r.perfil),
  })
  void enviar('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: r.perfil.nucleos })
  if (r.fuso) void enviar('Emulation.setTimezoneOverride', { timezoneId: r.fuso })
  scriptDosWorkers.set(wc, r.script)
  const posto = scriptsPostos.get(wc)
  if (posto?.script !== r.script) {
    void enviar('Page.enable')
    if (posto?.id) void enviar('Page.removeScriptToEvaluateOnNewDocument', { identifier: posto.id })
    const marca = { id: '', script: r.script }
    scriptsPostos.set(wc, marca)
    void enviar('Page.addScriptToEvaluateOnNewDocument', { source: r.script }).then((v) => {
      const id = (v as { identifier?: string } | undefined)?.identifier
      if (id) marca.id = id
    })
  }
}

/**
 * Antes de qualquer página de live (oculta, painel, "Mostrar", login) carregar: sessão no proxy do grupo,
 * WebRTC só pelo proxy e o dispositivo do grupo. Devolve false (e a página não carrega) sem a rede do grupo.
 */
export async function prepararPaginaDaConta(
  wc: WebContents,
  contaId: string,
  particao: string,
): Promise<boolean> {
  const r = redeDasContas.daConta(contaId)
  if (!r || wc.isDestroyed()) {
    if (!r) redeDasContas.log?.aviso('live sem a rede do grupo; não abre', { conta: contaId })
    return false
  }
  try {
    await apontar(session.fromPartition(particao), r.porta)
    if (wc.isDestroyed()) return false
    wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    aplicarDispositivo(wc, r)
    return !wc.isDestroyed()
  } catch (e) {
    redeDasContas.log?.aviso('a live não preparou a rede do grupo', { conta: contaId, erro: String(e) })
    // A sessão está no proxy: sem o dispositivo a página pode abrir; sem o proxy, não.
    return (
      proxyAplicado.get(session.fromPartition(particao)) === `http://127.0.0.1:${r.porta}` &&
      !wc.isDestroyed()
    )
  }
}

/** Carrega a URL só depois de preparar a rede do grupo (RN-191). */
export function carregarNaRede(wc: WebContents, contaId: string, particao: string, url: string): void {
  void prepararPaginaDaConta(wc, contaId, particao).then((ok) => {
    if (ok && !wc.isDestroyed()) void wc.loadURL(url).catch(() => {})
  })
}
