import { createServer as criarHttp, request } from 'node:http'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { familiaDireta, lerAlvo, PonteProxy } from '../../src/main/adaptadores/node/ponte-proxy.ts'

const fechar: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const f of fechar.splice(0).reverse()) await f()
})

const ouvir = (s: Server, porta = 0) =>
  new Promise<number>((ok) =>
    s.listen(porta, '127.0.0.1', () => {
      fechar.push(() => new Promise<void>((r) => (s.listening ? s.close(() => r()) : r())))
      const e = s.address()
      ok(typeof e === 'object' && e ? e.port : 0)
    }),
  )

/** Site falso: responde "oi de <porta>" e conta as conexões que recebeu. */
async function site() {
  const estado = { conexoes: 0, porta: 0 }
  const sv = criarHttp((_q, r) => r.end(`oi de ${estado.porta}`))
  sv.on('connection', () => estado.conexoes++)
  estado.porta = await ouvir(sv)
  return estado
}

/** Proxy SOCKS5 falso (com usuário e senha opcionais) que só conecta em 127.0.0.1. */
async function socks5(cred?: { u: string; k: string }, portaFixa = 0) {
  const estado = { usos: 0, nomes: [] as string[], porta: 0 }
  const sv = createServer((c: Socket) => {
    let fase = 0
    let buf = Buffer.alloc(0)
    c.on('error', () => {})
    c.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      if (fase === 0 && buf.length >= 2 + (buf[1] ?? 0)) {
        const metodos = [...buf.subarray(2, 2 + buf[1]!)]
        buf = buf.subarray(2 + buf[1]!)
        if (cred && metodos.includes(2)) {
          c.write(Buffer.from([5, 2]))
          fase = 1
        } else if (!cred && metodos.includes(0)) {
          c.write(Buffer.from([5, 0]))
          fase = 2
        } else {
          c.end(Buffer.from([5, 0xff]))
          return
        }
      }
      if (fase === 1 && buf.length >= 2) {
        const ul = buf[1]!
        if (buf.length < 3 + ul) return
        const kl = buf[2 + ul]!
        if (buf.length < 3 + ul + kl) return
        const u = buf.subarray(2, 2 + ul).toString()
        const k = buf.subarray(3 + ul, 3 + ul + kl).toString()
        buf = buf.subarray(3 + ul + kl)
        if (u !== cred?.u || k !== cred?.k) {
          c.end(Buffer.from([1, 1]))
          return
        }
        c.write(Buffer.from([1, 0]))
        fase = 2
      }
      if (fase === 2 && buf.length >= 7) {
        if (buf[3] !== 3) return void c.end(Buffer.from([5, 8, 0, 1, 0, 0, 0, 0, 0, 0]))
        const n = buf[4]!
        if (buf.length < 7 + n) return
        const nome = buf.subarray(5, 5 + n).toString()
        const porta = buf.readUInt16BE(5 + n)
        estado.nomes.push(nome)
        estado.usos++
        fase = 3
        const resto = buf.subarray(7 + n)
        let respondeu = false
        const fora = connect({ host: '127.0.0.1', port: porta }, () => {
          respondeu = true
          c.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]))
          if (resto.length) fora.write(resto)
          c.removeAllListeners('data')
          c.pipe(fora)
          fora.pipe(c)
        })
        // Como um proxy de verdade: o site recusou = código 5 (conexão recusada).
        fora.on('error', () => (respondeu ? c.destroy() : c.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]))))
      }
    })
  })
  estado.porta = await ouvir(sv, portaFixa)
  const fecharJa = () => new Promise<void>((r) => sv.close(() => r()))
  return Object.assign(estado, { fecharJa })
}

/** Proxy HTTP falso (CONNECT) com usuário e senha. */
async function proxyHttp(u: string, k: string) {
  const estado = { usos: 0, porta: 0 }
  const sv = criarHttp((_q, r) => r.writeHead(405).end())
  sv.on('connect', (req, c: Socket, inicio: Buffer) => {
    const esperado = `Basic ${Buffer.from(`${u}:${k}`).toString('base64')}`
    if (req.headers['proxy-authorization'] !== esperado) {
      c.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
      return
    }
    estado.usos++
    const porta = Number((req.url ?? '').split(':').pop())
    const fora = connect({ host: '127.0.0.1', port: porta }, () => {
      c.write('HTTP/1.1 200 OK\r\n\r\n')
      if (inicio.length) fora.write(inicio)
      c.pipe(fora)
      fora.pipe(c)
    })
    fora.on('error', () => c.destroy())
  })
  estado.porta = await ouvir(sv)
  return estado
}

async function ponte() {
  const p = new PonteProxy()
  await p.iniciar()
  fechar.push(() => p.parar())
  return p
}

/** GET pelo CONNECT da ponte (como o navegador faz com https). */
function viaConnect(
  portaPonte: number,
  host: string,
  portaAlvo: number,
): Promise<{ status: number; corpo: string }> {
  return new Promise((ok, erro) => {
    const req = request({
      host: '127.0.0.1',
      port: portaPonte,
      method: 'CONNECT',
      path: `${host}:${portaAlvo}`,
    })
    req.on('connect', (res, sock) => {
      if (res.statusCode !== 200) {
        sock.destroy()
        ok({ status: res.statusCode ?? 0, corpo: '' })
        return
      }
      const r = request({ host, port: portaAlvo, path: '/', createConnection: () => sock }, (resp) => {
        let corpo = ''
        resp.on('data', (d) => (corpo += d))
        resp.on('end', () => ok({ status: 200, corpo }))
      })
      r.on('error', erro)
      r.end()
    })
    req.on('error', erro)
    req.end()
  })
}

/** GET http:// comum pela ponte (pedido com o endereço inteiro). */
function viaHttp(portaPonte: number, url: string): Promise<{ status: number; corpo: string }> {
  return new Promise((ok, erro) => {
    const r = request(
      { host: '127.0.0.1', port: portaPonte, path: url, headers: { host: new URL(url).host } },
      (resp) => {
        let corpo = ''
        resp.on('data', (d) => (corpo += d))
        resp.on('end', () => ok({ status: resp.statusCode ?? 0, corpo }))
      },
    )
    r.on('error', erro)
    r.end()
  })
}

describe('RN-190/RN-191 · ponte de rede do grupo', () => {
  it('RN-190: sem proxy, a ponte conecta direto (CONNECT e http comum)', async () => {
    const s = await site()
    const p = await ponte()
    expect(p.modo).toBe('direta')
    expect(await viaConnect(p.porta, '127.0.0.1', s.porta)).toEqual({
      status: 200,
      corpo: `oi de ${s.porta}`,
    })
    expect(await viaHttp(p.porta, `http://127.0.0.1:${s.porta}/`)).toEqual({
      status: 200,
      corpo: `oi de ${s.porta}`,
    })
  })

  it('RN-190: com SOCKS5 e senha, tudo sai pelo proxy e o nome vai para o proxy resolver', async () => {
    const s = await site()
    const px = await socks5({ u: 'hera', k: 's:e@nha' })
    const p = await ponte()
    p.definirSaida({
      modo: 'proxy',
      proxy: { tipo: 'socks5', host: '127.0.0.1', porta: px.porta, usuario: 'hera', senha: 's:e@nha' },
    })
    expect(await viaConnect(p.porta, 'localhost', s.porta)).toEqual({
      status: 200,
      corpo: `oi de ${s.porta}`,
    })
    expect(await viaHttp(p.porta, `http://localhost:${s.porta}/x`)).toEqual({
      status: 200,
      corpo: `oi de ${s.porta}`,
    })
    expect(px.usos).toBe(2)
    expect(px.nomes).toEqual(['localhost', 'localhost'])
  })

  it('RN-190: com proxy HTTP e senha, o CONNECT leva a autenticação', async () => {
    const s = await site()
    const px = await proxyHttp('u1', 'k1')
    const p = await ponte()
    p.definirSaida({
      modo: 'proxy',
      proxy: { tipo: 'http', host: '127.0.0.1', porta: px.porta, usuario: 'u1', senha: 'k1' },
    })
    expect(await viaConnect(p.porta, '127.0.0.1', s.porta)).toEqual({
      status: 200,
      corpo: `oi de ${s.porta}`,
    })
    expect(px.usos).toBe(1)
  })

  it('RN-191: proxy fora do ar ou senha errada = erro, nunca conexão direta', async () => {
    const s = await site()
    const px = await socks5({ u: 'a', k: 'b' })
    const saude: [boolean, string][] = []
    const p = new PonteProxy((ok, erro) => saude.push([ok, erro]))
    await p.iniciar()
    fechar.push(() => p.parar())
    const proxy = {
      tipo: 'socks5' as const,
      host: '127.0.0.1',
      porta: px.porta,
      usuario: 'a',
      senha: 'errada',
    }
    p.definirSaida({ modo: 'proxy', proxy })
    expect((await viaConnect(p.porta, 'localhost', s.porta)).status).toBe(502)
    // O site não respondeu ao proxy: não é falha do proxy (não conta para o aviso).
    p.definirSaida({ modo: 'proxy', proxy: { ...proxy, senha: 'b' } })
    for (let i = 0; i < 3; i++) expect((await viaConnect(p.porta, 'localhost', 1)).status).toBe(502)
    expect(saude).toEqual([])
    // Proxy desligado: tudo falha, nada sai direto, e o aviso sai uma vez.
    await px.fecharJa()
    for (let i = 0; i < 3; i++) expect((await viaConnect(p.porta, 'localhost', s.porta)).status).toBe(502)
    expect((await viaHttp(p.porta, `http://localhost:${s.porta}/`)).status).toBe(502)
    expect((await viaConnect(p.porta, '127.0.0.1', s.porta)).status).toBe(502)
    expect(s.conexoes).toBe(0)
    expect(saude.length).toBe(1)
    expect(saude[0]![0]).toBe(false)
    // O proxy volta na mesma porta: a ponte avisa que voltou.
    await socks5({ u: 'a', k: 'b' }, px.porta)
    expect(await viaConnect(p.porta, 'localhost', s.porta)).toEqual({
      status: 200,
      corpo: `oi de ${s.porta}`,
    })
    expect(saude.at(-1)).toEqual([true, ''])
  })

  it('RN-190: trocar o proxy fecha as conexões abertas pela saída antiga', async () => {
    const s = await site()
    const p = await ponte()
    const fechou = await new Promise<boolean>((ok) => {
      const req = request({
        host: '127.0.0.1',
        port: p.porta,
        method: 'CONNECT',
        path: `127.0.0.1:${s.porta}`,
      })
      req.on('connect', (_r, sock) => {
        sock.on('close', () => ok(true))
        p.definirSaida({
          modo: 'proxy',
          proxy: { tipo: 'http', host: '127.0.0.1', porta: 1, usuario: '', senha: '' },
        })
      })
      req.end()
    })
    expect(fechou).toBe(true)
  })

  it('RN-190: o teste do proxy vai pelo proxy (nunca direto) e falha se ele não responde', async () => {
    const px = await socks5()
    const p = await ponte()
    const proxy = { tipo: 'socks5' as const, host: '127.0.0.1', porta: px.porta, usuario: '', senha: '' }
    await expect(p.testar({ modo: 'proxy', proxy })).rejects.toThrow()
    expect(px.nomes).toEqual(['ipinfo.io'])
    await expect(p.testar({ modo: 'proxy', proxy: { ...proxy, porta: 1 } })).rejects.toThrow()
  })

  /** Ponte com placas falsas: "Wi-Fi" tem 127.0.0.1 e está na rede `ssid`; "Cabo" sem endereço. */
  async function ponteComPlacas(estado: { ssid: string | undefined; ip: string | null }) {
    const resolvidos: string[] = []
    const p = new PonteProxy(undefined, {
      endereco: (placa) => (placa === 'Wi-Fi' || placa === 'Ethernet 2' ? estado.ip : null),
      resolver: async (host, ip) => {
        resolvidos.push(`${host}@${ip}`)
        return '127.0.0.1'
      },
      ssid: (placa) => (placa === 'Wi-Fi' ? estado.ssid : undefined),
    })
    await p.iniciar()
    fechar.push(() => p.parar())
    return { p, resolvidos }
  }

  it('RN-193: com placa escolhida, sai só por ela (DNS também); sem endereço nela, nada sai', async () => {
    const s = await site()
    const estado = { ssid: 'Celular' as string | undefined, ip: '127.0.0.1' as string | null }
    const { p, resolvidos } = await ponteComPlacas(estado)
    p.definirSaida({ modo: 'direta', placa: 'Wi-Fi', wifi: 'Celular' })
    expect(await viaConnect(p.porta, 'jogo.exemplo', s.porta)).toEqual({
      status: 200,
      corpo: `oi de ${s.porta}`,
    })
    expect(resolvidos).toEqual(['jogo.exemplo@127.0.0.1'])
    // A placa caiu: tudo falha, nada sai pela outra rede.
    estado.ip = null
    expect((await viaConnect(p.porta, 'jogo.exemplo', s.porta)).status).toBe(502)
    expect((await viaHttp(p.porta, `http://127.0.0.1:${s.porta}/`)).status).toBe(502)
    // Placa sem endereço nenhum.
    p.definirSaida({ modo: 'direta', placa: 'Cabo' })
    expect((await viaConnect(p.porta, '127.0.0.1', s.porta)).status).toBe(502)
    expect(s.conexoes).toBe(1)
  })

  it('RN-193: Wi-Fi preso à rede do celular: em outra rede Wi-Fi ou sem rede escolhida, nada sai', async () => {
    const s = await site()
    const estado = { ssid: 'Casa' as string | undefined, ip: '127.0.0.1' as string | null }
    const saude: boolean[] = []
    const { p } = await ponteComPlacas(estado)
    ;(p as unknown as { aoMudarSaude: (ok: boolean) => void }).aoMudarSaude = (ok) => saude.push(ok)
    p.definirSaida({ modo: 'direta', placa: 'Wi-Fi', wifi: 'Celular' })
    for (let i = 0; i < 3; i++) expect((await viaConnect(p.porta, '127.0.0.1', s.porta)).status).toBe(502)
    expect(saude).toEqual([false])
    p.definirSaida({ modo: 'direta', placa: 'Wi-Fi', wifi: null })
    expect((await viaConnect(p.porta, '127.0.0.1', s.porta)).status).toBe(502)
    expect(s.conexoes).toBe(0)
    // De volta na rede do celular.
    estado.ssid = 'Celular'
    p.definirSaida({ modo: 'direta', placa: 'Wi-Fi', wifi: 'Celular' })
    expect((await viaConnect(p.porta, '127.0.0.1', s.porta)).status).toBe(200)
  })

  it('RN-193: placa com nome de Wi-Fi que o Windows não informou a rede: nada sai', async () => {
    const s = await site()
    const p = new PonteProxy(undefined, {
      endereco: () => '127.0.0.1',
      resolver: async () => '127.0.0.1',
      ssid: () => undefined,
    })
    await p.iniciar()
    fechar.push(() => p.parar())
    p.definirSaida({ modo: 'direta', placa: 'Wi-Fi 2', wifi: null })
    expect((await viaConnect(p.porta, '127.0.0.1', s.porta)).status).toBe(502)
    // Placa de cabo (sem cara de Wi-Fi) não precisa de rede Wi-Fi.
    p.definirSaida({ modo: 'direta', placa: 'Ethernet 2', wifi: null })
    expect((await viaConnect(p.porta, '127.0.0.1', s.porta)).status).toBe(200)
  })

  it('RN-193: sem proxy, rede sem resposta pela placa conta para o aviso; site recusando, não', async () => {
    const saude: boolean[] = []
    const p = new PonteProxy((ok) => saude.push(ok), {
      endereco: () => '127.0.0.1',
      resolver: async () => '127.0.0.1',
      ssid: () => undefined,
    })
    await p.iniciar()
    fechar.push(() => p.parar())
    p.definirSaida({ modo: 'direta', placa: 'Ethernet 2' })
    for (let i = 0; i < 3; i++) expect((await viaConnect(p.porta, '127.0.0.1', 1)).status).toBe(502)
    expect(saude).toEqual([])
    // 192.0.2.1 (endereço de documentação) a partir de 127.0.0.1: a rede não alcança.
    for (let i = 0; i < 3; i++) expect((await viaConnect(p.porta, '192.0.2.1', 443)).status).toBe(502)
    expect(saude).toEqual([false])
  })

  it('RN-193: o proxy também é alcançado pela placa escolhida', async () => {
    const s = await site()
    const px = await socks5()
    const estado = { ssid: undefined as string | undefined, ip: '127.0.0.1' as string | null }
    const { p } = await ponteComPlacas(estado)
    const proxy = { tipo: 'socks5' as const, host: '127.0.0.1', porta: px.porta, usuario: '', senha: '' }
    p.definirSaida({ modo: 'proxy', proxy, placa: 'Ethernet 2' })
    expect((await viaConnect(p.porta, 'localhost', s.porta)).status).toBe(200)
    estado.ip = null
    expect((await viaConnect(p.porta, 'localhost', s.porta)).status).toBe(502)
    expect(px.usos).toBe(1)
  })

  it('RN-193: rede Wi-Fi mudou: as conexões abertas fecham', async () => {
    const s = await site()
    const p = await ponte()
    const fechou = await new Promise<boolean>((ok) => {
      const req = request({
        host: '127.0.0.1',
        port: p.porta,
        method: 'CONNECT',
        path: `127.0.0.1:${s.porta}`,
      })
      req.on('connect', (_r, sock) => {
        sock.on('close', () => ok(true))
        p.reiniciarConexoes()
      })
      req.end()
    })
    expect(fechou).toBe(true)
  })

  it('RN-192: sem proxy, o grupo sai em IPv4 (o IPv6 mostraria o endereço deste PC em todos os grupos)', () => {
    expect(familiaDireta('jogo.com', true)).toBe(4)
    expect(familiaDireta('1.2.3.4', true)).toBe(4)
    expect(() => familiaDireta('2001:db8::1', true)).toThrow('IPv6')
    expect(familiaDireta('::1', true)).toBeUndefined()
    // PC sem IPv4 nenhum: não fica sem internet.
    expect(familiaDireta('jogo.com', false)).toBeUndefined()
    expect(familiaDireta('2001:db8::1', false)).toBeUndefined()
  })

  it('RN-190: lê o alvo do CONNECT, com IPv6', () => {
    expect(lerAlvo('jogo.com:443')).toEqual({ host: 'jogo.com', porta: 443 })
    expect(lerAlvo('[2001:db8::1]:8443')).toEqual({ host: '2001:db8::1', porta: 8443 })
    expect(lerAlvo('jogo.com')).toBeNull()
    expect(lerAlvo('jogo.com:0')).toBeNull()
    expect(lerAlvo('jogo.com:99999')).toBeNull()
  })
})
