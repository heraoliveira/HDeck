/**
 * Jogo falso e live falsa (Seção 15): servidor HTTP + WebSocket local e controlável.
 * Usado pelos testes E2E, pelas provas técnicas e pela bancada. Roda em Node puro.
 */
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type WebSocket, WebSocketServer } from 'ws'

const aqui = dirname(fileURLToPath(import.meta.url))
const paginaJogo = readFileSync(join(aqui, 'jogo-falso', 'jogo.html'), 'utf8')
const paginaLive = readFileSync(join(aqui, 'live-falsa', 'live.html'), 'utf8')
const workerLive = readFileSync(join(aqui, 'live-falsa', 'worker.js'), 'utf8')

export type EstadoServidor = {
  /** Envia um quadro a cada N ms no WebSocket principal (0 = parado). */
  intervaloDadosMs: number
  aceitarWs: boolean
  texto: string
  submits: number
  logins: Record<string, string>
  lives: Record<string, LiveFalsa>
  pings: number
  discord: unknown[]
  telegram: unknown[]
  discord429: number
  status500: boolean
  /** RN-103: sorteios que o jogo falso mostra (painel de eventos com ?sorteio no endereço). */
  sorteios: SorteioFalso[]
  /** Mensagens que chegaram pelo chat das lives falsas, com a hora (ms) de chegada. */
  chat: { canal: string; texto: string; em: number }[]
  /** Bytes enviados pelo servidor (tráfego que o HDeck baixou do jogo e das lives falsas). */
  bytesEnviados: number
}

/** RN-103: um sorteio do jogo falso. Um "!sorteio" no chat da live do canal marca `participando`. */
export type SorteioFalso = {
  nome: string
  plataforma: 'twitch' | 'kick'
  participando: boolean
  /** Link que o clique no cartão abre (padrão: o canal na Twitch ou na Kick). */
  link?: string
  /** Atraso (ms) entre o "!sorteio" chegar e o jogo mostrar "participando" (o real leva 30 s a 1 min). */
  confirmarEmMs?: number
}

/**
 * Live falsa. `variantes` são as qualidades que o canal oferece na playlist HLS mestre (RN-093), no
 * formato da Twitch ("360p30"); a página falsa as baixa num Worker, como o player de verdade, e
 * conta aqui o que está usando.
 */
export type LiveFalsa = {
  aoVivo: boolean
  raidPara: string | null
  assistidoSeg: number
  variantes?: string[]
  /** Sem playlist (player que não usa HLS ou que falhou): a qualidade fica desconhecida. */
  semPlaylist?: boolean
  qualidadeUsada?: string | null
  alturaVideo?: number
  playlistsMestre?: number
}

export const VARIANTES_PADRAO = ['160p30', '360p30', '480p30', '720p60']

/** Playlist HLS mestre (RFC 8216) com as variantes do canal, como a da Twitch. */
export function playlistMestre(variantes: readonly string[]): string {
  const linhas = ['#EXTM3U']
  for (const g of variantes) {
    const [altura, quadros] = g.split('p').map(Number) as [number, number]
    const largura = Math.round((altura * 16) / 9)
    linhas.push(
      `#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="${g}",NAME="${g}",AUTOSELECT=YES,DEFAULT=YES`,
      `#EXT-X-STREAM-INF:BANDWIDTH=${altura * 2500},RESOLUTION=${largura}x${altura},VIDEO="${g}",FRAME-RATE=${quadros}.000`,
      `/live/hls/midia/${g}.m3u8`,
    )
  }
  return `${linhas.join('\n')}\n`
}

export type ServidorFalso = {
  url: string
  porta: number
  estado: EstadoServidor
  derrubarWs: (principal?: boolean) => void
  enviarParaPaginas: (msg: unknown) => void
  fechar: () => Promise<void>
}

export async function iniciarServidorFalso(porta = 0): Promise<ServidorFalso> {
  const estado: EstadoServidor = {
    intervaloDadosMs: 250,
    aceitarWs: true,
    texto: '',
    submits: 0,
    logins: {},
    lives: {},
    pings: 0,
    discord: [],
    telegram: [],
    discord429: 0,
    status500: false,
    sorteios: [],
    chat: [],
    bytesEnviados: 0,
  }
  const principais = new Set<WebSocket>()
  const secundarios = new Set<WebSocket>()

  const live = (canal: string) => {
    estado.lives[canal] ??= { aoVivo: true, raidPara: null, assistidoSeg: 0 }
    return estado.lives[canal]
  }

  const corpo = (req: IncomingMessage) =>
    new Promise<string>((res) => {
      let s = ''
      req.on('data', (c) => {
        s += c
      })
      req.on('end', () => res(s))
    })

  const responder = (res: ServerResponse, status: number, tipo: string, texto: string, extra = {}) => {
    res.writeHead(status, { 'content-type': tipo, 'cache-control': 'no-store', ...extra })
    estado.bytesEnviados += Buffer.byteLength(texto)
    res.end(texto)
  }

  const servidor = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://localhost')
    const cookies = Object.fromEntries(
      (req.headers.cookie ?? '')
        .split(';')
        .map((c) => c.trim().split('='))
        .filter((p) => p.length === 2),
    )
    if (u.pathname === '/' || u.pathname === '/jogo') {
      if (estado.status500) return responder(res, 503, 'text/plain', 'fora do ar')
      const usuario = cookies.usuario ? decodeURIComponent(cookies.usuario) : ''
      return responder(res, 200, 'text/html; charset=utf-8', paginaJogo.replace('{{USUARIO}}', usuario))
    }
    if (u.pathname === '/login' && req.method === 'POST') {
      estado.submits++
      const dados = new URLSearchParams(await corpo(req))
      const usuario = dados.get('usuario') ?? ''
      return responder(res, 302, 'text/plain', '', {
        'set-cookie': `usuario=${encodeURIComponent(usuario)}; Path=/; Max-Age=31536000; SameSite=Lax`,
        location: '/jogo',
      })
    }
    if (u.pathname === '/definir-login') {
      // Login "programático" para os testes de isolamento.
      const usuario = u.searchParams.get('u') ?? ''
      return responder(res, 302, 'text/plain', '', {
        'set-cookie': `usuario=${encodeURIComponent(usuario)}; Path=/; Max-Age=31536000; SameSite=Lax`,
        location: '/jogo',
      })
    }
    if (u.pathname === '/download.exe') {
      return responder(res, 200, 'application/octet-stream', 'MZ falso', {
        'content-disposition': 'attachment; filename="instalador.exe"',
      })
    }
    if (u.pathname === '/arquivo.txt') {
      return responder(res, 200, 'text/plain', 'texto', {
        'content-disposition': 'attachment; filename="a.txt"',
      })
    }
    if (u.pathname === '/oauth/login') {
      return responder(
        res,
        200,
        'text/html',
        '<!doctype html><title>oauth</title><p id="p">ok</p><script>document.cookie="oauth=1; path=/";setTimeout(()=>window.close(),600)</script>',
      )
    }
    if (u.pathname === '/live-login') {
      return responder(res, 200, 'text/html', '<!doctype html><title>login da live</title><p>logado</p>', {
        'set-cookie': 'twitch_auth=ok; Path=/; Max-Age=3600; SameSite=Lax',
      })
    }
    if (u.pathname === '/comum') {
      return responder(res, 200, 'text/html', '<!doctype html><title>comum</title><p>popup comum</p>')
    }
    if (u.pathname === '/sorteios') {
      return responder(res, 200, 'application/json', JSON.stringify(estado.sorteios))
    }
    if (u.pathname === '/live/chat' && req.method === 'POST') {
      const m = JSON.parse(await corpo(req)) as { canal: string; texto: string }
      estado.chat.push({ ...m, em: Date.now() })
      const s = estado.sorteios.find((x) => x.nome.toLowerCase() === m.canal.toLowerCase())
      if (s && m.texto === '!sorteio')
        setTimeout(() => {
          s.participando = true
        }, s.confirmarEmMs ?? 0)
      return responder(res, 204, 'text/plain', '')
    }
    if (u.pathname === '/live/worker.js') {
      return responder(res, 200, 'text/javascript', workerLive)
    }
    if (u.pathname.startsWith('/live/hls/midia/')) {
      return responder(res, 200, 'application/vnd.apple.mpegurl', '#EXTM3U\n#EXT-X-TARGETDURATION:2\n')
    }
    if (u.pathname.startsWith('/live/hls/')) {
      const l = live(decodeURIComponent(u.pathname.slice('/live/hls/'.length).replace(/\.m3u8$/, '')))
      if (l.semPlaylist || !l.aoVivo) return responder(res, 404, 'text/plain', '')
      l.playlistsMestre = (l.playlistsMestre ?? 0) + 1
      return responder(
        res,
        200,
        'application/vnd.apple.mpegurl',
        playlistMestre(l.variantes ?? VARIANTES_PADRAO),
      )
    }
    if (u.pathname === '/live/qualidade' && req.method === 'POST') {
      const q = JSON.parse(await corpo(req)) as { canal: string; grupo: string | null; altura: number }
      const l = live(q.canal)
      l.qualidadeUsada = q.grupo
      l.alturaVideo = q.altura
      return responder(res, 204, 'text/plain', '')
    }
    if (u.pathname.startsWith('/live/')) {
      const canal = u.pathname.slice('/live/'.length)
      if (canal === 'estado') {
        const c = u.searchParams.get('canal') ?? ''
        return responder(res, 200, 'application/json', JSON.stringify(live(c)))
      }
      if (canal === 'assistido' && req.method === 'POST') {
        const { canal: c, seg } = JSON.parse(await corpo(req)) as { canal: string; seg: number }
        live(c).assistidoSeg += seg
        return responder(res, 204, 'text/plain', '')
      }
      live(canal)
      return responder(res, 200, 'text/html; charset=utf-8', paginaLive.replaceAll('{{CANAL}}', canal))
    }
    if (u.pathname === '/anuncio/ads.js') {
      // RN-005: o HDeck não bloqueia anúncios; a página consegue carregar isto.
      return responder(res, 200, 'text/javascript', 'window.__anuncio = true')
    }
    if (u.pathname === '/ping') {
      estado.pings++
      return responder(res, 200, 'text/plain', 'ok')
    }
    if (u.pathname.startsWith('/discord/')) {
      if (estado.discord429 > 0) {
        estado.discord429--
        return responder(res, 429, 'application/json', JSON.stringify({ retry_after: 0.2 }))
      }
      estado.discord.push(JSON.parse(await corpo(req)))
      return responder(res, 204, 'text/plain', '')
    }
    if (u.pathname.startsWith('/telegram/')) {
      estado.telegram.push(JSON.parse(await corpo(req)))
      return responder(res, 200, 'application/json', '{"ok":true}')
    }
    responder(res, 404, 'text/plain', 'não encontrado')
  })

  const wss = new WebSocketServer({ noServer: true })
  servidor.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url ?? '/', 'http://localhost')
    if (!estado.aceitarWs) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const principal = u.pathname === '/ws'
      ;(principal ? principais : secundarios).add(ws)
      ws.on('close', () => {
        principais.delete(ws)
        secundarios.delete(ws)
      })
      ws.on('error', () => {})
    })
  })

  let ultimoEnvio = 0
  const relogio = setInterval(() => {
    const agora = Date.now()
    if (estado.intervaloDadosMs > 0 && agora - ultimoEnvio >= estado.intervaloDadosMs) {
      ultimoEnvio = agora
      const extra = process.env.QUADRO_KB ? 'x'.repeat(Number(process.env.QUADRO_KB) * 1024) : undefined
      const quadro = JSON.stringify({ tick: agora, extra })
      for (const ws of principais) {
        ws.send(quadro)
        estado.bytesEnviados += quadro.length
      }
    }
  }, 25)
  const relogioSecundario = setInterval(() => {
    for (const ws of secundarios) ws.send('{"chat":1}')
  }, 2000)

  await new Promise<void>((res) => servidor.listen(porta, '127.0.0.1', () => res()))
  const p = (servidor.address() as AddressInfo).port

  return {
    url: `http://localhost:${p}`,
    porta: p,
    estado,
    derrubarWs(principal = true) {
      for (const ws of principal ? principais : secundarios) ws.terminate()
    },
    enviarParaPaginas(msg) {
      for (const ws of principais) ws.send(JSON.stringify(msg))
    },
    async fechar() {
      clearInterval(relogio)
      clearInterval(relogioSecundario)
      for (const ws of [...principais, ...secundarios]) ws.terminate()
      wss.close()
      await new Promise<void>((res) => servidor.close(() => res()))
    },
  }
}

// `pnpm jogo-falso`: sobe o servidor para testes manuais.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const s = await iniciarServidorFalso(Number(process.env.PORTA ?? 7357))
  console.log(`Jogo falso em ${s.url}/jogo · live falsa em ${s.url}/live/canal`)
}
