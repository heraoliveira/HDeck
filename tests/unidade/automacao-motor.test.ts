// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { diaLocal } from '../../src/main/nucleo/automacoes/agenda.ts'
import { type Config, configPadrao } from '../../src/shared/config/esquema.ts'
import { montarMotor } from '../falsos/montar-motor.ts'
import { clicarNoPonto, layoutFalso, PokeAfkFalso, rodarNoDocumento } from '../falsos/pokeafk-falso.ts'

const SENHA = 'senha-de-teste-1'
let jogo: PokeAfkFalso | null = null
afterEach(() => jogo?.parar())
beforeAll(layoutFalso)

function preparar(config?: Partial<Config>) {
  const m = montarMotor(config ? { config } : {})
  const conta = m.novaConta({ nome: 'Hera' })
  m.cofre.logins.set(conta.id, { usuario: 'hera@exemplo.com', senha: SENHA, seletores: null })
  jogo?.parar()
  document.body.innerHTML = ''
  jogo = new PokeAfkFalso(document, {
    contas: ['Hera', 'Hera Dois'],
    senha: SENHA,
    rota: { Hera: 2 },
    inicio: { tela: 'jogo', conta: 'Hera' },
  })
  return { ...m, conta, jogo }
}

/** A página falsa da conta roda os scripts da automação no documento do jogo falso. */
function ligarJogo(m: ReturnType<typeof preparar>) {
  m.motor.ligarConta(m.conta.id)
  ligarPagina(m)
}

function ligarPagina(m: ReturnType<typeof preparar>) {
  const p = m.paginas.de(m.conta.id)
  p.executor = (codigo) => rodarNoDocumento(codigo)
  p.mouse = (codigo) => clicarNoPonto(codigo)
}

/** Faz o relógio falso andar até a automação acabar. */
async function ate(m: ReturnType<typeof preparar>, fim: () => boolean, limite = 4000): Promise<void> {
  for (let i = 0; i < limite && !fim(); i++) {
    await m.relogio.avancarAsync(500, 500)
    await new Promise((r) => setTimeout(r, 1))
  }
}

describe('RN-195 · automações no HDeck', () => {
  it('RN-195: "Executar agora" roda a rotina, mostra a etapa enquanto roda, guarda o resumo e avisa no fim', async () => {
    const m = preparar()
    ligarJogo(m)
    const rodando = m.motor.executarAutomacao(m.conta.id)
    expect(m.motor.estadoAutomacoes()[m.conta.id]?.etapa).toBeTruthy()
    expect(await m.motor.executarAutomacao(m.conta.id)).toBe(false)
    await ate(m, () => !m.motor.estadoAutomacoes()[m.conta.id])
    expect(await rodando).toBe(true)
    const a = m.motor.automacaoDe(m.conta.id)
    expect(a.ultimo?.ok).toBe(true)
    expect(a.ultimo?.resumo).toContain('Hera: rota 2, caçando')
    expect(a.ultimo?.resumo).toContain('Hera Dois: sem rota hoje, caçando')
    expect(m.armazem.avisos.some((x) => x.tipo === 'automacao' && x.contaId === m.conta.id)).toBe(true)
    expect(m.jogo.conta).toBe('Hera')
  })

  it('RN-195: "Parar" interrompe; conta inexistente não roda; cofre trancado conta como sem login', async () => {
    const m = preparar()
    ligarJogo(m)
    const rodando = m.motor.executarAutomacao(m.conta.id)
    m.motor.pararAutomacao(m.conta.id)
    m.motor.pararAutomacao('nenhuma')
    await ate(m, () => !m.motor.estadoAutomacoes()[m.conta.id])
    await rodando
    expect(m.motor.automacaoDe(m.conta.id).ultimo).toMatchObject({ ok: false })
    expect(m.motor.automacaoDe(m.conta.id).ultimo?.resumo).toContain('parada')
    expect(await m.motor.executarAutomacao('nenhuma')).toBe(false)

    const t = preparar()
    t.jogo.tela = 'continuar'
    t.jogo.conta = 'Hera Dois'
    t.jogo.desenhar()
    t.cofre.trancar()
    ligarJogo(t)
    const r = t.motor.executarAutomacao(t.conta.id)
    await ate(t, () => !t.motor.estadoAutomacoes()[t.conta.id])
    await r
    expect(t.motor.automacaoDe(t.conta.id).ultimo?.resumo).toContain('sem login salvo')
  })

  it('RN-195: com o painel aberto por cima, o primeiro clique fecha o painel e mostra a conta; depois não toma a tela de quem está usando o PC', async () => {
    const m = preparar()
    ligarJogo(m)
    const ret = { x: 0, y: 0, largura: 800, altura: 600 }
    m.motor.definirEspacos('principal', [{ contaId: m.conta.id, retangulo: ret, tipo: 'conta' }])
    m.motor.definirDialogo(true)
    const pagina = m.paginas.de(m.conta.id)
    let emUso = 0
    pagina.mouse = (codigo, forcar) => {
      if (m.motor.snapshot().dialogoAberto) return forcar ? 'oculta' : 'semFoco'
      if (!forcar && emUso++ < 3) return 'semFoco'
      return clicarNoPonto(codigo)
    }
    const rodando = m.motor.executarAutomacao(m.conta.id)
    await ate(m, () => m.mostradas.length > 0)
    expect(m.mostradas).toEqual(['principal'])
    expect(m.eventos).toContainEqual({ evento: 'comando', dados: { cmd: 'mostrarContas' } })
    m.motor.definirDialogo(false) // o que a interface faz ao receber o comando
    await ate(m, () => !m.motor.estadoAutomacoes()[m.conta.id])
    await rodando
    expect(m.motor.automacaoDe(m.conta.id).ultimo?.ok).toBe(true)
    expect(emUso).toBeGreaterThan(3)
    expect(m.mostradas).toHaveLength(1)
    expect(pagina.cliques.at(-1)?.forcar).toBe(false)
  })

  it('RN-195: conta em janela própria: é essa janela que vem para a frente; conta desligada no meio encerra com o motivo', async () => {
    const m = preparar()
    ligarJogo(m)
    m.motor.soltar(m.conta.id)
    const pagina = m.paginas.de(m.conta.id)
    pagina.mouse = (codigo) => (m.mostradas.length === 0 ? 'oculta' : clicarNoPonto(codigo))
    const rodando = m.motor.executarAutomacao(m.conta.id)
    await ate(m, () => m.mostradas.length > 0)
    expect(m.mostradas).toEqual([`solta:${m.conta.id}`])
    m.motor.desligarConta(m.conta.id)
    await ate(m, () => !m.motor.estadoAutomacoes()[m.conta.id])
    await rodando
    expect(m.motor.automacaoDe(m.conta.id).ultimo?.ok).toBe(false)
  })

  it('RN-195: se o HDeck nunca pode ficar na frente, a automação falha com o motivo em vez de esperar para sempre', async () => {
    const m = preparar()
    ligarJogo(m)
    m.paginas.de(m.conta.id).mouse = () => 'semFoco'
    const rodando = m.motor.executarAutomacao(m.conta.id)
    await ate(m, () => !m.motor.estadoAutomacoes()[m.conta.id], 20_000)
    await rodando
    expect(m.motor.automacaoDe(m.conta.id).ultimo?.resumo).toContain('primeiro plano')
  })

  it('RN-195: agenda: horário que já passou hoje começa amanhã; no horário, roda sozinha uma vez por dia', async () => {
    const m = preparar()
    const agora = new Date(m.relogio.agora())
    const hh = (h: number, min: number) => `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
    const passou = hh(agora.getHours(), Math.max(0, agora.getMinutes() - 1))
    const r1 = m.motor.definirAutomacao(m.conta.id, { ligada: true, horario: passou })
    expect(r1.ok && r1.valor.ultimoDia).toBe(diaLocal(m.relogio.agora()))
    expect(m.motor.definirAutomacao(m.conta.id, { horario: '25:00' }).ok).toBe(false)
    expect(m.motor.definirAutomacao('nenhuma', { ligada: true }).ok).toBe(false)
    expect(m.motor.definirAutomacao(m.conta.id, { principal: 'Hera' }).ok).toBe(true)

    // Horário de daqui a 2 minutos, ainda não rodou hoje: roda quando chegar.
    const daqui = new Date(m.relogio.agora() + 2 * 60_000)
    m.motor.alterarConfig('automacoes', {
      [m.conta.id]: {
        pokeafk: {
          ...m.motor.automacaoDe(m.conta.id),
          horario: hh(daqui.getHours(), daqui.getMinutes()),
          ultimoDia: '',
        },
      },
    })
    ligarJogo(m)
    await m.relogio.avancarAsync(60_000)
    expect(m.motor.estadoAutomacoes()[m.conta.id]).toBeUndefined()
    await m.relogio.avancarAsync(90_000)
    expect(m.motor.estadoAutomacoes()[m.conta.id]).toBeDefined()
    expect(m.motor.automacaoDe(m.conta.id).ultimoDia).toBe(diaLocal(m.relogio.agora()))
    await ate(m, () => !m.motor.estadoAutomacoes()[m.conta.id])
    expect(m.motor.automacaoDe(m.conta.id).ultimo?.ok).toBe(true)
  })

  it('RN-195: a conta desligada é ligada pela automação; a config guarda as automações por conta', async () => {
    const m = preparar({ automacoes: {} } as Partial<Config>)
    expect(configPadrao().automacoes).toEqual({})
    const rodando = m.motor.executarAutomacao(m.conta.id)
    await m.relogio.avancarAsync(10)
    ligarPagina(m)
    await ate(m, () => !m.motor.estadoAutomacoes()[m.conta.id])
    expect(await rodando).toBe(true)
    expect(m.motor.automacaoDe(m.conta.id).ultimo?.ok).toBe(true)
  })
})
