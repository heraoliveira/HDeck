import { describe, expect, it } from 'vitest'
import {
  CANAL_A_CADA_MS,
  CANAL_CONFIRMAR_MS,
  CANAL_DEPOIS_DE_RECARREGAR_MS,
  ControleLives,
  classificarLeitura,
  ENCERRAR_SEM_AO_VIVO,
  LEITURA_LIMITE_MS,
} from '../../src/main/nucleo/lives/lives.ts'
import type { EstadoLidoLive } from '../../src/main/nucleo/portas.ts'
import { type Config, configPadrao } from '../../src/shared/config/esquema.ts'
import type { Live } from '../../src/shared/tipos/dominio.ts'
import { FabricaLivesFalsa } from '../falsos/paginas.ts'
import { esvaziarPromessas, RelogioFalso } from '../falsos/relogio.ts'

const MIN = 60_000
const H = 60 * MIN
const VIVO: EstadoLidoLive = { aoVivo: true, offline: false, pedeLogin: false, tocando: true }
const OFFLINE: EstadoLidoLive = { aoVivo: false, offline: true, pedeLogin: false, tocando: false }
const NADA: EstadoLidoLive = { aoVivo: false, offline: false, pedeLogin: false, tocando: false }
const LOGIN: EstadoLidoLive = { aoVivo: false, offline: false, pedeLogin: true, tocando: false }

const live = (id: string, p: Partial<Live> = {}): Live => ({
  id,
  contaId: 'c1',
  plataforma: 'twitch',
  canal: `canal${id}`,
  ligada: true,
  ordem: 0,
  ...p,
})

/** Controle com uma live "a" aberta, e atalhos para os cenários do ciclo de vida (RN-097). */
function montar(cfgLives: Partial<Config['lives']> = {}) {
  const r = new RelogioFalso()
  const base = configPadrao()
  const config = { ...base, lives: { ...base.lives, ...cfgLives } }
  const fab = new FabricaLivesFalsa()
  const avisos: string[] = []
  const registro: string[] = []
  const log = { info: () => {}, aviso: (m: string) => registro.push(m), erro: () => {} }
  const c = new ControleLives(
    r,
    () => config,
    fab,
    {
      encerrou: (l) => avisos.push(`encerrou:${l.id}`),
      voltou: (l) => avisos.push(`voltou:${l.id}`),
      pedeLogin: (l) => avisos.push(`login:${l.id}`),
      mudou: () => {},
    },
    log,
  )
  c.iniciar()
  let lives = [live('a')]
  let contas = new Set(['c1'])
  const sync = () => c.sincronizar(lives, contas)
  sync()
  const m = {
    r,
    config,
    fab,
    avisos,
    registro,
    c,
    sync,
    pagina: () => fab.ultimaDe('a')!,
    /** Muda uma opção das lives como as Configurações fazem (o motor chama sincronizar). */
    opcao<K extends keyof Config['lives']>(k: K, v: Config['lives'][K]) {
      config.lives[k] = v
      sync()
    },
    definirLives(l: Live[]) {
      lives = l
      sync()
    },
    definirContas(cs: string[]) {
      contas = new Set(cs)
      sync()
    },
    /** A live "a" é lida como encerrada. */
    async encerrar() {
      m.pagina().estadoLido = OFFLINE
      await c.ler('a')
    },
    /** Passa o tempo até a conferência abrir a página. */
    async conferir(estado: EstadoLidoLive, depoisDe = 2 * H) {
      r.avancar(depoisDe)
      const p = m.pagina()
      p.estadoLido = estado
      p.ev.carregou('x')
      r.avancar(20_000)
      await esvaziarPromessas()
      return p
    },
  }
  return m
}

describe('lives: estado lido (RN-096)', () => {
  it.each([
    [VIVO, 'ao_vivo'],
    [{ ...NADA, aoVivo: true }, 'ao_vivo'],
    [{ ...NADA, tocando: true }, 'ao_vivo'],
    [OFFLINE, 'offline_confirmado'],
    [{ ...OFFLINE, tocando: true }, 'offline_confirmado'], // vídeo recomendado na tela offline
    // Página do canal offline com vitrine de outros canais ao vivo: sem vídeo ao vivo tocando, é offline.
    [{ ...OFFLINE, aoVivo: true }, 'offline_confirmado'],
    [{ ...OFFLINE, aoVivo: true, tocando: true }, 'estado_desconhecido'], // sinais contraditórios
    // A live acabou e a Twitch/Kick foi para a página do canal tocando um vídeo gravado, sem marca de offline.
    [{ ...NADA, gravado: true }, 'offline_confirmado'],
    [{ ...NADA, gravado: true, aoVivo: true }, 'estado_desconhecido'],
    [{ ...NADA, gravado: true, tocando: true }, 'estado_desconhecido'],
    [NADA, 'estado_desconhecido'], // página ainda carregando ou seletor que mudou
    [LOGIN, 'pede_login'],
    [null, 'estado_desconhecido'],
  ] as const)('RN-096 %j é %s', (lido, esperado) => {
    expect(classificarLeitura(lido)).toBe(esperado)
  })

  it('RN-096 live que acabou e foi para a página do canal tocando um vídeo gravado é encerrada na primeira leitura', async () => {
    const m = montar()
    const p = m.pagina()
    p.ev.carregou('x')
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    p.estadoLido = { ...NADA, gravado: true }
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('encerrada')
    expect(m.avisos).toEqual(['encerrou:a'])
    expect(p.fechada).toBe(true)
  })

  it('RN-096 erro ao ler uma live tocando não a dá como encerrada; repetido vai para o registro', async () => {
    const m = montar()
    const p = m.pagina()
    p.ev.carregou('x')
    p.falhar = new Error('página não responde')
    await m.c.ler('a')
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    expect(p.fechada).toBe(false)
    expect(m.avisos).toEqual([])
    await m.c.ler('a')
    expect(m.registro).toEqual(['live sem estado conhecido'])
    p.falhar = null
    p.estadoLido = NADA
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    expect(p.fechada).toBe(false)
  })

  it('RN-096 live sem marca de offline e sem nenhum vídeo ao vivo tocando por 6 leituras (3 min) é dada como encerrada', async () => {
    const m = montar()
    const p = m.pagina()
    p.ev.carregou('x')
    await m.c.ler('a')
    p.estadoLido = NADA
    for (let i = 0; i < ENCERRAR_SEM_AO_VIVO - 1; i++) await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    expect(p.fechada).toBe(false)
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('encerrada')
    expect(m.avisos).toEqual(['encerrou:a'])
    expect(p.fechada).toBe(true)
    expect(m.registro).toContain('live sem sinal de ao vivo; dada como encerrada')
  })

  it('RN-096 canal offline que toca a live de outro canal (marca de offline e selo de ao vivo) é dado como encerrado em 3 min', async () => {
    const m = montar()
    const p = m.pagina()
    p.ev.carregou('x')
    p.estadoLido = { ...OFFLINE, aoVivo: true, tocando: true }
    for (let i = 0; i < ENCERRAR_SEM_AO_VIVO - 1; i++) await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('encerrada')
    expect(p.fechada).toBe(true)
  })

  it('RN-096 erro de leitura não conta como indício de offline', async () => {
    const m = montar()
    const p = m.pagina()
    p.ev.carregou('x')
    p.falhar = new Error('página não responde')
    for (let i = 0; i < ENCERRAR_SEM_AO_VIVO * 2; i++) await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    expect(p.fechada).toBe(false)
  })

  it('RN-096 vídeo ao vivo tocando sem marca de offline (sinais contraditórios) não encerra; a contagem recomeça', async () => {
    const m = montar()
    const p = m.pagina()
    p.ev.carregou('x')
    p.estadoLido = NADA
    for (let i = 0; i < ENCERRAR_SEM_AO_VIVO - 1; i++) await m.c.ler('a')
    p.estadoLido = { ...NADA, gravado: true, tocando: true }
    await m.c.ler('a')
    p.estadoLido = NADA
    for (let i = 0; i < ENCERRAR_SEM_AO_VIVO - 1; i++) await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    expect(p.fechada).toBe(false)
  })

  it('RN-096 na conferência, erro de leitura não é offline: tenta de novo e só então desiste sem avisar', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    m.r.avancar(2 * H)
    const p = m.pagina()
    p.falhar = new Error('timeout')
    p.ev.carregou('x')
    m.r.avancar(20_000)
    await esvaziarPromessas()
    expect(m.c.estado('a')).toBe('conferindo')
    expect(p.fechada).toBe(false)
    m.r.avancar(20_000)
    await esvaziarPromessas()
    expect(p.fechada).toBe(false)
    expect(p.leituras).toBe(2)
    m.r.avancar(20_000)
    await esvaziarPromessas()
    // 3 leituras sem resposta: fecha, registra e confere no próximo intervalo (sem novo "encerrou").
    expect(p.fechada).toBe(true)
    expect(m.c.estado('a')).toBe('encerrada')
    expect(m.avisos).toEqual(['encerrou:a'])
    expect(m.registro).toContain('conferência da live inconclusiva')
    expect(m.c.agendadas()).toBe(1)
  })

  it('RN-096 conferência que primeiro não responde e depois mostra ao vivo religa a live', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    const p = await m.conferir(NADA)
    expect(m.c.estado('a')).toBe('conferindo')
    p.estadoLido = VIVO
    m.r.avancar(20_000)
    await esvaziarPromessas()
    expect(m.c.estado('a')).toBe('tocando')
    expect(m.avisos).toEqual(['encerrou:a', 'voltou:a'])
    expect(m.c.agendadas()).toBe(0)
  })

  it('RN-096 página que nem carrega na conferência conta como leitura inconclusiva', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    m.r.avancar(2 * H)
    const p = m.pagina()
    p.estadoLido = NADA
    m.r.avancar(60_000)
    await esvaziarPromessas()
    expect(p.leituras).toBe(1)
    expect(m.c.estado('a')).toBe('conferindo')
  })

  it('RN-091 RN-096 a plataforma pede login durante a conferência: avisa e deixa a página para o login', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    const p = await m.conferir(LOGIN)
    expect(m.c.estado('a')).toBe('pede_login')
    expect(p.fechada).toBe(false)
    expect(m.avisos).toEqual(['encerrou:a', 'login:a'])
    expect(m.c.agendadas()).toBe(0)
  })
})

describe('lives: temporizadores e opções (RN-097)', () => {
  it('RN-097 desligar "Ligar de novo" durante a espera cancela a conferência', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    expect(m.c.agendadas()).toBe(1)
    m.r.avancar(1 * H)
    m.opcao('religar', false)
    expect(m.c.agendadas()).toBe(0)
    m.r.avancar(24 * H)
    expect(m.fab.criadas).toHaveLength(1)
    expect(m.c.estado('a')).toBe('encerrada')
  })

  it('RN-097 ligar "Ligar de novo" com a live já encerrada agenda a partir de quando encerrou', async () => {
    const m = montar({ religar: false, religarACadaMin: 60 })
    await m.encerrar()
    m.r.avancar(30 * MIN)
    expect(m.c.agendadas()).toBe(0)
    m.opcao('religar', true)
    expect(m.c.agendadas()).toBe(1)
    m.r.avancar(30 * MIN - 1000)
    expect(m.fab.criadas).toHaveLength(1)
    m.r.avancar(1000)
    expect(m.fab.criadas).toHaveLength(2)
    expect(m.c.estado('a')).toBe('conferindo')
  })

  it('RN-097 ligar "Ligar de novo" muito depois do encerramento confere na hora', async () => {
    const m = montar({ religar: false })
    await m.encerrar()
    m.r.avancar(5 * H)
    m.opcao('religar', true)
    m.r.avancar(0)
    expect(m.c.estado('a')).toBe('conferindo')
  })

  it('RN-097 diminuir o intervalo durante a espera reagenda (2 h → 30 min)', async () => {
    const m = montar({ religar: true, religarACadaMin: 120 })
    await m.encerrar()
    m.r.avancar(20 * MIN)
    m.opcao('religarACadaMin', 30)
    expect(m.c.agendadas()).toBe(1)
    m.r.avancar(10 * MIN - 1000)
    expect(m.fab.criadas).toHaveLength(1)
    m.r.avancar(1000)
    expect(m.fab.criadas).toHaveLength(2)
    // A espera antiga de 2 h não abre outra conferência por fora.
    const p = m.pagina()
    p.estadoLido = OFFLINE
    p.ev.carregou('x')
    m.r.avancar(20_000)
    await esvaziarPromessas()
    expect(m.c.estado('a')).toBe('encerrada')
    m.r.avancar(30 * MIN - 1000)
    expect(m.fab.criadas).toHaveLength(2)
    m.r.avancar(1000)
    expect(m.fab.criadas).toHaveLength(3)
  })

  it('RN-097 aumentar o intervalo durante a espera adia a conferência (30 min → 2 h)', async () => {
    const m = montar({ religar: true, religarACadaMin: 30 })
    await m.encerrar()
    m.r.avancar(20 * MIN)
    m.opcao('religarACadaMin', 120)
    m.r.avancar(H)
    expect(m.fab.criadas).toHaveLength(1)
    m.r.avancar(40 * MIN)
    expect(m.fab.criadas).toHaveLength(2)
  })

  it('RN-097 sincronizar várias vezes não duplica temporizadores', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    for (let i = 0; i < 5; i++) m.sync()
    m.opcao('economico', false)
    expect(m.c.agendadas()).toBe(1)
    expect(m.r.pendentes()).toBe(2) // a conferência e a leitura periódica
    m.r.avancar(2 * H)
    expect(m.fab.criadas).toHaveLength(2)
  })

  const desligamentos: [string, (m: ReturnType<typeof montar>) => void, string][] = [
    ['desligar a live', (m) => m.definirLives([live('a', { ligada: false })]), 'desligada'],
    ['remover a live', (m) => m.definirLives([]), 'desligada'],
    ['desligar a conta (ou o grupo dela)', (m) => m.definirContas([]), 'desligada'],
    ['desligar o sistema de lives', (m) => m.opcao('ligadas', false), 'desligada'],
    ['trocar o canal da live', (m) => m.definirLives([live('a', { canal: 'outro' })]), 'abrindo'],
    ['sair do HDeck', (m) => m.c.parar(), 'desligada'],
  ]

  it.each(desligamentos)('RN-092 RN-097 %s durante a espera cancela a conferência', async (_n, acao, fim) => {
    const m = montar({ religar: true })
    await m.encerrar()
    const antes = m.fab.criadas.length
    acao(m)
    m.r.avancar(24 * H)
    expect(m.c.estado('a')).toBe(fim)
    // Nenhuma conferência abriu página (trocar o canal abre a live nova, não uma conferência).
    expect(m.fab.criadas.length - antes).toBe(fim === 'abrindo' ? 1 : 0)
    if (fim === 'abrindo') expect(m.pagina().carregamentos[0]!.url).toContain('/outro')
  })

  it.each(desligamentos)(
    'RN-092 RN-097 %s durante a conferência fecha a página e nada a reabre',
    async (_n, acao, fim) => {
      const m = montar({ religar: true })
      await m.encerrar()
      m.r.avancar(2 * H)
      const p = m.pagina()
      p.segurar = true
      p.ev.carregou('x')
      m.r.avancar(20_000) // leitura da conferência em andamento
      acao(m)
      expect(p.fechada).toBe(true)
      p.estadoLido = VIVO
      p.soltar()
      await esvaziarPromessas()
      // A resposta atrasada não religa nada nem avisa.
      expect(m.avisos).toEqual(['encerrou:a'])
      expect(m.c.estado('a')).toBe(fim)
      const criadas = m.fab.criadas.length
      m.r.avancar(24 * H)
      expect(m.fab.criadas.length).toBe(criadas)
    },
  )

  it('RN-097 desligar "Ligar de novo" durante a conferência fecha a página e não reagenda', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    m.r.avancar(2 * H)
    const p = m.pagina()
    expect(m.c.estado('a')).toBe('conferindo')
    m.opcao('religar', false)
    expect(p.fechada).toBe(true)
    expect(m.c.estado('a')).toBe('encerrada')
    expect(m.c.agendadas()).toBe(0)
    p.ev.carregou('x') // evento atrasado da página fechada
    m.r.avancar(24 * H)
    expect(m.fab.criadas).toHaveLength(2)
  })

  it('RN-088 RN-097 ligar "Desligar a live que encerrar" com uma encerrada aberta fecha o player na hora', async () => {
    const m = montar({ desligarEncerrada: false, religar: true })
    await m.encerrar()
    const p = m.pagina()
    expect(p.fechada).toBe(false)
    expect(m.c.estado('a')).toBe('encerrada')
    // Com o player aberto, a leitura periódica já confere: nada agendado.
    expect(m.c.agendadas()).toBe(0)
    m.opcao('desligarEncerrada', true)
    expect(p.fechada).toBe(true)
    expect(m.c.agendadas()).toBe(1)
    expect(m.c.abertasDaConta('c1')).toBe(0)
  })

  it('RN-088 RN-089 com o player mantido aberto, a live que volta avisa "voltou"', async () => {
    const m = montar({ desligarEncerrada: false })
    await m.encerrar()
    await m.encerrar()
    expect(m.avisos).toEqual(['encerrou:a'])
    m.pagina().estadoLido = VIVO
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    expect(m.avisos).toEqual(['encerrou:a', 'voltou:a'])
  })

  it('RN-097 leituras simultâneas da mesma live viram uma só', async () => {
    const m = montar()
    const p = m.pagina()
    p.segurar = true
    const a = m.c.ler('a')
    const b = m.c.lerTodas()
    p.estadoLido = OFFLINE
    p.soltar()
    await Promise.all([a, b])
    expect(p.leituras).toBe(1)
    expect(m.avisos).toEqual(['encerrou:a'])
  })

  it('RN-097 resposta atrasada de uma live desligada não muda a live religada depois', async () => {
    const m = montar()
    const p1 = m.pagina()
    p1.segurar = true
    const leitura = m.c.ler('a')
    m.definirLives([live('a', { ligada: false })])
    m.definirLives([live('a')])
    const p2 = m.pagina()
    expect(p2).not.toBe(p1)
    p1.estadoLido = OFFLINE
    p1.soltar()
    await leitura
    expect(m.c.estado('a')).toBe('abrindo')
    expect(p2.fechada).toBe(false)
    expect(m.avisos).toEqual([])
  })

  it('RN-097 eventos de uma página já fechada (carregou, morreu, raid) são ignorados', async () => {
    const m = montar()
    const p = m.pagina()
    m.definirLives([live('a', { ligada: false })])
    p.ev.carregou('x')
    p.ev.morreu()
    p.ev.navegou('https://www.twitch.tv/outro')
    p.ev.qualidade?.({ situacao: 'confirmada', escolhida: '160p30', disponiveis: ['160p30'] })
    expect(p.carregamentos).toHaveLength(1)
    expect(m.c.estado('a')).toBe('desligada')
    expect(m.c.qualidades()).toEqual({})
  })

  it('RN-092 sair do HDeck com conferência e leitura pendentes não deixa nada agendado', async () => {
    const m = montar({ religar: true })
    await m.encerrar()
    m.c.parar()
    expect(m.r.pendentes()).toBe(0)
    expect(m.fab.abertas()).toEqual([])
  })
})

describe('lives: qualidade vigente nas recargas (RN-085, RN-093)', () => {
  it('RN-085 RN-093 recuperação, raid e login recarregam com a qualidade vigente, não a da abertura', () => {
    const m = montar()
    const p = m.pagina()
    expect(p.carregamentos[0]!.qualidade).toBe('minima')
    m.opcao('qualidade', '360p')
    p.ev.morreu()
    expect(p.carregamentos.at(-1)!.qualidade).toBe('360p')
    m.opcao('qualidade', 'auto')
    p.ev.navegou('https://www.twitch.tv/outro')
    expect(p.carregamentos.at(-1)!.qualidade).toBe('auto')
    m.opcao('qualidade', 'minima')
    m.c.recarregarDaConta('c1')
    expect(p.carregamentos.at(-1)!.qualidade).toBe('minima')
  })

  it('RN-093 a conferência abre com a qualidade vigente', async () => {
    const m = montar({ religar: true, qualidade: '160p' })
    await m.encerrar()
    m.opcao('qualidade', 'minima')
    m.r.avancar(2 * H)
    expect(m.pagina().carregamentos[0]!.qualidade).toBe('minima')
  })

  it('RN-093 a qualidade que o player confirmou fica disponível enquanto a página existe', () => {
    const m = montar()
    const p = m.pagina()
    expect(m.c.qualidades()).toEqual({})
    p.ev.qualidade?.({ situacao: 'confirmada', escolhida: '360p30', disponiveis: ['360p30', '720p60'] })
    expect(m.c.qualidades().a).toEqual({
      situacao: 'confirmada',
      escolhida: '360p30',
      disponiveis: ['360p30', '720p60'],
    })
    m.definirLives([])
    expect(m.c.qualidades()).toEqual({})
  })
})

describe('lives: página parada no "ao vivo" depois que a live acabou (RN-096)', () => {
  /** O tempo passa (as leituras de 30 s rodam sozinhas) e as respostas chegam. */
  async function passar(m: ReturnType<typeof montar>, ms: number) {
    m.r.avancar(ms)
    await esvaziarPromessas()
    await m.c.ler('a')
  }

  /** Live "a" tocando, com a página ainda mostrando ao vivo (o layout que ficou de quando estava no ar). */
  async function tocandoParada() {
    const m = montar()
    const p = m.pagina()
    p.ev.carregou('x')
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('tocando')
    return { m, p }
  }

  it('RN-096 canal offline na página pública duas vezes seguidas recarrega a página da live, que então encerra', async () => {
    const { m, p } = await tocandoParada()
    m.fab.estadoCanal = 'offline'
    await m.c.ler('a') // ainda não é hora de consultar
    expect(m.fab.consultasCanal).toEqual([])
    await passar(m, CANAL_A_CADA_MS)
    expect(m.fab.consultasCanal).toEqual(['twitch:canala'])
    expect(p.carregamentos).toHaveLength(1) // uma vez só não basta
    await passar(m, CANAL_CONFIRMAR_MS)
    expect(m.fab.consultasCanal).toHaveLength(2)
    expect(p.carregamentos).toHaveLength(2) // recarregou o canal
    expect(m.registro).toContain(
      'canal offline, mas a página da live segue como ao vivo; recarregando a live',
    )
    expect(m.c.estado('a')).toBe('tocando') // a consulta sozinha não encerra
    expect(m.avisos).toEqual([])
    // A página nova mostra a tela do canal offline tocando o vídeo gravado: encerra pela leitura normal.
    p.estadoLido = { ...OFFLINE, gravado: true }
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('encerrada')
    expect(m.avisos).toEqual(['encerrou:a'])
  })

  it('RN-096 canal ao vivo ou consulta sem resposta não mexe na live; a próxima consulta é em 5 min', async () => {
    const { m, p } = await tocandoParada()
    for (const e of ['ao_vivo', null, 'offline', 'ao_vivo', 'offline', null] as const) {
      m.fab.estadoCanal = e
      await passar(m, CANAL_A_CADA_MS)
    }
    expect(m.fab.consultasCanal).toHaveLength(6)
    expect(p.carregamentos).toHaveLength(1) // offline nunca duas vezes seguidas
    expect(m.c.estado('a')).toBe('tocando')
  })

  it('RN-096 página que continua ao vivo depois de recarregar não entra em ciclo de recargas: próxima consulta em 1 h', async () => {
    const { m, p } = await tocandoParada()
    m.fab.estadoCanal = 'offline'
    await passar(m, CANAL_A_CADA_MS)
    await passar(m, CANAL_CONFIRMAR_MS)
    expect(p.carregamentos).toHaveLength(2)
    const consultas = m.fab.consultasCanal.length
    for (let i = 0; i < 10; i++) {
      await passar(m, CANAL_A_CADA_MS)
    }
    expect(m.fab.consultasCanal).toHaveLength(consultas)
    expect(p.carregamentos).toHaveLength(2)
    expect(m.c.estado('a')).toBe('tocando')
    await passar(m, CANAL_DEPOIS_DE_RECARREGAR_MS)
    expect(m.fab.consultasCanal).toHaveLength(consultas + 1)
  })

  it('RN-096 leitura que não responde em 20 s é falha de leitura e não prende as próximas leituras', async () => {
    const { m, p } = await tocandoParada()
    p.segurar = true
    const presa = m.c.ler('a')
    m.r.avancar(LEITURA_LIMITE_MS)
    await presa
    expect(m.c.estado('a')).toBe('tocando')
    // A próxima leitura acontece (antes, a leitura presa deixava a live "tocando" para sempre).
    p.segurar = false
    p.estadoLido = { ...OFFLINE, gravado: true }
    await m.c.ler('a')
    expect(m.c.estado('a')).toBe('encerrada')
  })

  it('RN-096 a página que não responde também é recarregada quando o canal está offline', async () => {
    const { m, p } = await tocandoParada()
    m.fab.estadoCanal = 'offline'
    p.falhar = new Error('a página não respondeu')
    await passar(m, CANAL_A_CADA_MS)
    await passar(m, CANAL_CONFIRMAR_MS)
    expect(p.carregamentos).toHaveLength(2)
  })
})
