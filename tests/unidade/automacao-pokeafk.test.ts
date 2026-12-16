// @vitest-environment happy-dom
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { deveRodarAgora, diaLocal } from '../../src/main/nucleo/automacoes/agenda.ts'
import { lerPlacar, normalizarEstado, scriptLer } from '../../src/main/nucleo/automacoes/pagina-pokeafk.ts'
import {
  type DepsRotina,
  type ResultadoRotina,
  RotinaPokeAfk,
  resumir,
  type Tempos,
} from '../../src/main/nucleo/automacoes/rotina-pokeafk.ts'
import { automacaoPokeAfkSchema } from '../../src/shared/config/esquema.ts'
import { type OpcoesFalso, PokeAfkFalso, rodarNoDocumento } from '../falsos/pokeafk-falso.ts'

const TEMPOS: Tempos = { passo: 2, clique: 1, entrar: 2000, janela: 400, semAvanco: 600 }
const CONTAS = ['Hera', 'Hera Dois', 'Hera Três', 'Hera Quatro']
const SENHA = 'senha-de-teste-1'

let jogo: PokeAfkFalso | null = null
afterEach(() => jogo?.parar())

beforeAll(() => {
  // happy-dom não calcula layout: aqui, "visível" = no documento e fora de [hidden]/[inert].
  Element.prototype.getClientRects = function (this: Element) {
    return (this.isConnected && !this.closest('[hidden],[inert]') ? [{}] : []) as unknown as DOMRectList
  }
})

function montar(
  o: Partial<OpcoesFalso> = {},
  extra: Partial<DepsRotina> = {},
): { rotina: RotinaPokeAfk; jogo: PokeAfkFalso; etapas: string[]; recargas: number[] } {
  jogo?.parar()
  document.body.innerHTML = ''
  jogo = new PokeAfkFalso(document, {
    contas: CONTAS,
    senha: SENHA,
    rota: { Hera: 4, 'Hera Dois': 3, 'Hera Três': 3, 'Hera Quatro': 2 },
    ...o,
  })
  const etapas: string[] = []
  const recargas: number[] = []
  const j = jogo
  const deps: DepsRotina = {
    pagina: async () => ({
      executar: async <T>(codigo: string) => rodarNoDocumento<T>(codigo),
      // O teste simula o clique nativo no adaptador; em produção, o motor move o cursor real do Windows.
      clicarFisico: async (codigo: string) => {
        const texto = /const alvo = ("(?:\\\\.|[^"])*");/.exec(codigo)
        const seletor = /querySelectorAll\\(("(?:\\\\.|[^"])*")\\)/.exec(codigo)
        const alvo = texto ? JSON.parse(texto[1]!) as string : null
        const css = seletor ? JSON.parse(seletor[1]!) as string : null
        const elementos = [...document.querySelectorAll(css ?? 'button')]
        const el = elementos.find((e) =>
          !e.hasAttribute('disabled') &&
          e.getAttribute('aria-disabled') !== 'true' &&
          (alvo === null ? true : (e.textContent ?? '').replace(/\\\\s+/g, ' ').trim().toUpperCase() === alvo),
        )
        if (!el) return false
        ;(el as HTMLElement).click()
        return true
      },
    }),
    recarregar: async () => {
      recargas.push(Date.now())
      j.desenhar()
    },
    login: () => ({ usuario: 'hera@exemplo.com', senha: SENHA }),
    esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
    agora: () => Date.now(),
    etapa: (e) => etapas.push(e),
    parar: () => false,
    log: () => {},
    ...extra,
  }
  return { rotina: new RotinaPokeAfk(deps, 'Hera', TEMPOS), jogo: j, etapas, recargas }
}

describe('RN-195 · automação diária da PokeAFK', () => {
  it('RN-195: entra pelo site, faz a rota de Kanto até o fim e liga a caça "Mais segura" em todas as contas, e volta para a principal', async () => {
    const { rotina, jogo, etapas } = montar({ pedemSenha: ['Hera Três'] })
    const r = await rotina.rodar()
    expect(r.erro).toBeUndefined()
    expect(r.ok).toBe(true)
    expect(r.contas.map((c) => [c.conta, c.rota, c.treinadores, c.caca])).toEqual([
      ['Hera', 'feita', 4, 'ok'],
      ['Hera Dois', 'feita', 3, 'ok'],
      ['Hera Três', 'feita', 3, 'ok'],
      ['Hera Quatro', 'feita', 2, 'ok'],
    ])
    // Sempre o card "Mais segura" e, no fim, de volta à conta principal caçando.
    expect([...jogo.cacando.values()]).toEqual(['rota-29', 'rota-29', 'rota-29', 'rota-29'])
    expect(jogo.conta).toBe('Hera')
    expect(jogo.cacando.has('Hera')).toBe(true)
    // A conta que pediu senha na troca recebeu a do login salvo.
    expect(jogo.liberadas.has('Hera Três')).toBe(true)
    expect(etapas).toContain('Hera Dois: rota 3 de 3')
    expect(etapas.at(-1)).toBe('Concluída')
    expect(resumir(r)).toContain('Hera Quatro: rota 2, caçando')
  })

  it('RN-195: começa sempre na principal: "Continuar como" outra conta entra pela principal com o login salvo (e-mail)', async () => {
    const { rotina, jogo } = montar({
      inicio: { tela: 'continuar', conta: 'Hera Dois' },
      rota: {},
      emails: { Hera: 'hera@exemplo.com' },
    })
    const r = await rotina.rodar()
    expect(r.ok).toBe(true)
    expect(r.contas.map((c) => [c.conta, c.rota])).toEqual([
      ['Hera', 'nada'],
      ['Hera Dois', 'nada'],
      ['Hera Três', 'nada'],
      ['Hera Quatro', 'nada'],
    ])
    expect(jogo.log[0]).toBe('caça Hera rota-29')
    expect(resumir(r)).toContain('Hera: sem rota hoje, caçando')

    // Sem usuário salvo, entra pelo nome do treinador.
    const semUsuario = montar(
      { inicio: { tela: 'continuar', conta: 'Hera Dois' }, rota: {} },
      { login: () => ({ usuario: ' ', senha: SENHA }) },
    )
    expect((await semUsuario.rotina.rodar()).ok).toBe(true)
    expect(semUsuario.jogo.log[0]).toBe('caça Hera rota-29')
  })

  it('RN-195: já no jogo noutra conta, troca para a principal pelas contas vinculadas antes de começar', async () => {
    const { rotina, jogo } = montar({ inicio: { tela: 'jogo', conta: 'Hera Quatro' }, rota: { Hera: 1 } })
    const r = await rotina.rodar()
    expect(r.ok).toBe(true)
    expect(jogo.log[0]).toBe('troca Hera')
    expect(jogo.log[1]).toBe('rota Hera 1')
  })

  it('RN-195: rota curta que acaba antes da próxima leitura conta como feita', async () => {
    const { rotina, jogo } = montar({
      inicio: { tela: 'jogo', conta: 'Hera' },
      rota: { Hera: 1 },
      passoRota: 0,
    })
    const r = await rotina.rodar()
    expect(r.contas[0]).toMatchObject({ conta: 'Hera', rota: 'feita', treinadores: 1 })
    expect(jogo.log.filter((l) => l.startsWith('rota Hera'))).toHaveLength(1)
  })

  it('RN-195: card seguro com dois rótulos ("Mais XP" e "Mais segura") também é o escolhido', async () => {
    const { rotina, jogo } = montar({ inicio: { tela: 'jogo', conta: 'Hera' }, rota: {}, seguroComXp: true })
    await rotina.rodar()
    expect(jogo.cacando.get('Hera')).toBe('rota-29')
  })

  it('RN-195: rota que para sozinha é refeita (recarrega e tenta de novo); falhando 2 vezes, pula a conta e segue', async () => {
    const uma = montar({
      inicio: { tela: 'jogo', conta: 'Hera' },
      rotaPara: { conta: 'Hera Dois', noTreinador: 2, vezes: 1 },
    })
    const r1 = await uma.rotina.rodar()
    expect(r1.ok).toBe(true)
    expect(uma.recargas).toHaveLength(1)

    const duas = montar({
      inicio: { tela: 'jogo', conta: 'Hera' },
      rotaPara: { conta: 'Hera Dois', noTreinador: 2, vezes: 5 },
    })
    const r2 = await duas.rotina.rodar()
    expect(r2.ok).toBe(false)
    const dois = r2.contas.find((c) => c.conta === 'Hera Dois')!
    expect(dois.rota).toBe('falhou')
    expect(dois.erro).toContain('a rota parou')
    expect(r2.contas.find((c) => c.conta === 'Hera Três')?.rota).toBe('feita')
    expect(resumir(r2)).toMatch(/^Automação da PokeAFK com falhas\./)
  })

  it('RN-195: captcha no login, falta de login salvo e pedido de parar interrompem com o motivo', async () => {
    const cap = montar({ inicio: { tela: 'continuar', conta: 'Hera Dois' }, captcha: true })
    const r1 = await cap.rotina.rodar()
    expect(r1.erro).toContain('captcha')
    expect(resumir(r1)).toContain('não rodou')

    const sem = montar({ inicio: { tela: 'continuar', conta: 'Hera Dois' } }, { login: () => null })
    expect((await sem.rotina.rodar()).erro).toContain('sem login salvo')

    let pedidos = 0
    const parar = montar({}, { parar: () => ++pedidos > 3 })
    const r3: ResultadoRotina = await parar.rotina.rodar()
    expect(r3.erro).toBe('parada')
    expect(parar.etapas.at(-1)).toBe('Parada')

    const naoAbre = montar({}, { pagina: async () => null })
    expect((await naoAbre.rotina.rodar()).erro).toBe('a conta não abriu')
  })
})

describe('RN-195 · leitura da tela e agenda', () => {
  it('RN-195: o placar "X de N" é lido exato, inclusive com milhar e no fim da rota', () => {
    expect(lerPlacar('12 de 18', 'Em batalha MOÇA HALEY', false)).toEqual({
      atual: 12,
      total: 18,
      acabou: false,
      status: 'Em batalha MOÇA HALEY',
    })
    expect(lerPlacar('1.204 de 1.361', 'Correndo até CAMPISTA', false)?.total).toBe(1361)
    expect(lerPlacar('18 de 18', 'Rota concluída: 18 de 18 vencidos.', false)?.acabou).toBe(true)
    expect(lerPlacar('3 de 356', 'Rota automática parada.', false)?.acabou).toBe(true)
    expect(lerPlacar('', 'x', true)).toBeNull()
    expect(normalizarEstado(null)).toBeNull()
    expect(normalizarEstado({ tela: 'outra' })).toBeNull()
  })

  it('RN-195: o script de leitura reconhece a tela de "Jogar aqui" (jogo aberto em outro lugar)', () => {
    document.body.innerHTML = '<div class="eh"><button>JOGAR AQUI</button></div>'
    expect(normalizarEstado(rodarNoDocumento(scriptLer()))?.tela).toBe('outraSessao')
  })

  it('RN-195: a agenda roda uma vez por dia, a partir do horário escolhido (hora do PC)', () => {
    const cfg = automacaoPokeAfkSchema.parse({ ligada: true, horario: '01:30' })
    const antes = new Date(2026, 11, 16, 1, 29).getTime()
    const na = new Date(2026, 11, 16, 1, 30).getTime()
    const depois = new Date(2026, 11, 16, 23, 0).getTime()
    expect(deveRodarAgora(cfg, antes)).toBe(false)
    expect(deveRodarAgora(cfg, na)).toBe(true)
    expect(deveRodarAgora(cfg, depois)).toBe(true)
    expect(deveRodarAgora({ ...cfg, ultimoDia: diaLocal(na) }, depois)).toBe(false)
    expect(deveRodarAgora({ ...cfg, ligada: false }, na)).toBe(false)
    expect(diaLocal(na)).toBe('2026-12-16')
  })
})
