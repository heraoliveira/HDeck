/**
 * `pnpm bancada`: mede o HDeck de verdade no Windows, cenário por cenário (docs/MEDICOES.md).
 * Abre o app no modo de teste (pasta de dados temporária, nada da conta real é tocado), monta o cenário pelo
 * núcleo (hdeckTeste) e mede com o próprio Windows (tools/bancada/amostrar.ps1): CPU, memória privada,
 * conjunto de trabalho, GPU por mecanismo, memória de vídeo e quantidade de processos. A interface é medida
 * pelo Chromium dela (CDP Performance: tempo de tarefas, scripts, layout, nós, heap) e pelos eventos que
 * o main manda para ela (IPC). Cada cenário roda N vezes (cada vez num app novo) e o relatório traz a mediana.
 *
 * Uso: node tools/bancada/bancada.ts [--cenarios A,B,C,D,E,F,G] [--rep 3] [--aquecer 30] [--medir 60]
 *        [--jogo https://pokeafk.io/] [--canal-real <canal da Twitch ao vivo>] [--longo 10] [--rotulo antes]
 * Resultado: tools/bancada/resultados/<rotulo>-<data>.json e .md.
 * As janelas abrem no monitor secundário, quando houver.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { type ElectronApplication, _electron as electron, type Page } from '@playwright/test'
import { iniciarServidorFalso, type ServidorFalso } from '../../tests/fixtures/servidor.ts'

type H = any
const aqui = dirname(fileURLToPath(import.meta.url))
const arg = (nome: string, padrao: string) => {
  const i = process.argv.indexOf(`--${nome}`)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : padrao
}
const CENARIOS = arg('cenarios', 'A,B,C,D,E,F,G').split(',')
const REP = Number(arg('rep', '3'))
const AQUECER = Number(arg('aquecer', '30'))
const MEDIR = Number(arg('medir', '60'))
const JOGO_REAL = arg('jogo', 'https://pokeafk.io/')
const CANAL_REAL = arg('canal-real', '')
const LONGO_MIN = Number(arg('longo', '10'))
const ROTULO = arg('rotulo', 'medicao')
const PASSO = 5
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
const mediana = (xs: number[]) => {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (v.length === 0) return Number.NaN
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2
}
const r1 = (x: number) => Math.round(x * 10) / 10
const r2 = (x: number) => Math.round(x * 100) / 100
const NUCLEOS = os.cpus().length

if (process.platform !== 'win32') {
  console.error('A bancada mede com os contadores do Windows: rode no Windows (pnpm build antes).')
  process.exit(1)
}

// ---------------------------------------------------------------- amostrador do Windows

type Proc = {
  pid: number
  nome: string
  tipo: string
  acel: boolean
  cpuMs: number
  wsMb: number
  privMb: number
  gpu: Record<string, number> | null
  vramMb: number
  compMb: number
}
type Amostra = { t: number; redeBps: number; procs: Proc[] }

class Amostrador {
  readonly amostras: Amostra[] = []
  private proc: ChildProcess
  constructor(raiz: number) {
    this.proc = spawn(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        join(aqui, 'amostrar.ps1'),
        '-Raiz',
        String(raiz),
        '-Passo',
        String(PASSO),
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    createInterface({ input: this.proc.stdout! }).on('line', (l) => {
      try {
        const a = JSON.parse(l) as Amostra
        a.procs = Array.isArray(a.procs) ? a.procs : a.procs ? [a.procs] : []
        this.amostras.push(a)
      } catch {
        // linha incompleta
      }
    })
  }
  parar() {
    this.proc.kill()
  }
}

/** Rótulo de cada processo: interface, live, motor, contas (sem/com aceleração). */
function parte(p: Proc, rotulos: Map<number, string>): string {
  const r = rotulos.get(p.pid)
  if (r) return r
  if (/hdeck-motor/i.test(p.nome)) return 'motor'
  if (/msedgewebview2/i.test(p.nome)) return `wv2${p.acel ? '-acel' : ''}:${p.tipo}`
  return `electron:${p.tipo}`
}

type Resumo = {
  cpuPct: number
  privMb: number
  wsMb: number
  processos: number
  gpuPct: Record<string, number>
  vramMb: number
  compMb: number
  redeKbps: number
  porParte: Record<
    string,
    { cpuPct: number; privMb: number; gpu3d: number; gpuDecode: number; vramMb: number; n: number }
  >
}

/** Médias da janela [ini, fim]: CPU pela diferença do tempo de CPU; o resto pela média das amostras. */
function resumir(amostras: Amostra[], ini: number, fim: number, rotulos: Map<number, string>): Resumo {
  const dentro = amostras.filter((a) => a.t >= ini && a.t <= fim)
  const vazio: Resumo = {
    cpuPct: Number.NaN,
    privMb: Number.NaN,
    wsMb: Number.NaN,
    processos: Number.NaN,
    gpuPct: {},
    vramMb: Number.NaN,
    compMb: Number.NaN,
    redeKbps: Number.NaN,
    porParte: {},
  }
  if (dentro.length < 2) return vazio
  const a0 = dentro[0]!
  const a1 = dentro.at(-1)!
  const seg = (a1.t - a0.t) / 1000
  const antes = new Map(a0.procs.map((p) => [p.pid, p.cpuMs]))
  const porParte: Resumo['porParte'] = {}
  let cpu = 0
  for (const p of a1.procs) {
    const c0 = antes.get(p.pid)
    if (c0 === undefined) continue
    const pct = ((p.cpuMs - c0) / 1000 / seg / NUCLEOS) * 100
    cpu += pct
    const k = parte(p, rotulos)
    porParte[k] ??= { cpuPct: 0, privMb: 0, gpu3d: 0, gpuDecode: 0, vramMb: 0, n: 0 }
    porParte[k].cpuPct += pct
  }
  const media = (f: (a: Amostra) => number) => dentro.reduce((s, a) => s + f(a), 0) / dentro.length
  const somaGpu = (a: Amostra, tipo: string) => a.procs.reduce((s, p) => s + (p.gpu?.[tipo] ?? 0), 0)
  const tipos = new Set(dentro.flatMap((a) => a.procs.flatMap((p) => Object.keys(p.gpu ?? {}))))
  const gpuPct: Record<string, number> = {}
  for (const t of tipos) gpuPct[t] = r2(media((a) => somaGpu(a, t)))
  for (const a of dentro)
    for (const p of a.procs) {
      const k = parte(p, rotulos)
      porParte[k] ??= { cpuPct: 0, privMb: 0, gpu3d: 0, gpuDecode: 0, vramMb: 0, n: 0 }
      porParte[k].privMb += p.privMb / dentro.length
      porParte[k].vramMb += p.vramMb / dentro.length
      porParte[k].gpu3d += (p.gpu?.['3d'] ?? 0) / dentro.length
      porParte[k].gpuDecode += (p.gpu?.videodecode ?? 0) / dentro.length
      porParte[k].n += 1 / dentro.length
    }
  for (const v of Object.values(porParte)) {
    v.cpuPct = r2(v.cpuPct)
    v.privMb = r1(v.privMb)
    v.vramMb = r1(v.vramMb)
    v.gpu3d = r2(v.gpu3d)
    v.gpuDecode = r2(v.gpuDecode)
    v.n = r1(v.n)
  }
  return {
    cpuPct: r2(cpu),
    privMb: r1(media((a) => a.procs.reduce((s, p) => s + p.privMb, 0))),
    wsMb: r1(media((a) => a.procs.reduce((s, p) => s + p.wsMb, 0))),
    processos: r1(media((a) => a.procs.length)),
    gpuPct,
    vramMb: r1(media((a) => a.procs.reduce((s, p) => s + p.vramMb, 0))),
    compMb: r1(media((a) => a.procs.reduce((s, p) => s + p.compMb, 0))),
    redeKbps: r1(media((a) => a.redeBps) / 1024),
    porParte,
  }
}

// ---------------------------------------------------------------- app em teste

type Contadores = {
  ipc: Record<string, { n: number; bytes: number }>
  motor: Record<string, number>
  lerSorteios: number[]
  ui: Record<string, number>
}

class Sessao {
  app!: ElectronApplication
  janela!: Page
  amostrador!: Amostrador
  rotulos = new Map<number, string>()
  aberturaMs = 0
  private cdp: any
  readonly pasta = mkdtempSync(join(os.tmpdir(), 'hdeck-bancada-'))

  async abrir(env: Record<string, string> = {}) {
    const t0 = Date.now()
    this.app = await electron.launch({
      args: [join(process.cwd(), 'out/main/index.js')],
      env: { ...process.env, HDECK_TESTE: '1', HDECK_DADOS: this.pasta, ...env },
    })
    this.janela = await this.app.firstWindow()
    await this.janela.getByText('Bem-vinda ao HDeck').waitFor({ timeout: 30_000 })
    this.aberturaMs = Date.now() - t0
    // Testes de tela no monitor secundário (pedido da dona); sem ele, fica no principal.
    await this.app.evaluate(({ screen, BrowserWindow }) => {
      const outro = screen.getAllDisplays().find((d) => d.id !== screen.getPrimaryDisplay().id)
      const w = BrowserWindow.getAllWindows().find((x) => x.isVisible())
      if (outro && w) {
        w.unmaximize()
        w.setBounds({
          ...outro.workArea,
          width: Math.min(1600, outro.workArea.width),
          height: Math.min(900, outro.workArea.height),
        })
      }
    })
    this.cdp = await this.janela.context().newCDPSession(this.janela)
    await this.cdp.send('Performance.enable')
    // Contadores: eventos do main para a interface, pedidos ao motor das páginas, leituras de sorteio.
    await this.janela.evaluate(() => {
      const w = window as H
      w.__ipc = {}
      for (const e of [
        'estado',
        'conta.foto',
        'conta.metricas',
        'aviso.novo',
        'lote.progresso',
        'comando',
        'ping.resultado',
        'mensagem',
      ])
        w.hdeck.ouvir(e, (d: unknown) => {
          const b = d instanceof Uint8Array ? d.byteLength : (JSON.stringify(d) ?? '').length
          w.__ipc[e] ??= { n: 0, bytes: 0 }
          w.__ipc[e].n++
          w.__ipc[e].bytes += b
        })
    })
    await this.app.evaluate(() => {
      const t = (globalThis as H).hdeckTeste
      const c = t.fabrica.d.motor
      t.__motor = {}
      t.__sorteios = []
      for (const m of ['pedir', 'enviar']) {
        const orig = c[m].bind(c)
        c[m] = (cmd: string, ...r: unknown[]) => {
          t.__motor[cmd] = (t.__motor[cmd] ?? 0) + 1
          return orig(cmd, ...r)
        }
      }
    })
    const pid = this.app.process().pid!
    this.amostrador = new Amostrador(pid)
    await espera(PASSO * 1000 + 1000)
  }

  /** As páginas de conta criadas daqui em diante contam as leituras de sorteio. */
  async contarSorteios() {
    await this.app.evaluate(() => {
      const t = (globalThis as H).hdeckTeste
      for (const p of t.fabrica.paginas.values()) {
        const proto = Object.getPrototypeOf(p)
        if (proto.__contado) continue
        proto.__contado = true
        const orig = proto.lerSorteios
        proto.lerSorteios = function (this: unknown, ...a: unknown[]) {
          t.__sorteios.push(Date.now())
          return orig.apply(this, a)
        }
      }
    })
  }

  m<T>(fn: (m: H, arg: H) => T, a?: H): Promise<T> {
    return this.app.evaluate(
      (_e, { src, a }) => {
        const f = new Function('m', 'arg', `return (${src})(m, arg)`)
        return f((globalThis as H).hdeckTeste.motor, a)
      },
      { src: fn.toString(), a },
    ) as Promise<T>
  }

  /** Quem é cada processo do Electron: interface (as janelas do app) ou live (páginas das lives). */
  async rotular() {
    const lista = await this.app.evaluate(({ webContents }) =>
      webContents.getAllWebContents().map((w) => ({ pid: w.getOSProcessId(), url: w.getURL() })),
    )
    for (const x of lista) this.rotulos.set(x.pid, x.url.startsWith('app://') ? 'interface' : 'live')
    const motorPid = await this.app.evaluate(() => (globalThis as H).hdeckTeste.fabrica.d.motor.pid)
    if (motorPid) this.rotulos.set(motorPid, 'motor')
  }

  async contadores(): Promise<Contadores> {
    const ipc = await this.janela.evaluate(() => structuredClone((window as H).__ipc))
    const { motor, sorteios } = await this.app.evaluate(() => {
      const t = (globalThis as H).hdeckTeste
      return { motor: { ...t.__motor }, sorteios: [...t.__sorteios] }
    })
    const ui = Object.fromEntries(
      ((await this.cdp.send('Performance.getMetrics')).metrics as { name: string; value: number }[]).map(
        (x) => [x.name, x.value],
      ),
    )
    return { ipc, motor, lerSorteios: sorteios, ui }
  }

  /** Heap da interface depois de juntar o lixo (para ver crescimento). */
  async heapUi(): Promise<{ heapMb: number; nos: number; ouvintes: number }> {
    await this.cdp.send('HeapProfiler.collectGarbage')
    const ms = Object.fromEntries(
      ((await this.cdp.send('Performance.getMetrics')).metrics as { name: string; value: number }[]).map(
        (x) => [x.name, x.value],
      ),
    )
    return {
      heapMb: r1((ms.JSHeapUsedSize ?? 0) / 1048576),
      nos: ms.Nodes ?? 0,
      ouvintes: ms.JSEventListeners ?? 0,
    }
  }

  async fechar() {
    this.amostrador?.parar()
    await this.app
      .evaluate(async ({ app }) => {
        await (globalThis as H).hdeckTeste.encerrar()
        setTimeout(() => app.exit(0), 200)
      })
      .catch(() => {})
    await this.app.close().catch(() => {})
    await espera(3000)
    rmSync(this.pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 })
  }
}

/** Diferença dos contadores numa fase, por minuto. */
function porMinuto(a: Contadores, b: Contadores, seg: number) {
  const min = seg / 60
  const ipc: Record<string, { n: number; kb: number }> = {}
  for (const [k, v] of Object.entries(b.ipc)) {
    const v0 = a.ipc[k] ?? { n: 0, bytes: 0 }
    ipc[k] = { n: r1((v.n - v0.n) / min), kb: r1((v.bytes - v0.bytes) / 1024 / min) }
  }
  const motor: Record<string, number> = {}
  for (const [k, v] of Object.entries(b.motor)) motor[k] = r1((v - (a.motor[k] ?? 0)) / min)
  const d = (k: string) => (b.ui[k] ?? 0) - (a.ui[k] ?? 0)
  return {
    ipc,
    motor,
    lerSorteios: b.lerSorteios.length - a.lerSorteios.length,
    ui: {
      tarefasMsMin: r1((d('TaskDuration') * 1000) / min),
      scriptMsMin: r1((d('ScriptDuration') * 1000) / min),
      layoutMsMin: r1((d('LayoutDuration') * 1000) / min),
      estiloMsMin: r1((d('RecalcStyleDuration') * 1000) / min),
      layoutsMin: r1(d('LayoutCount') / min),
      estilosMin: r1(d('RecalcStyleCount') / min),
      heapMb: r1((b.ui.JSHeapUsedSize ?? 0) / 1048576),
      nos: b.ui.Nodes ?? 0,
      ouvintes: b.ui.JSEventListeners ?? 0,
    },
  }
}

type Fase = { nome: string; resumo: Resumo; contadores: ReturnType<typeof porMinuto>; extra?: unknown }

/** Aquece, mede em estado estável e devolve a fase. */
async function fase(
  s: Sessao,
  nome: string,
  aquecer = AQUECER,
  medir = MEDIR,
  extra?: () => Promise<unknown>,
) {
  await espera(aquecer * 1000)
  await s.rotular()
  const c0 = await s.contadores()
  const ini = Date.now()
  await espera(medir * 1000)
  const fim = Date.now()
  await espera(PASSO * 1000 + 500)
  await s.rotular()
  const c1 = await s.contadores()
  const f: Fase = {
    nome,
    resumo: resumir(s.amostrador.amostras, ini - 500, fim + PASSO * 1000, s.rotulos),
    contadores: porMinuto(c0, c1, (fim - ini) / 1000),
    ...(extra ? { extra: await extra() } : {}),
  }
  console.log(
    `  ${nome}: CPU ${f.resumo.cpuPct}% · RAM ${f.resumo.privMb} MB · ${f.resumo.processos} proc · GPU ${JSON.stringify(f.resumo.gpuPct)} · VRAM ${f.resumo.vramMb} MB`,
  )
  return f
}

// ---------------------------------------------------------------- montagem

const JOGO_FALSO = (url: string) => ({
  id: 'falso',
  nome: 'Jogo Falso',
  dominios: ['localhost'],
  urlInicial: `${url}/jogo`,
  icone: '🎲',
  farmaEscondido: false,
  dadosContinuos: false,
  semDadosMinPadrao: 0,
  limiteContas: null,
  bonusLive: false,
  plataformasLive: [],
  wsPrincipal: null,
  seletoresLogin: null,
  seletorPedeLogin: null,
  canvas: false,
  origem: 'usuario',
})

/** Contas novas no grupo 1 e liga o grupo; devolve os ids. */
async function contas(
  s: Sessao,
  lista: { url: string; nome: string; jogoId?: string; acel?: boolean; sorteio?: boolean }[],
) {
  const ids = await s.m(
    (m, { lista }) => {
      m.alterarConfig('geral.abrirAosPoucosSeg', 0)
      const g = m.listarGrupos()[0].id
      const ids: string[] = []
      for (const c of lista) {
        const r = m.adicionarConta({
          grupoId: g,
          url: c.url,
          nome: c.nome,
          ...(c.jogoId ? { jogoId: c.jogoId } : {}),
        })
        if (!r.ok) throw new Error(String(r.erro))
        // RN-020: a aceleração é da conta (não há mais opção global); antes de a conta abrir pela primeira vez.
        m.editarConta(r.valor.id, { aceleracaoHardware: !!c.acel, sorteioAutomatico: !!c.sorteio })
        ids.push(r.valor.id)
      }
      if (!m.listarGrupos()[0].ligado) m.ligarGrupo(g, true, true)
      return ids
    },
    { lista },
  )
  await espera(8000)
  await s.contarSorteios()
  return ids
}

async function jogoFalso(s: Sessao, url: string) {
  await s.m((m, j) => m.salvarJogo(j), JOGO_FALSO(url))
}

// ---------------------------------------------------------------- cenários

type Rodada = {
  cenario: string
  rep: number
  aberturaMs: number
  fases: Fase[]
  extra?: Record<string, unknown>
}

const cenarios: Record<string, (srv: ServidorFalso, rep: number) => Promise<Rodada>> = {
  /** A: o app sem contas (interface parada), visível e minimizado. */
  async A(_srv, rep) {
    const s = new Sessao()
    await s.abrir()
    const fases = [await fase(s, 'A1 sem contas, visível')]
    await s.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.isVisible())
        ?.minimize(),
    )
    fases.push(await fase(s, 'A2 sem contas, minimizado'))
    const r = { cenario: 'A', rep, aberturaMs: s.aberturaMs, fases }
    await s.fechar()
    return r
  },

  /** B: uma conta no jogo falso, sorteios desligados. C: a mesma com o sorteio ligado e nenhum sorteio. */
  async B(srv, rep) {
    return contaFalsa(srv, rep, false)
  },
  async C(srv, rep) {
    return contaFalsa(srv, rep, true)
  },

  /** D: participação completa num sorteio (jogo e live falsos, com chat): processos, CPU, GPU, limpeza. */
  async D(srv, rep) {
    return participacao(srv, rep, 'D', null)
  },

  /** E: desligar o sorteio em etapas diferentes e fechar o app no meio. */
  async E(srv, rep) {
    const out: Fase[] = []
    const extra: Record<string, unknown> = {}
    for (const etapa of ['carregando', 'depois_da_mensagem', 'lives_desligadas', 'fechar_app'] as const) {
      const r = await participacao(srv, rep, 'E', etapa)
      out.push(...r.fases)
      extra[etapa] = r.extra
    }
    return { cenario: 'E', rep, aberturaMs: 0, fases: out, extra }
  },

  /** F: aceleração por hardware na mesma conta e página (jogo real), sem e com. */
  async F(srv, rep) {
    const fases: Fase[] = []
    const extra: Record<string, unknown> = {}
    let abertura = 0
    for (const acel of [false, true]) {
      const s = new Sessao()
      await s.abrir()
      abertura = s.aberturaMs
      const nome = acel ? 'com aceleração' : 'sem aceleração'
      const [alvo] = await contas(s, [{ url: JOGO_REAL, nome: 'Real', acel }])
      await s.m((m, id) => m.ativar(id), alvo)
      fases.push(await fase(s, `F1 ${nome}: selecionada e visível`, Math.max(AQUECER, 45)))
      await s.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.isVisible())
          ?.minimize(),
      )
      fases.push(await fase(s, `F2 ${nome}: HDeck minimizado`))
      await s.app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.isMinimized())
        w?.restore()
      })
      await jogoFalso(s, srv.url)
      const outras = await contas(
        s,
        [1, 2, 3].map((i) => ({ url: `${srv.url}/jogo`, nome: `Falsa ${i}`, jogoId: 'falso' })),
      )
      await s.m((m, id) => m.ativar(id), outras[0])
      fases.push(await fase(s, `F3 ${nome}: em segundo plano (outra conta selecionada), 4 abertas`))
      await s.m((m, id) => m.ativar(id), alvo)
      fases.push(await fase(s, `F4 ${nome}: selecionada, com outras 3 abertas`))
      // Fecha a conta: o navegador dela (o acelerado, quando é a única com aceleração) deve sair.
      await s.m((m, id) => m.desligarConta(id), alvo)
      await espera(20_000)
      const ultima = s.amostrador.amostras.at(-1)
      extra[nome] = {
        processosAceleradosDepoisDeFechar: ultima?.procs.filter((p) => p.acel).length ?? null,
        ramAceleradosDepoisDeFecharMb: r1(
          ultima?.procs.filter((p) => p.acel).reduce((x, p) => x + p.privMb, 0) ?? 0,
        ),
        vramDepoisDeFecharMb: r1(ultima?.procs.reduce((x, p) => x + p.vramMb, 0) ?? 0),
      }
      await s.fechar()
    }
    return { cenario: 'F', rep, aberturaMs: abertura, fases, extra }
  },

  /** G: interface com 5 contas, Painel aberto, minimizada, abrir e fechar telas e uso longo. */
  async G(srv, rep) {
    const s = new Sessao()
    await s.abrir()
    await jogoFalso(s, srv.url)
    const ids = await contas(
      s,
      [1, 2, 3, 4, 5].map((i) => ({ url: `${srv.url}/jogo`, nome: `Conta ${i}`, jogoId: 'falso' })),
    )
    await s.m((m, id) => m.ativar(id), ids[0])
    const fases = [await fase(s, 'G1 5 contas, uma ativa, painel direito aberto')]
    const painel = s.janela.getByRole('button', { name: 'Painel', exact: true })
    await painel.click()
    fases.push(await fase(s, 'G2 5 contas, tela Painel aberta'))
    await painel.click()
    await s.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.isVisible())
        ?.minimize(),
    )
    fases.push(await fase(s, 'G3 5 contas, HDeck minimizado'))
    await s.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((x) => x.isMinimized())
        ?.restore(),
    )
    await espera(3000)
    // Abrir e fechar telas 30 vezes: a memória da interface não pode crescer a cada volta.
    const antes = await s.heapUi()
    for (let i = 0; i < 30; i++) {
      await painel.click()
      await espera(400)
      await painel.click()
      await s.app.evaluate(() => (globalThis as H).hdeckTeste.executarComando('configuracoes'))
      await espera(400)
      await s.janela.keyboard.press('Escape')
      await s.app.evaluate(() => (globalThis as H).hdeckTeste.executarComando('paleta'))
      await espera(300)
      await s.janela.keyboard.press('Escape')
      await s.m((m, id) => m.ativar(id), ids[i % ids.length])
      await espera(300)
    }
    await espera(3000)
    const depois = await s.heapUi()
    // Uso longo: uma amostra por minuto da memória da interface e do total.
    const longo: { min: number; heapMb: number; nos: number; ouvintes: number; privMb: number }[] = []
    // Só na primeira repetição (são minutos parados): basta para ver se a memória cresce.
    for (let min = 0; min <= (rep === 0 ? LONGO_MIN : 0); min++) {
      const h = await s.heapUi()
      const a = s.amostrador.amostras.at(-1)
      longo.push({ min, ...h, privMb: r1(a?.procs.reduce((x, p) => x + p.privMb, 0) ?? 0) })
      if (rep === 0 && min < LONGO_MIN) await espera(60_000)
    }
    const r = {
      cenario: 'G',
      rep,
      aberturaMs: s.aberturaMs,
      fases,
      extra: { telas: { antes, depois }, longo },
    }
    await s.fechar()
    return r
  },
}

async function contaFalsa(srv: ServidorFalso, rep: number, sorteio: boolean): Promise<Rodada> {
  srv.estado.sorteios = []
  const s = new Sessao()
  await s.abrir({ HDECK_TESTE_SORTEIO_DOMINIOS: 'localhost' })
  await jogoFalso(s, srv.url)
  const [id] = await contas(s, [{ url: `${srv.url}/jogo?sorteio`, nome: 'Conta', jogoId: 'falso', sorteio }])
  await s.m((m, x) => m.ativar(x), id)
  const ligadoEm = Date.now()
  const nome = sorteio ? 'C uma conta, sorteio ligado, nenhum sorteio' : 'B uma conta, sorteio desligado'
  const bytes0 = srv.estado.bytesEnviados
  const fases = [await fase(s, nome)]
  const c = await s.contadores()
  const r = {
    cenario: sorteio ? 'C' : 'B',
    rep,
    aberturaMs: s.aberturaMs,
    fases,
    extra: {
      leiturasDeSorteio: c.lerSorteios.map((t) => Math.round((t - ligadoEm) / 1000)),
      trafegoDoJogoKbMin: r1((srv.estado.bytesEnviados - bytes0) / 1024 / ((AQUECER + MEDIR) / 60)),
    },
  }
  await s.fechar()
  return r
}

/**
 * Uma participação num sorteio. `cancelar` = em que etapa desligar (E), ou null para ir até o fim (D).
 * Mede a linha do tempo: antes, durante e depois da limpeza.
 */
async function participacao(
  srv: ServidorFalso,
  rep: number,
  cenario: string,
  cancelar: null | 'carregando' | 'depois_da_mensagem' | 'lives_desligadas' | 'fechar_app',
): Promise<Rodada> {
  const canal = CANAL_REAL && cenario === 'D' && rep === 0 ? CANAL_REAL : 'canalfalso'
  const real = canal === CANAL_REAL
  srv.estado.sorteios = []
  srv.estado.chat = []
  const s = new Sessao()
  await s.abrir({
    HDECK_TESTE_SORTEIO_DOMINIOS: 'localhost',
    ...(real ? {} : { HDECK_TESTE_LIVE_URL: `${srv.url}/live/{canal}` }),
  })
  await jogoFalso(s, srv.url)
  const [id] = await contas(s, [
    { url: `${srv.url}/jogo?sorteio`, nome: 'Conta', jogoId: 'falso', sorteio: true },
  ])
  await s.m((m, x) => m.ativar(x), id)
  await espera(10_000)
  await s.rotular()
  const ini0 = Date.now()
  await espera(15_000)
  const base = resumir(s.amostrador.amostras, ini0, Date.now(), s.rotulos)
  srv.estado.sorteios = [
    {
      nome: canal,
      plataforma: 'twitch',
      participando: false,
      confirmarEmMs: 20_000,
      link: real ? `https://www.twitch.tv/${canal}` : `${srv.url}/live/${canal}`,
    },
  ]
  await espera(2500)
  const inicio = Date.now()
  void s.m((m) => m.varrerSorteios())
  const linha: { t: number; processos: number; lives: number }[] = []
  let canceladoEm: number | null = null
  let fim = 0
  for (let i = 0; i < 300; i++) {
    await espera(1000)
    if (i % 3 === 0) await s.rotular().catch(() => {})
    const a = s.amostrador.amostras.at(-1)
    const andamento = await s.m((m) => m.sorteiosEmAndamento().length).catch(() => -1)
    linha.push({
      t: Math.round((Date.now() - inicio) / 1000),
      processos: a?.procs.length ?? 0,
      lives: andamento,
    })
    if (cancelar && canceladoEm === null) {
      const pronto = cancelar === 'carregando' ? i >= 2 : srv.estado.chat.some((c) => c.texto === '!sorteio')
      if (pronto) {
        canceladoEm = Date.now()
        if (cancelar === 'lives_desligadas') await s.m((m) => m.alterarConfig('lives.ligadas', false))
        else if (cancelar === 'fechar_app') break
        else await s.m((m, x) => m.editarConta(x, { sorteioAutomatico: false }), id)
      }
    }
    if (i > 3 && andamento === 0) {
      fim = Date.now()
      break
    }
  }
  const durante = resumir(s.amostrador.amostras, inicio, fim || Date.now(), s.rotulos)
  const extra: Record<string, unknown> = {
    canal: real ? `${canal} (Twitch real, sem login)` : canal,
    duracaoSeg: fim ? Math.round((fim - inicio) / 1000) : null,
    mensagens: srv.estado.chat.map((c) => ({ texto: c.texto, seg: Math.round((c.em - inicio) / 1000) })),
    mensagensDepoisDoCancelamento: canceladoEm
      ? srv.estado.chat.filter((c) => c.em > canceladoEm!).length
      : null,
    limpezaAposCancelarSeg: canceladoEm && fim ? Math.round((fim - canceladoEm) / 1000) : null,
    linha,
  }
  let depois: Resumo | null = null
  if (cancelar === 'fechar_app') {
    // Os processos do HDeck antes de fechar; 5 s depois de fechar, quantos ainda existem.
    const pids = s.amostrador.amostras.at(-1)?.procs.map((p) => p.pid) ?? []
    await s.fechar()
    await espera(5000)
    const vivo = (pid: number) => {
      try {
        process.kill(pid, 0)
        return true
      } catch {
        return false
      }
    }
    extra.processosQueSobraram = pids.filter(vivo).length
  } else {
    await espera(20_000)
    const i2 = Date.now()
    await espera(15_000)
    depois = resumir(s.amostrador.amostras, i2, Date.now(), s.rotulos)
    extra.avisos = await s.m((m) => m.listarAvisos(10).map((a: H) => a.mensagem))
    extra.livesSalvas = await s.m((m) => m.snapshot().lives.length)
    await s.fechar()
  }
  const vazio = porMinuto(
    { ipc: {}, motor: {}, lerSorteios: [], ui: {} },
    { ipc: {}, motor: {}, lerSorteios: [], ui: {} },
    60,
  )
  const rotulo = cancelar ? `E ${cancelar}` : 'D participação'
  return {
    cenario,
    rep,
    aberturaMs: s.aberturaMs,
    fases: [
      { nome: `${rotulo}: antes`, resumo: base, contadores: vazio },
      { nome: `${rotulo}: durante`, resumo: durante, contadores: vazio },
      ...(depois ? [{ nome: `${rotulo}: depois da limpeza`, resumo: depois, contadores: vazio }] : []),
    ],
    extra,
  }
}

// ---------------------------------------------------------------- execução e relatório

const servidor = await iniciarServidorFalso()
const rodadas: Rodada[] = []
const versao = await (async () => {
  const s = new Sessao()
  await s.abrir()
  const v = await s.app.evaluate(({ app }) => ({
    app: app.getVersion(),
    electron: process.versions.electron,
  }))
  await s.fechar()
  return v
})()
for (const c of CENARIOS) {
  const f = cenarios[c]
  if (!f) continue
  for (let rep = 0; rep < REP; rep++) {
    console.log(`Cenário ${c}, repetição ${rep + 1}/${REP}`)
    try {
      rodadas.push(await f(servidor, rep))
    } catch (e) {
      console.error(`  falhou: ${String(e)}`)
      rodadas.push({ cenario: c, rep, aberturaMs: 0, fases: [], extra: { erro: String(e) } })
    }
  }
}
await servidor.fechar()

// Mediana de cada fase entre as repetições.
const nomes = [...new Set(rodadas.flatMap((r) => r.fases.map((f) => f.nome)))]
const tabela = nomes.map((nome) => {
  const fs = rodadas.flatMap((r) => r.fases.filter((f) => f.nome === nome))
  const med = (g: (f: Fase) => number) => r2(mediana(fs.map(g)))
  const tipos = [...new Set(fs.flatMap((f) => Object.keys(f.resumo.gpuPct)))]
  return {
    nome,
    n: fs.length,
    cpuPct: med((f) => f.resumo.cpuPct),
    privMb: med((f) => f.resumo.privMb),
    wsMb: med((f) => f.resumo.wsMb),
    processos: med((f) => f.resumo.processos),
    gpu: Object.fromEntries(tipos.map((t) => [t, med((f) => f.resumo.gpuPct[t] ?? 0)])),
    vramMb: med((f) => f.resumo.vramMb),
    compMb: med((f) => f.resumo.compMb),
    interfaceCpuPct: med((f) => f.resumo.porParte.interface?.cpuPct ?? 0),
    uiTarefasMsMin: med((f) => f.contadores.ui.tarefasMsMin),
    uiEstilosMin: med((f) => f.contadores.ui.estilosMin),
    ipcEstadoMin: med((f) => f.contadores.ipc.estado?.n ?? 0),
    ipcEstadoKbMin: med((f) => f.contadores.ipc.estado?.kb ?? 0),
    ipcMetricasMin: med((f) => f.contadores.ipc['conta.metricas']?.n ?? 0),
    motorMetricasMin: med((f) => f.contadores.motor.metricas ?? 0),
  }
})
const maquina = {
  cpu: os.cpus()[0]?.model,
  nucleos: NUCLEOS,
  ramGb: Math.round(os.totalmem() / 1024 ** 3),
  so: `${os.type()} ${os.release()}`,
}
const pasta = join(aqui, 'resultados')
mkdirSync(pasta, { recursive: true })
const carimbo = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const base = join(pasta, `${ROTULO}-${carimbo}`)
writeFileSync(
  `${base}.json`,
  JSON.stringify(
    {
      rotulo: ROTULO,
      data: new Date().toISOString(),
      maquina,
      versao,
      parametros: { REP, AQUECER, MEDIR, JOGO_REAL, CANAL_REAL, LONGO_MIN },
      abertura: mediana(rodadas.map((r) => r.aberturaMs).filter((x) => x > 0)),
      tabela,
      rodadas,
    },
    null,
    2,
  ),
)
const linhas = [
  `# Bancada · ${ROTULO} · ${new Date().toISOString()}`,
  '',
  `${maquina.cpu} (${NUCLEOS} núcleos), ${maquina.ramGb} GB, ${maquina.so} · HDeck ${versao.app} · Electron ${versao.electron}`,
  `Medianas de ${REP} repetições · aquecimento ${AQUECER} s · medição ${MEDIR} s · CPU = % do PC inteiro · RAM = memória privada · GPU = % por mecanismo (contadores do Windows)`,
  `Abertura do app até a interface: ${mediana(rodadas.map((r) => r.aberturaMs).filter((x) => x > 0))} ms (mediana)`,
  '',
  '| Fase | CPU | RAM privada | Processos | GPU | VRAM ded. | Mem. GPU comp. | CPU interface | Interface (ms de tarefas/min) | Estilos/min | "estado"/min (KB/min) | "conta.metricas"/min | Medições do motor/min |',
  '|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ...tabela.map(
    (t) =>
      `| ${t.nome} | ${t.cpuPct}% | ${t.privMb} MB | ${t.processos} | ${
        Object.entries(t.gpu)
          .filter(([, v]) => v > 0)
          .map(([k, v]) => `${k} ${v}%`)
          .join(', ') || '0'
      } | ${t.vramMb} MB | ${t.compMb} MB | ${t.interfaceCpuPct}% | ${t.uiTarefasMsMin} | ${t.uiEstilosMin} | ${t.ipcEstadoMin} (${t.ipcEstadoKbMin}) | ${t.ipcMetricasMin} | ${t.motorMetricasMin} |`,
  ),
  '',
  '## Extras por rodada',
  ...rodadas
    .filter((r) => r.extra)
    .map((r) => `- ${r.cenario}#${r.rep + 1}: \`${JSON.stringify({ ...r.extra, linha: undefined })}\``),
]
writeFileSync(`${base}.md`, `${linhas.join('\n')}\n`)
console.log(linhas.join('\n'))
console.log(`\nResultado: ${base}.json`)
process.exit(0)
