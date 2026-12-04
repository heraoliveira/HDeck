import { describe, expect, it } from 'vitest'
import {
  CONFIRMAR_ATE_MS,
  canalDoCartao,
  ESPERA_APOS_SEGUIR_MS,
  linkPeloNome,
  REPETIR_APOS_MS,
  type SorteioLido,
} from '../../src/main/nucleo/lives/sorteio.ts'
import { montarMotor } from '../falsos/montar-motor.ts'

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
