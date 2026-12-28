import { describe, expect, it } from 'vitest'
import {
  DOMINIOS_SEM_DISFARCE,
  descreverDispositivo,
  marcasDoNavegador,
  metadadosDoAgente,
  novaSemente,
  perfilDispositivo,
  scriptDispositivo,
  sementeDistinta,
} from '../../src/main/nucleo/rede/dispositivo.ts'
import { argumentosDaRede, chaveDoAmbiente, proxySemSenha } from '../../src/main/nucleo/rede/proxy.ts'
import { descreverProxy, lerTextoProxy } from '../../src/shared/util/proxy.ts'

describe('RN-190 · leitura do proxy', () => {
  it.each([
    [
      'socks5://hera:s3nha@p.exemplo.com:1080',
      { tipo: 'socks5', host: 'p.exemplo.com', porta: 1080, usuario: 'hera', senha: 's3nha' },
    ],
    [
      'socks5h://p.exemplo.com:1080',
      { tipo: 'socks5', host: 'p.exemplo.com', porta: 1080, usuario: '', senha: '' },
    ],
    [
      'http://u:p%40ss@1.2.3.4:8080/',
      { tipo: 'http', host: '1.2.3.4', porta: 8080, usuario: 'u', senha: 'p@ss' },
    ],
    ['https://1.2.3.4:443', { tipo: 'http', host: '1.2.3.4', porta: 443, usuario: '', senha: '' }],
    ['1.2.3.4:3128', { tipo: 'socks5', host: '1.2.3.4', porta: 3128, usuario: '', senha: '' }],
    [
      'br.proxy.net:9000:cliente-1:a:b:c',
      { tipo: 'socks5', host: 'br.proxy.net', porta: 9000, usuario: 'cliente-1', senha: 'a:b:c' },
    ],
    [
      'user:pw@br.proxy.net:9000',
      { tipo: 'socks5', host: 'br.proxy.net', porta: 9000, usuario: 'user', senha: 'pw' },
    ],
    ['[2001:db8::1]:1080', { tipo: 'socks5', host: '[2001:db8::1]', porta: 1080, usuario: '', senha: '' }],
  ])('RN-190: lê "%s"', (texto, esperado) => {
    expect(lerTextoProxy(texto)).toEqual({ ok: true, valor: esperado })
  })

  it('RN-190: sem esquema, vale o tipo escolhido na tela', () => {
    const r = lerTextoProxy('1.2.3.4:8080', 'http')
    expect(r.ok && r.valor.tipo).toBe('http')
  })

  it.each([
    ['', 'vazio'],
    ['   ', 'vazio'],
    ['ftp://1.2.3.4:21', 'tipo'],
    ['1.2.3.4', 'formato'],
    ['1.2.3.4:abc', 'formato'],
    ['1.2.3.4:0', 'porta'],
    ['1.2.3.4:70000', 'porta'],
    ['host com espaço:80', 'host'],
    ['-ruim.com:80', 'host'],
    ['u:%E0%A4%A@h.com:80', 'formato'],
    [`${'u'.repeat(256)}:k@h.com:80`, 'formato'],
  ])('RN-190: recusa "%s" (%s)', (texto, erro) => {
    expect(lerTextoProxy(texto)).toEqual({ ok: false, erro })
  })

  it('RN-190: o grupo guarda o proxy sem a senha', () => {
    const r = lerTextoProxy('socks5://a:b@h.com:1')
    if (!r.ok) throw new Error()
    expect(proxySemSenha(r.valor)).toEqual({
      tipo: 'socks5',
      host: 'h.com',
      porta: 1,
      usuario: 'a',
      temSenha: true,
    })
    expect(JSON.stringify(proxySemSenha(r.valor))).not.toContain('"b"')
    expect(descreverProxy(proxySemSenha(r.valor))).toBe('SOCKS5 · h.com:1')
    expect(descreverProxy({ tipo: 'http', host: 'x', porta: 2 })).toBe('HTTP · x:2')
  })
})

describe('RN-191 · navegador do grupo só sai pela ponte', () => {
  it('RN-191: proxy na ponte, sem DNS local, sem QUIC, WebRTC só pelo proxy, nem localhost direto', () => {
    const a = argumentosDaRede(51234)
    expect(a).toContain('--proxy-server=http://127.0.0.1:51234')
    expect(a).toContain('--proxy-bypass-list=<-loopback>')
    expect(a.find((x) => x.startsWith('--host-resolver-rules'))).toContain('MAP * ~NOTFOUND')
    expect(a).toContain('--disable-quic')
    expect(a).toContain('--force-webrtc-ip-handling-policy=disable_non_proxied_udp')
    expect(() => argumentosDaRede(0)).toThrow()
    expect(() => argumentosDaRede(70000)).toThrow()
  })

  it('RN-192: cada grupo tem a sua pasta de navegador', () => {
    expect(chaveDoAmbiente('0f1e-AB_c!')).toBe('g-0f1e-ABc')
    expect(() => chaveDoAmbiente('!!!')).toThrow()
  })
})

describe('RN-192 · dispositivo do grupo', () => {
  const sementes = Array.from({ length: 400 }, (_, i) =>
    novaSemente(
      `${(i * 2654435761 + 12345).toString(16).padStart(8, '0')}-aaaa-4bbb-8ccc-${i.toString(16).padStart(12, '0')}dd`,
    ),
  )

  it('RN-192: a semente sai de um id aleatório e precisa de 32 hex', () => {
    expect(novaSemente('123e4567-e89b-12d3-a456-426614174000')).toBe('123e4567e89b12d3a456426614174000')
    expect(() => novaSemente('abc')).toThrow()
    expect(() => perfilDispositivo('xyz')).toThrow()
  })

  it('RN-192: o mesmo grupo é sempre o mesmo computador', () => {
    const s = sementes[7]!
    expect(perfilDispositivo(s)).toEqual(perfilDispositivo(s))
    expect(scriptDispositivo(perfilDispositivo(s))).toBe(scriptDispositivo(perfilDispositivo(s)))
  })

  it('RN-192: grupos diferentes viram computadores diferentes, com valores comuns', () => {
    const perfis = sementes.map(perfilDispositivo)
    const assinaturas = new Set(perfis.map((p) => JSON.stringify(p)))
    expect(assinaturas.size).toBe(perfis.length)
    for (const p of perfis) {
      expect([4, 6, 8, 12, 16]).toContain(p.nucleos)
      expect([4, 8]).toContain(p.memoriaGb)
      expect(p.windows === 10 ? ['10.0.0'] : ['14.0.0', '15.0.0', '19.0.0']).toContain(p.versaoPlataforma)
      expect(p.ruido).toBeGreaterThan(0)
    }
    // Todos os valores aparecem (o sorteio não fica preso num só).
    expect(new Set(perfis.map((p) => p.nucleos)).size).toBe(5)
    expect(new Set(perfis.map((p) => p.windows)).size).toBe(2)
    expect(new Set(perfis.map((p) => p.versaoPlataforma)).size).toBe(4)
    expect(descreverDispositivo(perfis[0]!)).toMatch(
      /^Windows 1[01] · \d+ núcleos · [48] GB · (Intel|NVIDIA|AMD) .+$/,
    )
  })

  it('RN-192: client hints com a versão real do navegador e o Windows do grupo', () => {
    const p = { ...perfilDispositivo(sementes[0]!), windows: 11 as const, versaoPlataforma: '15.0.0' }
    const m = metadadosDoAgente('Microsoft Edge', '143.0.3650.80', p) as {
      brands: { brand: string; version: string }[]
      fullVersionList: { brand: string; version: string }[]
      platformVersion: string
      fullVersion: string
    }
    expect(m.platformVersion).toBe('15.0.0')
    expect(m.fullVersion).toBe('143.0.3650.80')
    expect(m.brands).toEqual(marcasDoNavegador('Microsoft Edge', '143'))
    expect(m.fullVersionList).toContainEqual({ brand: 'Microsoft Edge', version: '143.0.3650.80' })
  })

  it('RN-192: a lista de marcas é a que o próprio Edge daquela versão manda', () => {
    // Edge 131 de verdade: "Microsoft Edge";v="131", "Chromium";v="131", "Not_A Brand";v="24".
    expect(marcasDoNavegador('Microsoft Edge', '131')).toEqual([
      { brand: 'Microsoft Edge', version: '131' },
      { brand: 'Chromium', version: '131' },
      { brand: 'Not_A Brand', version: '24' },
    ])
    // Chromium 159 (medido): "Not/A)Brand", versão 8.
    expect(marcasDoNavegador('Microsoft Edge', '159.0.4402.78')).toContainEqual({
      brand: 'Not/A)Brand',
      version: '8.0.0.0',
    })
  })

  it('RN-192: a placa de vídeo combina com o processador e aparece como no Edge do Windows', () => {
    const perfis = sementes.map(perfilDispositivo)
    for (const p of perfis) {
      expect(p.video.renderizador).toMatch(
        /^ANGLE \((Intel|NVIDIA|AMD), .+ \(0x0000[0-9A-F]{4}\) Direct3D11 vs_5_0 ps_5_0, D3D11\)$/,
      )
      expect(p.video.fabricante).toMatch(/^Google Inc\. \((Intel|NVIDIA|AMD)\)$/)
      expect([50, 100]).toContain(p.conexao.rtt)
      expect(p.conexao.downlink).toBeGreaterThanOrEqual(6)
      expect(p.conexao.downlink).toBeLessThanOrEqual(10)
    }
    expect(new Set(perfis.map((p) => p.video.renderizador)).size).toBeGreaterThanOrEqual(12)
  })

  it('RN-192: grupo novo não repete o computador de outro grupo', () => {
    const cara = (s: string) => descreverDispositivo(perfilDispositivo(s))
    const igual = sementes[0]!
    const diferente = sementes.find((s) => cara(s) !== cara(igual))!
    const fila = [igual, igual, diferente]
    expect(sementeDistinta([igual, ''], () => fila.shift()!)).toBe(diferente)
    // Sem combinação livre, não trava: fica com a última sorteada.
    expect(sementeDistinta([igual], () => igual)).toBe(igual)
  })

  /** Monta um "navegador" mínimo e roda o script do dispositivo nele. */
  function rodar(host: string, ruido = 1234567) {
    let liso = false
    class Navigator {
      get deviceMemory() {
        return 32
      }
      get hardwareConcurrency() {
        return 24
      }
    }
    class CanvasRenderingContext2D {
      getImageData(_x: number, _y: number, w: number, h: number) {
        // Desenho opaco com variação, ou liso (para conferir que área lisa não é tocada).
        const data = new Uint8ClampedArray(w * h * 4)
        for (let i = 0; i < w * h; i++) data.set([liso ? 50 : (i * 7) % 200, 50, 50, 255], i * 4)
        return { width: w, height: h, data }
      }
    }
    class WebGLRenderingContext {
      readPixels(_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, p: Uint8Array) {
        for (let i = 0; i < p.length; i += 4) p.set([i % 200, 50, 50, 255], i)
      }
      getParameter(n: number) {
        return n === 37446 ? 'Placa real' : n === 3379 ? 16384 : null
      }
    }
    class AudioBuffer {
      dados = new Float32Array(1000).fill(0.5)
      getChannelData(_c: number) {
        return this.dados
      }
      copyFromChannel(destino: Float32Array, _c: number) {
        destino.set(this.dados.subarray(0, destino.length))
      }
    }
    class AnalyserNode {
      getFloatFrequencyData(a: Float32Array) {
        a.fill(-100)
      }
    }
    const janela: Record<string, unknown> = {
      Navigator,
      CanvasRenderingContext2D,
      WebGLRenderingContext,
      AudioBuffer,
      AnalyserNode,
      location: { hostname: host },
      Uint8Array,
      Uint8ClampedArray,
      Function,
      Object,
      Reflect,
      WeakMap,
      WeakSet,
      Math,
    }
    janela.window = janela
    const toStringAntes = Function.prototype.toString
    try {
      const nomes = Object.keys(janela)
      new Function(
        ...nomes,
        scriptDispositivo({
          nucleos: 6,
          memoriaGb: 4,
          windows: 11,
          versaoPlataforma: '19.0.0',
          ruido,
          video: { ...perfilDispositivo(sementes[0]!).video, renderizador: 'Placa do grupo' },
          conexao: { rtt: 100, downlink: 7.5 },
        }),
      )(...nomes.map((k) => janela[k]))
      const nav = new Navigator()
      const ctx = new CanvasRenderingContext2D()
      const gl = new WebGLRenderingContext()
      const px = new Uint8Array(100 * 4)
      gl.readPixels(0, 0, 10, 10, 0, 0, px)
      const ab = new AudioBuffer()
      const copia = new Float32Array(1000)
      ab.copyFromChannel(copia, 0)
      const fq = new Float32Array(64)
      new AnalyserNode().getFloatFrequencyData(fq)
      const soma = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + Math.abs(x), 0)
      const grande = soma(ctx.getImageData(0, 0, 100, 100).data)
      const grande2 = soma(ctx.getImageData(0, 0, 100, 100).data)
      const desenho = ctx.getImageData(0, 0, 100, 100).data.join()
      liso = true
      const areaLisa = new Set(new Uint32Array(ctx.getImageData(0, 0, 100, 100).data.buffer)).size
      return {
        desenho,
        areaLisa,
        placa: gl.getParameter(37446),
        limite: gl.getParameter(3379),
        semExtensao: gl.getParameter(37445),
        memoria: nav.deviceMemory,
        nucleos: nav.hardwareConcurrency,
        grande,
        grande2,
        pixel: soma(ctx.getImageData(0, 0, 1, 1).data),
        webgl: soma(px),
        audio: soma(copia),
        audioDeNovo: soma(ab.getChannelData(0)),
        frequencia: fq.filter((x) => x !== -100).length,
        texto: Function.prototype.toString.call(CanvasRenderingContext2D.prototype.getImageData),
        nome: CanvasRenderingContext2D.prototype.getImageData.name,
        tamanho: CanvasRenderingContext2D.prototype.getImageData.length,
        textoGetter: Function.prototype.toString.call(
          Object.getOwnPropertyDescriptor(Navigator.prototype, 'deviceMemory')!.get,
        ),
      }
    } finally {
      Function.prototype.toString = toStringAntes
    }
  }

  it('RN-192: no jogo, memória, núcleos, desenho e áudio lidos de volta são os do grupo', () => {
    const r = rodar('pokeafk.io')
    expect(r.memoria).toBe(4)
    expect(r.nucleos).toBe(6)
    expect(r.grande).toBeGreaterThan(0)
    expect(r.grande).toBe(r.grande2) // o ruído é fixo: ler duas vezes dá o mesmo
    expect(r.pixel).toBe(405) // leitura de 1 pixel (clique do jogo) não é tocada
    expect(r.webgl).toBeGreaterThan(0)
    expect(r.audio).not.toBe(500)
    expect(r.audio).toBeCloseTo(500, 1) // inaudível
    expect(r.audioDeNovo).toBe(r.audio) // não acumula ruído a cada leitura
    expect(r.frequencia).toBeGreaterThan(0)
    // As funções trocadas se apresentam como as originais.
    expect(r.texto).toContain('getImageData(_x, _y, w, h)')
    expect(r.nome).toBe('getImageData')
    expect(r.tamanho).toBe(4)
    expect(r.textoGetter).toContain('get deviceMemory()')
  })

  it('RN-192: a placa de vídeo é a do grupo; o resto do WebGL e as áreas lisas não mudam', () => {
    const r = rodar('pokeafk.io')
    expect(r.placa).toBe('Placa do grupo')
    expect(r.limite).toBe(16384)
    expect(r.semExtensao).toBeNull()
    expect(r.areaLisa).toBe(1)
  })

  it('RN-192: cada grupo tem um desenho e um áudio só dele', () => {
    const lidos = Array.from({ length: 60 }, (_, i) =>
      rodar('jogo.test', perfilDispositivo(sementes[i]!).ruido),
    )
    expect(new Set(lidos.map((r) => r.desenho)).size).toBe(60)
    expect(new Set(lidos.map((r) => r.audio)).size).toBe(60)
  })

  it.each(DOMINIOS_SEM_DISFARCE)('RN-192: em %s nada é mexido', (dominio) => {
    const r = rodar(dominio)
    expect(r.memoria).toBe(32)
    expect(r.nucleos).toBe(24)
    expect(r.placa).toBe('Placa real')
    expect(r.audio).toBe(500)
  })
})
