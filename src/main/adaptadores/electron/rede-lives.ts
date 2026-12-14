import { type Session, session, type WebContents } from 'electron'
import type { Log } from '../../nucleo/portas.ts'
import { metadadosDoAgente, type PerfilDispositivo } from '../../nucleo/rede/dispositivo.ts'
import { depuradorFixo } from './live-playlist.ts'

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

/** Promessa com prazo: nada aqui pode prender a página da live sem carregar. */
function comLimite<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((ok, erro) => {
    const t = setTimeout(() => erro(new Error('sem resposta')), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        ok(v)
      },
      (e: unknown) => {
        clearTimeout(t)
        erro(e)
      },
    )
  })
}

/** Põe a sessão no proxy da ponte do grupo (vale para tudo o que usar a sessão). */
async function apontar(s: Session, porta: number): Promise<void> {
  const regra = `http://127.0.0.1:${porta}`
  if (proxyAplicado.get(s) === regra) return
  // Nem localhost sai direto (<-loopback>): tudo passa pela ponte.
  await s.setProxy({ mode: 'fixed_servers', proxyRules: regra, proxyBypassRules: '<-loopback>' })
  await s.closeAllConnections()
  proxyAplicado.set(s, regra)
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
async function aplicarDispositivo(wc: WebContents, r: RedeDaConta): Promise<void> {
  // Sem documento ainda não há processo da página, e o protocolo de depuração espera por ele para sempre:
  // a página abre em branco (local, sem rede) antes.
  if (!wc.getURL()) await comLimite(wc.loadURL('about:blank'), 5000)
  if (wc.isDestroyed()) return
  const d = wc.debugger
  depuradorFixo.add(wc)
  if (!d.isAttached()) d.attach('1.3')
  const versao = process.versions.chrome ?? ''
  const tentar = (metodo: string, p: Record<string, unknown>) =>
    comLimite(d.sendCommand(metodo, p), 3000).catch(() => {})
  const posto = scriptsPostos.get(wc)
  const script = async () => {
    if (posto?.script === r.script) return
    await comLimite(d.sendCommand('Page.enable'), 3000)
    if (posto) await tentar('Page.removeScriptToEvaluateOnNewDocument', { identifier: posto.id })
    const novo = (await comLimite(
      d.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: r.script }),
      3000,
    )) as { identifier: string }
    scriptsPostos.set(wc, { id: novo.identifier, script: r.script })
  }
  // Tudo de uma vez: a live espera por isto antes de carregar.
  await Promise.all([
    tentar('Emulation.setUserAgentOverride', {
      userAgent: wc.getUserAgent(),
      userAgentMetadata: metadadosDoAgente('Google Chrome', versao, r.perfil),
    }),
    tentar('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: r.perfil.nucleos }),
    r.fuso ? tentar('Emulation.setTimezoneOverride', { timezoneId: r.fuso }) : null,
    script(),
  ])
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
    await aplicarDispositivo(wc, r)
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
