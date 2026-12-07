import { describe, expect, it } from 'vitest'
import {
  CONFIRMAR_ATE_MS,
  canalDoCartao,
  ESPERA_APOS_SEGUIR_MS,
  type LiveDoSorteio,
  linkPeloNome,
  type PortasSorteio,
  PRAZO_PAGINA_MS,
  PROCURAR_SORTEIOS_A_CADA_MS,
  RELER_SEM_PAINEL_MS,
  REPETIR_APOS_MS,
  type ResultadoChat,
  type SorteioLido,
  SorteiosAutomaticos,
} from '../../src/main/nucleo/lives/sorteio.ts'
import type { EstadoLive } from '../../src/shared/tipos/dominio.ts'
import { montarMotor } from '../falsos/montar-motor.ts'
import { RelogioFalso } from '../falsos/relogio.ts'

const S = 1000

const sorteio = (p: Partial<SorteioLido> = {}): SorteioLido => ({
  indice: 0,
  plataforma: 'kick',
  nome: 'RushBrr',
  participando: false,
  meu: false,
  ...p,
})

/** Duas contas rodando; a primeira ("Aurelion") com o sorteio automático ligado. */
function montar() {
  const m = montarMotor()
  const a = m.novaConta({ nome: 'Aurelion' })
  const b = m.novaConta({ nome: 'Rengar' })
  m.motor.ligarGrupo(m.grupoId, true)
  m.relogio.avancar(6000)
  for (const c of [a, b]) m.paginas.de(c.id).ev.carregou(c.url)
  m.motor.editarConta(a.id, { sorteioAutomatico: true })
  const jogo = m.paginas.de(a.id)
  // O clique no cartão faz o jogo abrir o link da live (o motor das páginas manda como pop-up).
  jogo.aoClicarSorteio = (i) => {
    const s = jogo.sorteios?.[i]
    if (s) m.motor.linkDoSorteio(a.id, `https://kick.com/${s.nome.toLowerCase()}`)
  }
  const avisos = () => m.armazem.listarAvisos(50).map((x) => x.mensagem)
  return { m, a, b, jogo, avisos }
}

describe('RN-103 sorteio automático das lives', () => {
  it('RN-103 desligado por padrão: nenhuma conta participa sem a opção', async () => {
    const m = montarMotor()
    const a = m.novaConta()
    m.motor.ligarGrupo(m.grupoId, true)
    m.relogio.avancar(3000)
    m.paginas.de(a.id).ev.carregou(a.url)
    expect(m.motor.conta(a.id)?.sorteioAutomatico).toBe(false)
    m.paginas.de(a.id).sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(60 * S)
    expect(m.paginas.de(a.id).cliquesSorteio).toEqual([])
    expect(m.lives.criadas).toHaveLength(0)
  })

  it('RN-103 só na conta com a opção: clica no cartão, abre a live escondida, manda !sorteio, confirma e fecha a live criada', async () => {
    const { m, a, b, jogo, avisos } = montar()
    jogo.sorteios = [sorteio()]
    m.paginas.de(b.id).sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    expect(jogo.cliquesSorteio).toEqual([0])
    expect(m.paginas.de(b.id).cliquesSorteio).toEqual([])
    // A live foi criada na conta e abriu escondida (sem a janela de lives).
    const live = m.armazem.listarLives().find((l) => l.contaId === a.id)
    expect(live).toMatchObject({ plataforma: 'kick', canal: 'rushbrr', ligada: true })
    const pagina = m.lives.ultimaDe(live!.id)!
    pagina.ev.carregou('https://kick.com/rushbrr')
    await m.relogio.avancarAsync(6 * S)
    expect(pagina.mensagens).toEqual(['!sorteio'])
    expect(m.motor.sorteiosEmAndamento()).toEqual([a.id])
    // O jogo mostra "você está participando": a live criada para o sorteio sai.
    jogo.sorteios = [sorteio({ participando: true })]
    await m.relogio.avancarAsync(16 * S)
    expect(m.motor.sorteiosEmAndamento()).toEqual([])
    expect(m.armazem.listarLives().filter((l) => l.contaId === a.id)).toEqual([])
    expect(pagina.fechada).toBe(true)
    expect(avisos()).toContain('Aurelion entrou no sorteio da live de RushBrr.')
    // Já participando: não tenta de novo.
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(30 * S)
    expect(jogo.cliquesSorteio).toEqual([0])
  })

  it('RN-103 live que já estava aberta continua aberta; a que existia desligada volta a ficar desligada', async () => {
    const { m, a, jogo } = montar()
    const aberta = m.motor.adicionarLive(a.id, 'kick', 'rushbrr')
    const desligada = m.motor.adicionarLive(a.id, 'kick', 'outra')
    if (!aberta.ok || !desligada.ok) throw new Error('live')
    m.motor.ligarLive(desligada.valor.id, false)
    for (const l of m.lives.abertas()) l.ev.carregou('https://kick.com/x')

    jogo.sorteios = [sorteio({ nome: 'rushbrr' })]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(8 * S)
    expect(m.lives.ultimaDe(aberta.valor.id)!.mensagens).toEqual(['!sorteio'])
    jogo.sorteios = [sorteio({ nome: 'rushbrr', participando: true })]
    await m.relogio.avancarAsync(16 * S)
    expect(m.armazem.listarLives().find((l) => l.id === aberta.valor.id)?.ligada).toBe(true)
    expect(m.lives.ultimaDe(aberta.valor.id)!.fechada).toBe(false)

    jogo.sorteios = [sorteio({ nome: 'outra', participando: false })]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    expect(m.armazem.listarLives().find((l) => l.id === desligada.valor.id)?.ligada).toBe(true)
    m.lives.ultimaDe(desligada.valor.id)!.ev.carregou('https://kick.com/outra')
    await m.relogio.avancarAsync(6 * S)
    jogo.sorteios = [sorteio({ nome: 'outra', participando: true })]
    await m.relogio.avancarAsync(16 * S)
    expect(m.armazem.listarLives().find((l) => l.id === desligada.valor.id)?.ligada).toBe(false)
    expect(m.lives.ultimaDe(desligada.valor.id)!.fechada).toBe(true)
  })

  it('RN-103 sem link do clique em 6 s, o link sai do nome do canal (o "_" fica, como no endereço da Kick)', async () => {
    const { m, a, jogo } = montar()
    jogo.aoClicarSorteio = null
    jogo.sorteios = [sorteio({ nome: 'Sorteio na live de Aninha_gameplay_trynda' })]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(7 * S)
    expect(m.armazem.listarLives().find((l) => l.contaId === a.id)).toMatchObject({
      plataforma: 'kick',
      canal: 'aninha_gameplay_trynda',
    })
    expect(linkPeloNome('twitch', 'Fulano_X')).toBe('https://www.twitch.tv/fulano_x')
    expect(linkPeloNome('kick', 'nome com espaço')).toBeNull()
  })

  it('RN-103 sem confirmação manda de novo uma vez, desiste em 3 min e tenta de novo só depois de 10 min', async () => {
    const { m, a, jogo, avisos } = montar()
    jogo.sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    const live = m.armazem.listarLives().find((l) => l.contaId === a.id)!
    m.lives.ultimaDe(live.id)!.ev.carregou('https://kick.com/rushbrr')
    await m.relogio.avancarAsync(CONFIRMAR_ATE_MS + 10 * S)
    const pagina = m.lives.ultimaDe(live.id)!
    expect(pagina.mensagens).toEqual(['!sorteio', '!sorteio'])
    expect(m.motor.sorteiosEmAndamento()).toEqual([])
    expect(m.armazem.listarLives().filter((l) => l.contaId === a.id)).toEqual([])
    expect(avisos()).toContain('Aurelion não conseguiu entrar no sorteio da live de RushBrr.')
    // Antes de 10 min não tenta; depois, tenta.
    await m.motor.varrerSorteios()
    expect(jogo.cliquesSorteio).toEqual([0])
    await m.relogio.avancarAsync(REPETIR_APOS_MS)
    await m.motor.varrerSorteios()
    expect(jogo.cliquesSorteio).toEqual([0, 0])
  })

  it('RN-103 a live que não toca em 90 s (sem login, offline) não manda nada e é devolvida', async () => {
    const { m, a, jogo } = montar()
    jogo.sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    for (const p of m.lives.criadas)
      p.estadoLido = { aoVivo: false, offline: false, pedeLogin: true, tocando: false }
    await m.relogio.avancarAsync(100 * S)
    expect(m.lives.criadas.every((p) => p.mensagens.length === 0)).toBe(true)
    expect(m.armazem.listarLives().filter((l) => l.contaId === a.id)).toEqual([])
    expect(m.motor.sorteiosEmAndamento()).toEqual([])
  })

  it('RN-103 sorteio da própria conta é ignorado; o link aberto pelo jogo fora do sorteio segue o caminho normal', async () => {
    const { m, a, jogo } = montar()
    jogo.sorteios = [sorteio({ meu: true })]
    await m.motor.varrerSorteios()
    expect(jogo.cliquesSorteio).toEqual([])
    expect(m.motor.linkDoSorteio(a.id, 'https://kick.com/rushbrr')).toBe(false)
  })

  it('RN-103 desligar a opção no meio para a tentativa: nada mais é enviado e a live volta ao que era', async () => {
    const { m, a, jogo } = montar()
    jogo.sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    const live = m.armazem.listarLives().find((l) => l.contaId === a.id)!
    m.lives.ultimaDe(live.id)!.ev.carregou('https://kick.com/rushbrr')
    await m.relogio.avancarAsync(6 * S)
    const pagina = m.lives.ultimaDe(live.id)!
    expect(pagina.mensagens).toEqual(['!sorteio'])
    m.motor.editarConta(a.id, { sorteioAutomatico: false })
    await m.relogio.avancarAsync(CONFIRMAR_ATE_MS)
    expect(pagina.mensagens).toEqual(['!sorteio'])
    expect(m.motor.sorteiosEmAndamento()).toEqual([])
    expect(m.armazem.listarLives().filter((l) => l.contaId === a.id)).toEqual([])
  })

  it('RN-103 na Kick, "_" e "-" são o mesmo canal: a live salva com "_" é reaproveitada', async () => {
    const { m, a, jogo } = montar()
    const salva = m.motor.adicionarLive(a.id, 'kick', 'yohan_cuber')
    if (!salva.ok) throw new Error('live')
    jogo.aoClicarSorteio = null
    jogo.sorteios = [sorteio({ nome: 'yohan_cuber' })]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(7 * S)
    expect(
      m.armazem
        .listarLives()
        .filter((l) => l.contaId === a.id)
        .map((l) => l.id),
    ).toEqual([salva.valor.id])
  })

  it('RN-103 fechar o HDeck no meio do sorteio devolve a live: a criada para o sorteio não fica salva', async () => {
    const { m, a, jogo } = montar()
    jogo.sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    expect(m.armazem.listarLives().filter((l) => l.contaId === a.id)).toHaveLength(1)
    m.motor.encerrar()
    expect(m.armazem.listarLives().filter((l) => l.contaId === a.id)).toEqual([])
  })

  it('RN-103 conta que não segue o canal: segue primeiro, espera alguns segundos e só então manda !sorteio', async () => {
    const { m, a, jogo } = montar()
    jogo.sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    const live = m.armazem.listarLives().find((l) => l.contaId === a.id)!
    const pagina = m.lives.ultimaDe(live.id)!
    pagina.segue = false
    pagina.ev.carregou('https://kick.com/rushbrr')
    await m.relogio.avancarAsync(5 * S + 1)
    expect(pagina.seguidas).toBe(1)
    expect(pagina.mensagens).toEqual([])
    await m.relogio.avancarAsync(ESPERA_APOS_SEGUIR_MS)
    expect(pagina.passos).toEqual(['seguir', '!sorteio'])
  })

  it('RN-103 conta que já segue o canal não clica em seguir', async () => {
    const { m, a, jogo } = montar()
    jogo.sorteios = [sorteio()]
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    const live = m.armazem.listarLives().find((l) => l.contaId === a.id)!
    const pagina = m.lives.ultimaDe(live.id)!
    pagina.ev.carregou('https://kick.com/rushbrr')
    await m.relogio.avancarAsync(6 * S)
    expect(pagina.seguidas).toBe(0)
    expect(pagina.mensagens).toEqual(['!sorteio'])
  })

  it('RN-103 o canal sai da frase do cartão (um sorteio só mostra "Sorteio na live de X")', () => {
    expect(canalDoCartao('Sorteio na live de Aninha_gameplay_trynda')).toBe('Aninha_gameplay_trynda')
    expect(canalDoCartao('Giveaway on the live of xKirara')).toBe('xKirara')
    expect(canalDoCartao('  RushBrr ')).toBe('RushBrr')
  })

  it('RN-103 o cartão que muda de "Sorteio na live de X" para "X" (outro sorteio apareceu) continua sendo o mesmo sorteio', async () => {
    const { m, a, jogo } = montar()
    jogo.sorteios = [sorteio({ nome: 'Sorteio na live de RushBrr' })]
    // O jogo abre a live pelo canal (não pela frase do cartão).
    jogo.aoClicarSorteio = () => m.motor.linkDoSorteio(a.id, 'https://kick.com/rushbrr')
    await m.motor.varrerSorteios()
    await m.relogio.avancarAsync(2 * S)
    const live = m.armazem.listarLives().find((l) => l.contaId === a.id)!
    expect(live.canal).toBe('rushbrr')
    const pagina = m.lives.ultimaDe(live.id)!
    pagina.ev.carregou('https://kick.com/rushbrr')
    await m.relogio.avancarAsync(6 * S)
    expect(pagina.mensagens).toEqual(['!sorteio'])
    // Outro sorteio apareceu: o cartão agora mostra só o nome, e o jogo confirma a participação.
    jogo.sorteios = [sorteio({ participando: true }), sorteio({ indice: 1, nome: 'xKirara' })]
    await m.relogio.avancarAsync(16 * S)
    expect(m.armazem.listarAvisos(50).map((x) => x.mensagem)).toContain(
      'Aurelion entrou no sorteio da live de RushBrr.',
    )
  })
})

/** Os sorteios com portas falsas, para contar leituras, mensagens, devoluções e temporizadores. */
function sozinho(o: { contas?: string[]; sorteios?: SorteioLido[] | null } = {}) {
  const relogio = new RelogioFalso()
  const estado = {
    contas: o.contas ?? ['a'],
    sorteios: o.sorteios === undefined ? ([] as SorteioLido[]) : o.sorteios,
    leituras: [] as number[],
    mensagens: [] as number[],
    devolvidas: [] as LiveDoSorteio[],
    concluidos: [] as string[],
    estadoLive: 'tocando' as EstadoLive,
    link: 'https://kick.com/rushbrr' as string | null,
    /** false = a página da live não responde ao "seguir" (travou ou recarregou no meio). */
    seguirResponde: true,
    /** false = a página da live não responde ao "!sorteio" (a mensagem só sai quando ela voltar). */
    chatResponde: true,
    novos: 0,
    /** Quando a contagem regressiva do cartão acaba (null = o jogo falso não mostra contagem). */
    fimEm: null as number | null,
  }
  const p: PortasSorteio = {
    contas: () => estado.contas,
    lerSorteios: async () => {
      estado.leituras.push(relogio.agora())
      const fimEm = estado.fimEm
      const restante =
        fimEm === null ? {} : { restante: Math.max(0, Math.round((fimEm - relogio.agora()) / S)) }
      return estado.sorteios ? estado.sorteios.map((x) => ({ ...x, ...restante })) : null
    },
    linkDoCartao: async () => estado.link,
    abrirLive: () => ({ liveId: 'L', existia: false, ligadaAntes: false }),
    estadoLive: () => estado.estadoLive,
    enviarNoChat: (): Promise<ResultadoChat> => {
      estado.mensagens.push(relogio.agora())
      return estado.chatResponde ? Promise.resolve('enviado') : new Promise<never>(() => {})
    },
    seguirCanal: () => (estado.seguirResponde ? Promise.resolve('ja_segue') : new Promise<never>(() => {})),
    devolverLive: (l) => estado.devolvidas.push(l),
    concluiu: (_c, _n, _p, ok, motivo) => estado.concluidos.push(ok ? 'ok' : motivo),
  }
  const log = {
    info(m: string) {
      if (m === 'sorteio novo no mesmo canal') estado.novos++
    },
    aviso() {},
    erro() {},
  }
  const s = new SorteiosAutomaticos(relogio, p, log as never)
  return { relogio, estado, s }
}

describe('RN-103 procura de sorteios a cada 5 min e cancelamento', () => {
  it('RN-103 ligar a opção lê o painel na hora e depois só a cada 300 s', async () => {
    const { m, jogo } = montar()
    jogo.agora = () => m.relogio.agora()
    jogo.sorteios = []
    const ligouEm = m.relogio.agora()
    jogo.leiturasSorteio = []
    m.motor.editarConta(m.motor.listarContas()[0]!.id, { sorteioAutomatico: false })
    await m.relogio.avancarAsync(S)
    m.motor.editarConta(m.motor.listarContas()[0]!.id, { sorteioAutomatico: true })
    await m.relogio.avancarAsync(S)
    expect(jogo.leiturasSorteio).toHaveLength(1)
    expect(jogo.leiturasSorteio[0]! - ligouEm).toBeLessThan(2 * S)
    await m.relogio.avancarAsync(15 * 60 * S)
    const intervalos = jogo.leiturasSorteio.slice(1).map((t, i) => t - jogo.leiturasSorteio[i]!)
    expect(jogo.leiturasSorteio).toHaveLength(4)
    expect(intervalos.every((x) => x === PROCURAR_SORTEIOS_A_CADA_MS)).toBe(true)
    expect(PROCURAR_SORTEIOS_A_CADA_MS).toBe(300_000)
  })

  it('RN-103 a conta que começa a rodar com a opção ligada é lida na hora; a desligada não lê nem agenda nada', async () => {
    const m = montarMotor()
    const a = m.novaConta({ nome: 'A' })
    m.motor.editarConta(a.id, { sorteioAutomatico: true })
    m.motor.ligarGrupo(m.grupoId, true)
    m.relogio.avancar(6000)
    const jogo = m.paginas.de(a.id)
    jogo.sorteios = []
    expect(jogo.leiturasSorteio).toHaveLength(0) // carregando: ainda não vale
    jogo.ev.carregou(a.url)
    await m.relogio.avancarAsync(S)
    expect(jogo.leiturasSorteio).toHaveLength(1)
    m.motor.editarConta(a.id, { sorteioAutomatico: false })
    await m.relogio.avancarAsync(S)
    await m.relogio.avancarAsync(20 * 60 * S)
    expect(jogo.leiturasSorteio).toHaveLength(1)
  })

  it('RN-103 painel que ainda não apareceu é lido de novo em 30 s (no máximo 4 vezes) e depois volta aos 5 min', async () => {
    const { relogio, estado, s } = sozinho({ sorteios: null })
    s.iniciar()
    await relogio.avancarAsync(10 * 60 * S)
    const t0 = estado.leituras[0]!
    expect(estado.leituras.map((t) => t - t0).slice(0, 6)).toEqual([
      0,
      RELER_SEM_PAINEL_MS,
      2 * RELER_SEM_PAINEL_MS,
      3 * RELER_SEM_PAINEL_MS,
      4 * RELER_SEM_PAINEL_MS,
      4 * RELER_SEM_PAINEL_MS + PROCURAR_SORTEIOS_A_CADA_MS,
    ])
  })

  it('RN-103 leituras não se sobrepõem: pedir de novo com uma leitura em curso não abre outra', async () => {
    const { m, jogo } = montar()
    jogo.sorteios = []
    let soltar: () => void = () => {}
    jogo.segurarLeitura = new Promise((r) => {
      soltar = r
    })
    jogo.leiturasSorteio = []
    void m.motor.varrerSorteios()
    void m.motor.varrerSorteios()
    void m.motor.varrerSorteios()
    await m.relogio.avancarAsync(S)
    expect(jogo.leiturasSorteio).toHaveLength(1)
    jogo.segurarLeitura = null
    soltar()
    await m.relogio.avancarAsync(S)
    // Terminou: a próxima procura fica para daqui a 5 min (uma só na fila).
    await m.relogio.avancarAsync(PROCURAR_SORTEIOS_A_CADA_MS)
    expect(jogo.leiturasSorteio).toHaveLength(2)
  })

  it('RN-103 com um sorteio em andamento, o acompanhamento lê a cada 15 s (não espera os 5 min)', async () => {
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio()] })
    s.iniciar()
    await relogio.avancarAsync(10 * S)
    const enviadaEm = estado.mensagens[0]!
    const antes = estado.leituras.length
    await relogio.avancarAsync(60 * S)
    const depois = estado.leituras.filter((t) => t > enviadaEm)
    expect(depois.length).toBeGreaterThanOrEqual(4)
    expect(estado.leituras.length - antes).toBe(4)
    estado.sorteios = [sorteio({ participando: true })]
    await relogio.avancarAsync(16 * S)
    expect(estado.concluidos).toEqual(['ok'])
    expect(s.emAndamento()).toEqual([])
  })

  it('RN-103 desligar no meio: cancela na hora, nenhum comando depois, a live volta uma vez só e nenhum temporizador sobra', async () => {
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio()] })
    estado.estadoLive = 'abrindo'
    s.iniciar()
    await relogio.avancarAsync(3 * S)
    expect(s.emAndamento()).toEqual(['a'])
    estado.contas = []
    s.sincronizar()
    expect(s.emAndamento()).toEqual([])
    expect(estado.devolvidas).toHaveLength(1)
    estado.estadoLive = 'tocando'
    await relogio.avancarAsync(10 * 60 * S)
    expect(estado.mensagens).toEqual([])
    expect(estado.devolvidas).toHaveLength(1)
    expect(estado.concluidos).toEqual([])
    expect(relogio.pendentes()).toBe(0)
  })

  it('RN-103 desligar depois da mensagem: não reenvia nem lê mais o painel', async () => {
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio()] })
    s.iniciar()
    await relogio.avancarAsync(3 * S)
    expect(estado.mensagens).toHaveLength(1)
    const leituras = estado.leituras.length
    s.parar()
    await relogio.avancarAsync(10 * 60 * S)
    expect(estado.mensagens).toHaveLength(1)
    expect(estado.leituras.length).toBe(leituras)
    expect(estado.devolvidas).toHaveLength(1)
    expect(relogio.pendentes()).toBe(0)
  })

  it('RN-103 parar e ligar de novo no meio: a participação velha não apaga a nova nem devolve a live dela', async () => {
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio()] })
    estado.estadoLive = 'abrindo'
    s.iniciar()
    await relogio.avancarAsync(3 * S)
    s.parar()
    s.iniciar()
    await relogio.avancarAsync(S)
    expect(s.emAndamento()).toEqual(['a'])
    await relogio.avancarAsync(30 * S)
    expect(s.emAndamento()).toEqual(['a'])
    expect(estado.devolvidas).toHaveLength(1)
    estado.estadoLive = 'tocando'
    await relogio.avancarAsync(10 * S)
    expect(estado.mensagens).toHaveLength(1)
  })

  it('RN-103 sem nenhuma conta com a opção, não há temporizador de sorteio', () => {
    const { relogio, s } = sozinho({ contas: [] })
    s.iniciar()
    expect(relogio.pendentes()).toBe(0)
    expect(s.agendadas()).toEqual([])
  })

  it('RN-103 sorteio novo do mesmo canal logo depois do que a conta entrou: entra de novo', async () => {
    // O canal abriu outro sorteio e o cartão nunca sumiu do painel entre duas procuras (caso Eograde).
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio({ nome: 'Eograde' })] })
    s.iniciar()
    await relogio.avancarAsync(10 * S)
    expect(estado.mensagens).toHaveLength(1)
    estado.sorteios = [sorteio({ nome: 'Eograde', participando: true })]
    await relogio.avancarAsync(16 * S)
    expect(estado.concluidos).toEqual(['ok'])
    // Ainda o mesmo sorteio: nada.
    await relogio.avancarAsync(PROCURAR_SORTEIOS_A_CADA_MS)
    expect(estado.mensagens).toHaveLength(1)
    // O jogo diz que a conta não participa do sorteio do mesmo canal: é outro, entra na próxima procura.
    estado.sorteios = [sorteio({ nome: 'Eograde' })]
    await relogio.avancarAsync(PROCURAR_SORTEIOS_A_CADA_MS)
    expect(estado.novos).toBe(1)
    expect(estado.mensagens).toHaveLength(2)
    estado.sorteios = [sorteio({ nome: 'Eograde', participando: true })]
    await relogio.avancarAsync(16 * S)
    expect(estado.concluidos).toEqual(['ok', 'ok'])
  })

  it('RN-103 contagem do cartão: o mesmo sorteio que não confirmou espera 10 min; um novo do mesmo canal entra na hora', async () => {
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio()] })
    estado.fimEm = relogio.agora() + 20 * 60 * S
    s.iniciar()
    await relogio.avancarAsync(CONFIRMAR_ATE_MS + 10 * S)
    expect(estado.concluidos).toEqual(['nao_confirmou'])
    const enviadas = estado.mensagens.length
    // Mesmo sorteio (a contagem só andou): não tenta antes dos 10 min.
    await relogio.avancarAsync(PROCURAR_SORTEIOS_A_CADA_MS)
    expect(estado.mensagens).toHaveLength(enviadas)
    expect(estado.novos).toBe(0)
    // A contagem voltou para cima: sorteio novo do mesmo canal, tenta na próxima procura.
    estado.fimEm = relogio.agora() + 15 * 60 * S
    await relogio.avancarAsync(PROCURAR_SORTEIOS_A_CADA_MS)
    expect(estado.novos).toBe(1)
    expect(estado.mensagens.length).toBeGreaterThan(enviadas)
  })

  it('RN-103 página da live que não responde ao "seguir" não prende o sorteio: em 30 s segue para a mensagem', async () => {
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio()] })
    estado.seguirResponde = false
    s.iniciar()
    await relogio.avancarAsync(10 * S)
    expect(estado.mensagens).toHaveLength(0)
    await relogio.avancarAsync(PRAZO_PAGINA_MS)
    expect(estado.mensagens).toHaveLength(1)
  })

  it('RN-103 página que não responde ao "!sorteio" não recebe outro por cima (sem mensagem repetida)', async () => {
    const { estado, relogio, s } = sozinho({ sorteios: [sorteio()] })
    estado.chatResponde = false
    s.iniciar()
    await relogio.avancarAsync(CONFIRMAR_ATE_MS + PRAZO_PAGINA_MS + 30 * S)
    expect(estado.mensagens).toHaveLength(1)
    expect(estado.concluidos).toEqual(['nao_confirmou'])
  })
})
