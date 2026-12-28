import { promises as dnsP } from 'node:dns'
import {
  Agent,
  createServer,
  type IncomingMessage,
  request as pedidoHttp,
  type Server,
  type ServerResponse,
} from 'node:http'
import { Agent as AgenteHttps, request as pedidoHttps } from 'node:https'
import { connect as conectarTcp, isIP, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { Duplex } from 'node:stream'
import { connect as conectarTls } from 'node:tls'
import type { ProxyComSenha } from '@shared/util/proxy.ts'

/**
 * Para onde a ponte manda as conexões: direto para a internet ou pelo proxy do grupo. `placa` (RN-193):
 * nome da placa de rede do Windows por onde tudo sai (ex.: "Wi-Fi"); sem placa, a rota padrão do PC.
 */
export type Saida = ({ modo: 'direta' } | { modo: 'proxy'; proxy: ProxyComSenha }) & {
  placa?: string | null
  /** RN-193: placa Wi-Fi só vale ligada nesta rede (SSID); noutra rede Wi-Fi, o grupo fica sem internet. */
  wifi?: string | null
}

type Conectar = (host: string, porta: number) => Promise<Socket>

/** RN-193: IPv4 atual de uma placa de rede conectada (null = sem rede nela agora). */
export function enderecoDaPlaca(placa: string): string | null {
  const a = networkInterfaces()[placa]?.find((x) => x.family === 'IPv4' && !x.internal)
  // 169.254.x.x = o Windows não conseguiu endereço (placa sem rede de verdade).
  return a && !a.address.startsWith('169.254.') ? a.address : null
}

/**
 * RN-193: resolve o nome pela própria placa (servidores públicos, consultados a partir do IP dela): nem
 * o DNS sai pela outra rede.
 */
const resolvedores = new Map<string, dnsP.Resolver>()
export async function resolverNaPlaca(host: string, ip: string): Promise<string> {
  let r = resolvedores.get(ip)
  if (!r) {
    r = new dnsP.Resolver({ timeout: 4000, tries: 2 })
    r.setLocalAddress(ip)
    r.setServers(['1.1.1.1', '8.8.8.8', '9.9.9.9'])
    resolvedores.set(ip, r)
  }
  const ips = await r.resolve4(host)
  if (!ips[0]) throw new Error(`não achei ${host}`)
  return ips[0]
}

export type ResultadoTeste = {
  ip: string
  pais: string
  cidade: string
  fuso: string
  /** Dona do IP (ex.: "AS28573 Claro S.A."): mostra se o proxy é mesmo de internet de casa. */
  operadora: string
  /** O IP mudou entre duas conexões seguidas (proxy rotativo). */
  rotativo: boolean
}

const ESPERA_MS = 15_000

type Criar = (o: unknown, cb: (e: Error | null, s?: Duplex) => void) => undefined

/**
 * Agente HTTP cuja única forma de conectar é `criar`. Atenção: `createConnection` nas opções do pedido é
 * ignorado quando há agente (e `agent: false` cria um agente padrão, que conecta direto!). Por isso a
 * conexão é trocada no próprio agente.
 */
function agente<A extends Agent>(a: A, criar: Criar): A {
  ;(a as unknown as { createConnection: Criar }).createConnection = criar
  return a
}
const CABECALHOS_PROXY = ['proxy-connection', 'proxy-authorization', 'proxy-authenticate']

/** O alvo (o site) não respondeu ao proxy: não é falha do proxy. */
class ErroDoAlvo extends Error {}

/** RN-193: a placa de rede do grupo não está conectada (conta como falha da rede do grupo). */
class ErroDaPlaca extends Error {}

/** Erro que diz que a rede (não o site) falhou: sem rota, rede fora, endereço indisponível, sem resposta. */
function falhaDeRede(e: unknown): boolean {
  const c = (e as { code?: string }).code ?? ''
  return (
    ['ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'EADDRNOTAVAIL', 'ETIMEDOUT', 'EINVAL'].includes(c) ||
    /^sem resposta de /.test(String((e as Error).message ?? ''))
  )
}

/** RN-193: nome que o Windows dá às placas Wi-Fi (para nunca tratar uma delas como cabo). */
export const PARECE_WIFI = /wi-?fi|wireless|wlan|802\.11/i

/** Lê bytes do socket até `fim` aparecer (ou até `limite`); o que sobrar volta para o socket. */
function lerAte(s: Socket, fim: (b: Buffer) => number, limite = 16_384): Promise<Buffer> {
  return new Promise((ok, erro) => {
    let acumulado = Buffer.alloc(0)
    const aoDado = (d: Buffer) => {
      acumulado = Buffer.concat([acumulado, d])
      const n = fim(acumulado)
      if (n >= 0) {
        limpar()
        const sobra = acumulado.subarray(n)
        if (sobra.length > 0) s.unshift(sobra)
        ok(acumulado.subarray(0, n))
      } else if (acumulado.length > limite) {
        limpar()
        erro(new Error('resposta grande demais do proxy'))
      }
    }
    const aoFim = () => {
      limpar()
      erro(new Error('o proxy fechou a conexão'))
    }
    const aoErro = (e: Error) => {
      limpar()
      erro(e)
    }
    const limpar = () => {
      s.off('data', aoDado)
      s.off('end', aoFim)
      s.off('close', aoFim)
      s.off('error', aoErro)
      s.pause()
    }
    s.on('data', aoDado)
    s.once('end', aoFim)
    s.once('close', aoFim)
    s.once('error', aoErro)
    s.resume()
  })
}

const fimDoCabecalho = (b: Buffer) => {
  const i = b.indexOf('\r\n\r\n')
  return i < 0 ? -1 : i + 4
}

const tamanho = (n: number) => (b: Buffer) => (b.length >= n ? n : -1)

/** O PC tem IPv4 numa placa ligada? */
const temIpv4 = (): boolean =>
  Object.values(networkInterfaces()).some((l) =>
    l?.some((x) => x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.')),
  )

/**
 * RN-192: como o grupo sai direto (sem proxy nem placa). Em IPv6 cada aparelho da casa tem um endereço só
 * dele, e todos os grupos mostrariam o mesmo: o deste PC. Em IPv4 os sites só veem o endereço do roteador,
 * igual para todos os aparelhos da casa. IPv6 só sobra para um PC sem IPv4 nenhum.
 */
export function familiaDireta(host: string, ipv4: boolean = temIpv4()): 4 | undefined {
  if (!ipv4) return undefined
  if (isIP(host) === 6 && host !== '::1')
    throw new Error('endereço IPv6: mostraria aos sites o endereço deste PC')
  return isIP(host) === 6 ? undefined : 4
}

function abrirTcp(
  host: string,
  porta: number,
  o: { localAddress?: string; family?: 4 | undefined } = {},
): Promise<Socket> {
  return new Promise((ok, erro) => {
    const s = conectarTcp({
      host,
      port: porta,
      ...(o.localAddress ? { localAddress: o.localAddress } : {}),
      ...(o.family ? { family: o.family } : {}),
    })
    s.setNoDelay(true)
    const t = setTimeout(() => {
      s.destroy()
      erro(new Error(`sem resposta de ${host}:${porta}`))
    }, ESPERA_MS)
    s.once('connect', () => {
      clearTimeout(t)
      s.removeAllListeners('error')
      ok(s)
    })
    s.once('error', (e) => {
      clearTimeout(t)
      erro(e)
    })
  })
}

/** Túnel por um proxy HTTP (CONNECT). */
async function tunelHttp(p: ProxyComSenha, host: string, porta: number, conectar: Conectar): Promise<Socket> {
  const s = await conectar(p.host, p.porta)
  try {
    const alvo = `${isIP(host) === 6 ? `[${host}]` : host}:${porta}`
    let pedido = `CONNECT ${alvo} HTTP/1.1\r\nHost: ${alvo}\r\n`
    if (p.usuario || p.senha)
      pedido += `Proxy-Authorization: Basic ${Buffer.from(`${p.usuario}:${p.senha}`).toString('base64')}\r\n`
    s.write(`${pedido}\r\n`)
    const t = setTimeout(() => s.destroy(new Error('o proxy não respondeu')), ESPERA_MS)
    const cab = await lerAte(s, fimDoCabecalho).finally(() => clearTimeout(t))
    const status = /^HTTP\/1\.[01] (\d{3})/.exec(cab.toString('latin1'))?.[1]
    if (status === '407') throw new Error('o proxy recusou o usuário e a senha')
    if (status && /^5/.test(status)) throw new ErroDoAlvo(`o proxy não conseguiu conectar (${status})`)
    if (status !== '200') throw new Error(`o proxy respondeu ${status ?? '?'}`)
    return s
  } catch (e) {
    s.destroy()
    throw e
  }
}

/** Túnel por um proxy SOCKS5 (RFC 1928, com usuário e senha da RFC 1929). O nome vai para o proxy resolver. */
async function tunelSocks5(
  p: ProxyComSenha,
  host: string,
  porta: number,
  conectar: Conectar,
): Promise<Socket> {
  const s = await conectar(p.host, p.porta)
  const t = setTimeout(() => s.destroy(new Error('o proxy não respondeu')), ESPERA_MS)
  try {
    const comSenha = p.usuario.length > 0 || p.senha.length > 0
    s.write(Buffer.from(comSenha ? [5, 2, 0, 2] : [5, 1, 0]))
    const escolha = await lerAte(s, tamanho(2))
    if (escolha[0] !== 5) throw new Error('o proxy não fala SOCKS5')
    if (escolha[1] === 2) {
      const u = Buffer.from(p.usuario, 'utf8')
      const k = Buffer.from(p.senha, 'utf8')
      if (u.length > 255 || k.length > 255) throw new Error('usuário ou senha longos demais')
      s.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([k.length]), k]))
      const r = await lerAte(s, tamanho(2))
      if (r[1] !== 0) throw new Error('o proxy recusou o usuário e a senha')
    } else if (escolha[1] !== 0) {
      throw new Error(comSenha ? 'o proxy não aceitou o login' : 'o proxy pede usuário e senha')
    }
    let endereco: Buffer
    const v = isIP(host)
    if (v === 4) endereco = Buffer.from([1, ...host.split('.').map(Number)])
    else if (v === 6) {
      const partes = expandirIpv6(host)
      endereco = Buffer.concat([Buffer.from([4]), partes])
    } else {
      const nome = Buffer.from(host, 'utf8')
      if (nome.length > 255) throw new Error('endereço longo demais')
      endereco = Buffer.concat([Buffer.from([3, nome.length]), nome])
    }
    s.write(Buffer.concat([Buffer.from([5, 1, 0]), endereco, Buffer.from([porta >> 8, porta & 255])]))
    const cab = await lerAte(s, (b) => {
      if (b.length < 5) return -1
      const tipo = b[3]
      const n = tipo === 1 ? 4 : tipo === 4 ? 16 : tipo === 3 ? 1 + (b[4] ?? 0) : 0
      const total = 4 + n + 2
      return b.length >= total ? total : -1
    })
    if (cab[1] !== 0) throw new ErroDoAlvo(`o proxy não conseguiu conectar (código ${cab[1]})`)
    return s
  } catch (e) {
    s.destroy()
    throw e
  } finally {
    clearTimeout(t)
  }
}

function expandirIpv6(ip: string): Buffer {
  const [a = '', b = ''] = ip.split('::')
  const esq = a ? a.split(':') : []
  const dir = b ? b.split(':') : []
  const meio = ip.includes('::') ? Array(8 - esq.length - dir.length).fill('0') : []
  const grupos = [...esq, ...meio, ...dir]
  const out = Buffer.alloc(16)
  for (const [i, g] of grupos.slice(0, 8).entries()) out.writeUInt16BE(Number.parseInt(g || '0', 16), i * 2)
  return out
}

/** "host:porta" do CONNECT (aceita [IPv6]:porta). */
export function lerAlvo(texto: string): { host: string; porta: number } | null {
  const m = /^(\[([0-9A-Fa-f:.]+)\]|[^:\s]+):(\d{1,5})$/.exec(texto)
  if (!m) return null
  const porta = Number(m[3])
  if (porta < 1 || porta > 65535) return null
  return { host: m[2] ?? m[1]!, porta }
}

/**
 * RN-190/RN-191: a ponte de rede de um grupo. Um proxy HTTP em 127.0.0.1 (porta aleatória) que o navegador
 * das contas do grupo e as lives dele usam como único caminho para a internet. Cada conexão sai pelo
 * proxy do grupo; sem proxy, direto. **Com proxy, nunca sai direto**: se o proxy não responde, a conexão
 * falha (a página mostra erro de rede) e nada vai pela internet do PC. Trocar o proxy vale na hora: as
 * conexões abertas são fechadas e as novas já saem pelo proxy novo; a porta da ponte não muda.
 */
export class PonteProxy {
  private servidor: Server | null = null
  private saida: Saida = { modo: 'direta' }
  private readonly abertas = new Set<Duplex>()
  private falhasSeguidas = 0
  porta = 0

  constructor(
    /** Chamado quando o proxy (ou a placa) falha 3 vezes seguidas (e de novo quando volta a funcionar). */
    private readonly aoMudarSaude: (ok: boolean, erro: string) => void = () => {},
    private readonly placas: {
      endereco: (placa: string) => string | null
      resolver: (host: string, ip: string) => Promise<string>
      /** SSID atual da placa (undefined = não é Wi-Fi). */
      ssid: (placa: string) => string | undefined
    } = { endereco: enderecoDaPlaca, resolver: resolverNaPlaca, ssid: () => undefined },
    /** Registro das conexões que falharam (só host:porta e o motivo). */
    private readonly aoFalhar: (alvo: string, erro: string) => void = () => {},
  ) {}

  /**
   * Como abrir uma conexão TCP pela placa escolhida. Sem placa, pela rota padrão do PC. Com placa, nunca
   * pela outra: sem endereço na placa, falha.
   */
  private conectorDa({ modo, placa, wifi }: Saida): Conectar {
    // Pelo proxy os sites veem o endereço dele, não o do PC: ele pode ser alcançado por IPv6.
    if (!placa) return async (h, p) => abrirTcp(h, p, modo === 'direta' ? { family: familiaDireta(h) } : {})
    return async (h, p) => {
      const agora = this.placas.ssid(placa)
      // Placa com nome de Wi-Fi que o netsh não mostrou também conta como Wi-Fi: sem a rede escolhida
      // conferida, nada sai (nunca sai por uma rede Wi-Fi qualquer).
      if (agora !== undefined || wifi || PARECE_WIFI.test(placa)) {
        // Placa Wi-Fi: só na rede escolhida. Noutra (ex.: o roteador de casa) ou desconectada, nada sai.
        if (!wifi) throw new ErroDaPlaca(`a placa "${placa}" é Wi-Fi e o grupo não tem a rede dela escolhida`)
        if (agora !== wifi) throw new ErroDaPlaca(`o Wi-Fi "${placa}" não está na rede "${wifi}"`)
      }
      const ip = this.placas.endereco(placa)
      if (!ip) throw new ErroDaPlaca(`a placa de rede "${placa}" não está conectada`)
      const destino = isIP(h)
        ? h
        : await this.placas.resolver(h, ip).catch((e: unknown) => {
            throw new ErroDaPlaca(`o DNS pela placa "${placa}" falhou: ${String((e as Error).message ?? e)}`)
          })
      return abrirTcp(destino, p, { localAddress: ip })
    }
  }

  private conectarPela(s: Saida, host: string, porta: number): Promise<Socket> {
    const c = this.conectorDa(s)
    return s.modo === 'direta'
      ? c(host, porta)
      : s.proxy.tipo === 'socks5'
        ? tunelSocks5(s.proxy, host, porta, c)
        : tunelHttp(s.proxy, host, porta, c)
  }

  async iniciar(): Promise<number> {
    if (this.servidor) return this.porta
    const sv = createServer((req, res) => this.pedidoSimples(req, res))
    sv.on('connect', (req: IncomingMessage, cliente: Duplex, inicio: Buffer) =>
      this.tunel(req, cliente, inicio),
    )
    sv.on('clientError', (_e, s) => s.destroy())
    sv.keepAliveTimeout = 30_000
    await new Promise<void>((ok, erro) => {
      sv.once('error', erro)
      sv.listen(0, '127.0.0.1', () => {
        sv.off('error', erro)
        ok()
      })
    })
    this.servidor = sv
    const end = sv.address()
    this.porta = typeof end === 'object' && end ? end.port : 0
    return this.porta
  }

  /** Troca por onde sai (vale na hora: fecha as conexões abertas pela saída antiga). */
  definirSaida(s: Saida): void {
    this.saida = s
    this.falhasSeguidas = 0
    for (const c of this.abertas) c.destroy()
    this.abertas.clear()
  }

  /** RN-193: a rede Wi-Fi mudou: fecha tudo (as conexões novas conferem a rede de novo). */
  reiniciarConexoes(): void {
    for (const c of this.abertas) c.destroy()
    this.abertas.clear()
  }

  get modo(): Saida['modo'] {
    return this.saida.modo
  }

  get saidaAtual(): Saida {
    return this.saida
  }

  /** Abre uma conexão até host:porta pela saída atual. Com proxy, nunca abre direto. */
  async abrir(host: string, porta: number): Promise<Socket> {
    const s = this.saida
    try {
      const sock = await this.conectarPela(s, host, porta)
      if (s !== this.saida) {
        // A saída mudou enquanto conectava: esta conexão é da saída antiga.
        sock.destroy()
        throw new Error('a rede do grupo mudou')
      }
      if (this.falhasSeguidas >= 3) this.aoMudarSaude(true, '')
      this.falhasSeguidas = 0
      // Os bytes que sobraram da conversa com o proxy esperam no socket pausado: volta a fluir no
      // próximo tique, depois que quem pediu já está ouvindo.
      process.nextTick(() => sock.resume())
      return sock
    } catch (e) {
      this.aoFalhar(`${host}:${porta}`, String((e as Error).message ?? e))
      const daRede =
        e instanceof ErroDaPlaca ||
        (s.modo === 'proxy' && !(e instanceof ErroDoAlvo)) ||
        // RN-193: sem proxy, pela placa escolhida: rede inalcançável ou sem resposta é falha da placa.
        (s.modo === 'direta' && !!s.placa && falhaDeRede(e))
      if (s === this.saida && daRede) {
        this.falhasSeguidas++
        if (this.falhasSeguidas === 3) this.aoMudarSaude(false, String((e as Error).message ?? e))
      }
      throw e
    }
  }

  private guardar(c: Duplex): void {
    this.abertas.add(c)
    c.once('close', () => this.abertas.delete(c))
  }

  private tunel(req: IncomingMessage, cliente: Duplex, inicio: Buffer): void {
    this.guardar(cliente)
    cliente.on('error', () => cliente.destroy())
    const alvo = lerAlvo(req.url ?? '')
    if (!alvo) {
      cliente.end('HTTP/1.1 400 Bad Request\r\n\r\n')
      return
    }
    this.abrir(alvo.host, alvo.porta).then(
      (fora) => {
        if (cliente.destroyed) {
          fora.destroy()
          return
        }
        this.guardar(fora)
        fora.on('error', () => cliente.destroy())
        fora.on('close', () => cliente.destroy())
        cliente.on('close', () => fora.destroy())
        cliente.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (inicio.length > 0) fora.write(inicio)
        fora.pipe(cliente)
        cliente.pipe(fora)
        fora.resume()
      },
      () => {
        if (!cliente.destroyed) cliente.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
      },
    )
  }

  /** Pedido http:// comum (sem CONNECT): vai pelo mesmo túnel até o site. */
  private pedidoSimples(req: IncomingMessage, res: ServerResponse): void {
    let url: URL
    try {
      url = new URL(req.url ?? '')
    } catch {
      res.writeHead(400).end()
      return
    }
    if (url.protocol !== 'http:') {
      res.writeHead(400).end()
      return
    }
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const porta = Number(url.port || 80)
    const cabecalhos = { ...req.headers }
    for (const k of CABECALHOS_PROXY) delete cabecalhos[k]
    const fora = pedidoHttp({
      method: req.method,
      path: `${url.pathname}${url.search}`,
      headers: cabecalhos,
      host,
      port: porta,
      agent: agente(new Agent({ keepAlive: false, maxSockets: 1 }), (_o, cb) => {
        this.abrir(host, porta).then(
          (s) => {
            this.guardar(s)
            cb(null, s)
          },
          (e: Error) => cb(e),
        )
        return undefined
      }),
    })
    fora.on('response', (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers)
      r.pipe(res)
    })
    fora.on('error', () => {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    req.pipe(fora)
  }

  /**
   * RN-190: confere a saída e descobre o IP, o lugar e o fuso dela (ipinfo.io, por HTTPS e pela própria
   * saída). Só roda quando a dona testa ou salva o proxy.
   */
  /** Uma consulta ao ipinfo.io pela saída (conexão nova a cada vez). */
  private async consultar(saida: Saida): Promise<Record<string, unknown>> {
    const abrir = (host: string, porta: number) => this.conectarPela(saida, host, porta)
    const corpo = await new Promise<string>((ok, erro) => {
      const req = pedidoHttps(
        {
          host: 'ipinfo.io',
          path: '/json',
          method: 'GET',
          headers: { accept: 'application/json', 'user-agent': 'HDeck' },
          agent: agente(new AgenteHttps({ keepAlive: false, maxSockets: 1 }), (_o, cb) => {
            abrir('ipinfo.io', 443).then(
              (s) => cb(null, conectarTls({ socket: s, servername: 'ipinfo.io' })),
              (e: Error) => cb(e),
            )
            return undefined
          }),
        },
        (r) => {
          let txt = ''
          r.setEncoding('utf8')
          r.on('data', (d: string) => {
            txt += d
            if (txt.length > 64_000) req.destroy(new Error('resposta grande demais'))
          })
          r.on('end', () =>
            r.statusCode === 200 ? ok(txt) : erro(new Error(`o teste respondeu ${r.statusCode}`)),
          )
        },
      )
      req.setTimeout(ESPERA_MS * 2, () => req.destroy(new Error('o teste demorou demais')))
      req.on('error', erro)
      req.end()
    })
    return JSON.parse(corpo) as Record<string, unknown>
  }

  /**
   * RN-190: confere a saída e descobre o IP, o lugar, o fuso e a operadora dela (ipinfo.io, por HTTPS e
   * pela própria saída). Consulta duas vezes, por conexões diferentes: proxy que troca de IP a cada
   * conexão (rotativo) faz o jogo ver a mesma conta vindo de vários lugares e derruba o login.
   */
  async testar(saida: Saida = this.saida): Promise<ResultadoTeste> {
    const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
    const a = await this.consultar(saida)
    const ip = texto(a.ip, 64)
    if (!ip) throw new Error('o teste não trouxe o IP')
    const b = await this.consultar(saida).catch(() => null)
    const outro = b ? texto(b.ip, 64) : ''
    return {
      ip,
      pais: texto(a.country, 80),
      cidade: [texto(a.city, 60), texto(a.region, 60)].filter(Boolean).join(', '),
      fuso: texto(a.timezone, 64),
      operadora: texto(a.org, 120),
      rotativo: outro !== '' && outro !== ip,
    }
  }

  async parar(): Promise<void> {
    for (const c of this.abertas) c.destroy()
    this.abertas.clear()
    const sv = this.servidor
    this.servidor = null
    if (sv) await new Promise<void>((ok) => sv.close(() => ok()))
  }
}
