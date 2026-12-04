import { describe, expect, it, vi } from 'vitest'
import { moverNaLista, posicaoAoSoltar } from '../../src/renderer/estado/arrastar.ts'
import { montarMotor } from '../falsos/montar-motor.ts'
import { logMudo } from '../falsos/paginas.ts'

const ret = (x = 0) => ({ x, y: 0, largura: 400, altura: 300 })

/** Liga o grupo inteiro com `n` contas e espera todas abrirem. */
function ligarGrupo(m: ReturnType<typeof montarMotor>, n: number) {
  const contas = Array.from({ length: n }, (_, i) => m.novaConta({ nome: `C${i}` }))
  m.motor.ligarGrupo(m.grupoId, true, true)
  m.relogio.avancar(n * 3000)
  return contas
}

/** Fecha e abre o app de novo com o mesmo armazém. */
function reabrir(m: ReturnType<typeof montarMotor>) {
  m.motor.encerrar()
  m.motor.iniciar()
  m.relogio.avancar(30_000)
}

describe('pedidos de 2026-12-01 (Alt+Tab, aceleração, reabrir, ordem)', () => {
  it('RN-033 reabrir o app liga só as contas que estavam ligadas, não o grupo todo', async () => {
    const m = montarMotor()
    const [a, b, c] = ligarGrupo(m, 3)
    await m.motor.lote([b!.id, c!.id], 'desligar')
    expect(m.motor.idsLigadas()).toEqual([a!.id])
    reabrir(m)
    expect(m.motor.idsLigadas()).toEqual([a!.id])
    expect(m.motor.listarGrupos()[0]!.ligado).toBe(true)
    // Ligar a conta de novo também é lembrado.
    await m.motor.lote([c!.id], 'ligar', { confirmado: true })
    m.relogio.avancar(3000)
    reabrir(m)
    expect(m.motor.idsLigadas().sort()).toEqual([a!.id, c!.id].sort())
  })

  it('RN-033 contas sem registro (de antes da regra) seguem o grupo; "todos" liga tudo; conta na fila conta como ligada', () => {
    const m = montarMotor()
    const [a, b] = ligarGrupo(m, 2)
    m.armazem.ligadas.clear()
    reabrir(m)
    expect(m.motor.idsLigadas().sort()).toEqual([a!.id, b!.id].sort())
    m.motor.desligarConta(b!.id)
    m.motor.alterarConfig('geral.restaurarAoAbrir', 'todos')
    reabrir(m)
    expect(m.motor.idsLigadas().sort()).toEqual([a!.id, b!.id].sort())
    // Fechou com a conta ainda esperando a vez de abrir (RN-032): volta ligada.
    m.motor.alterarConfig('geral.restaurarAoAbrir', 'ligados')
    m.motor.ligarGrupo(m.grupoId, false)
    m.motor.ligarGrupo(m.grupoId, true, true)
    m.relogio.avancar(0)
    expect(m.motor.pendentesDeLigar()).toHaveLength(1)
    reabrir(m)
    expect(m.motor.idsLigadas()).toHaveLength(2)
  })

  it('RN-033 depois de um erro (RN-070) também volta só com as contas que estavam ligadas', async () => {
    const m = montarMotor({ config: {} })
    const [a, b] = ligarGrupo(m, 2)
    await m.motor.lote([a!.id], 'desligar')
    m.motor.alterarConfig('geral.restaurarAoAbrir', 'nenhum')
    m.motor.encerrar()
    m.motor.iniciar({ reaberto: true })
    m.relogio.avancar(10_000)
    expect(m.motor.idsLigadas()).toEqual([b!.id])
  })

  it('RN-177 Alt+Tab: o teclado vai para a conta ativa ao vivo daquela janela; foto, diálogo ou outra janela não', () => {
    const m = montarMotor()
    const [a, b] = ligarGrupo(m, 2)
    m.motor.definirEspacos('principal', [
      { contaId: a!.id, retangulo: ret(0), tipo: 'conta' },
      { contaId: b!.id, retangulo: ret(400), tipo: 'conta' },
    ])
    m.motor.ativar(a!.id)
    expect(m.motor.contaParaTeclado('principal')).toBe(a!.id)
    expect(m.motor.contaParaTeclado('grupo:outro')).toBeNull()
    // Com diálogo aberto as contas viram foto (RN-044): o teclado fica na interface.
    m.motor.definirDialogo(true)
    expect(m.motor.contaParaTeclado('principal')).toBeNull()
    m.motor.definirDialogo(false)
    // Conta solta: a janela dela é só a conta.
    m.motor.soltar(b!.id)
    m.motor.definirEspacos(`solta:${b!.id}`, [{ contaId: b!.id, retangulo: ret(), tipo: 'conta' }])
    expect(m.motor.contaParaTeclado(`solta:${b!.id}`)).toBe(b!.id)
    expect(m.motor.contaParaTeclado('solta:nao-existe')).toBeNull()
    m.motor.desligarConta(a!.id)
    expect(m.motor.contaParaTeclado('principal')).toBeNull()
  })

  it('RN-020 aceleração por hardware: conta nova vem desligada; editar liga e é guardado', () => {
    const m = montarMotor()
    const c = m.novaConta()
    expect(c.aceleracaoHardware).toBe(false)
    expect(m.motor.editarConta(c.id, { aceleracaoHardware: true })).toBe(true)
    expect(m.armazem.contas.get(c.id)?.aceleracaoHardware).toBe(true)
    // Duplicar leva a configuração (RN-016).
    expect(m.motor.duplicar(c.id)?.aceleracaoHardware).toBe(true)
  })

  it('RN-020 RN-021 trocar a aceleração de uma conta já aberta vale ao reiniciar, só nela, e fica guardada', () => {
    const m = montarMotor()
    const [a, b] = ligarGrupo(m, 2)
    const estado = (id: string) => m.motor.snapshot().estados[id]!
    expect(estado(a!.id).aceleracaoPendente).toBe(false)
    expect(m.motor.editarConta(a!.id, { aceleracaoHardware: true })).toBe(true)
    // A conta continua aberta no navegador sem GPU até reiniciar; a outra conta não muda.
    expect(estado(a!.id).aceleracaoPendente).toBe(true)
    expect(m.paginas.paginas.get(a!.id)?.conta.aceleracaoHardware).toBe(false)
    expect(m.armazem.contas.get(b!.id)?.aceleracaoHardware).toBe(false)
    expect(estado(b!.id).aceleracaoPendente).toBe(false)
    // Desligar e ligar de novo na mesma execução não troca (o perfil já foi usado agora).
    m.motor.desligarConta(a!.id)
    m.motor.ligarConta(a!.id)
    m.relogio.avancar(3000)
    expect(estado(a!.id).aceleracaoPendente).toBe(true)
    // Voltar à opção com que abriu tira o aviso.
    m.motor.editarConta(a!.id, { aceleracaoHardware: false })
    expect(estado(a!.id).aceleracaoPendente).toBe(false)
    m.motor.editarConta(a!.id, { aceleracaoHardware: true })
    reabrir(m)
    // Ao reiniciar, a página abre com a aceleração escolhida; a escolha persistiu; o aviso some.
    expect(m.armazem.contas.get(a!.id)?.aceleracaoHardware).toBe(true)
    expect(m.paginas.paginas.get(a!.id)?.conta.aceleracaoHardware).toBe(true)
    expect(m.paginas.paginas.get(b!.id)?.conta.aceleracaoHardware).toBe(false)
    expect(estado(a!.id).aceleracaoPendente).toBe(false)
  })

  it('RN-020 conta que ainda não abriu nesta execução já abre com a aceleração nova', () => {
    const m = montarMotor()
    const c = m.novaConta()
    m.motor.editarConta(c.id, { aceleracaoHardware: true })
    expect(m.motor.snapshot().estados[c.id]!.aceleracaoPendente).toBe(false)
    m.motor.ligarConta(c.id)
    m.relogio.avancar(3000)
    expect(m.paginas.paginas.get(c.id)?.conta.aceleracaoHardware).toBe(true)
  })

  it('RN-036 arrastar dentro do grupo muda a ordem sem pedir confirmação', () => {
    const m = montarMotor()
    const [a, b, c] = ligarGrupo(m, 3)
    // Na barra lateral: soltar a C antes da A (posição 0); a B depois da C (posição 3 da lista com ela).
    const lista = () => m.motor.snapshot().contas.filter((x) => x.grupoId === m.grupoId)
    expect(m.motor.moverConta(c!.id, m.grupoId, posicaoAoSoltar(lista(), c!.id, 0))).toBe(true)
    expect(lista().map((x) => x.id)).toEqual([c!.id, a!.id, b!.id])
    m.motor.moverConta(c!.id, m.grupoId, posicaoAoSoltar(lista(), c!.id, 3))
    expect(lista().map((x) => x.id)).toEqual([a!.id, b!.id, c!.id])
    // A ordem fica guardada e as contas continuam ligadas.
    expect(m.armazem.contas.get(c!.id)?.ordem).toBe(2)
    expect(m.motor.idsLigadas()).toHaveLength(3)
  })

  it('RN-036 posição ao soltar e ordem dos grupos', () => {
    const l = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(posicaoAoSoltar(l, 'a', 0)).toBe(0)
    expect(posicaoAoSoltar(l, 'a', 2)).toBe(1)
    expect(posicaoAoSoltar(l, 'a', 3)).toBe(2)
    expect(posicaoAoSoltar(l, 'c', 0)).toBe(0)
    expect(posicaoAoSoltar(l, 'c', 9999)).toBe(2)
    expect(posicaoAoSoltar(l, 'x', 9999)).toBe(3)
    expect(posicaoAoSoltar(l, 'x', -1)).toBe(0)
    expect(moverNaLista(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a'])
    expect(moverNaLista(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(moverNaLista(['a', 'b', 'c'], 'b', 'b')).toEqual(['a', 'b', 'c'])
    expect(moverNaLista(['a', 'b'], 'x', 'a')).toEqual(['a', 'b'])
  })
})

describe('pedidos de 2026-12-03 (lives sem o jogo)', () => {
  it('RN-102 lives continuam com o jogo desligado: desligada por padrão; ligada mantém e reabre as lives da conta', () => {
    const m = montarMotor()
    const [a, b] = ligarGrupo(m, 2)
    m.motor.adicionarLive(a!.id, 'twitch', 'canala')
    m.motor.adicionarLive(b!.id, 'kick', 'canalb')
    expect(m.lives.abertas()).toHaveLength(2)
    expect(m.motor.conta(a!.id)?.livesSemJogo).toBe(false)
    // Padrão: desligar o jogo fecha as lives dele.
    m.motor.desligarConta(b!.id)
    expect(m.lives.abertas().map((p) => p.live.canal)).toEqual(['canala'])
    // Ligada: desligar o jogo não fecha as lives.
    m.motor.editarConta(a!.id, { livesSemJogo: true })
    m.motor.desligarConta(a!.id)
    expect(m.motor.idsLigadas()).toEqual([])
    expect(m.lives.abertas().map((p) => p.live.canal)).toEqual(['canala'])
    // Ligar a opção numa conta desligada abre as lives dela; desligar fecha.
    m.motor.editarConta(b!.id, { livesSemJogo: true })
    expect(
      m.lives
        .abertas()
        .map((p) => p.live.canal)
        .sort(),
    ).toEqual(['canala', 'canalb'])
    m.motor.editarConta(b!.id, { livesSemJogo: false })
    expect(m.lives.abertas().map((p) => p.live.canal)).toEqual(['canala'])
    // Ao abrir o HDeck, as lives da conta com a opção abrem mesmo com o jogo desligado.
    reabrir(m)
    expect(m.motor.idsLigadas()).toEqual([])
    expect(m.lives.abertas().map((p) => p.live.canal)).toEqual(['canala'])
    // "Lives nas contas" desligado continua fechando tudo (RN-082).
    m.motor.alterarConfig('lives.ligadas', false)
    expect(m.lives.abertas()).toHaveLength(0)
  })
})

describe('consumo das contas (RN-045)', () => {
  it('RN-045 conta ligada sem consumo medido vai para o registro, no máximo a cada 10 min', () => {
    const aviso = vi.spyOn(logMudo, 'aviso')
    try {
      const m = montarMotor()
      for (const c of ligarGrupo(m, 2)) m.paginas.de(c.id).ev.carregou(c.url)
      m.sistema.ms = []
      const vezes = () => aviso.mock.calls.filter(([t]) => t === 'contas ligadas sem consumo medido').length
      m.relogio.avancar(60_000)
      m.motor.coletarMetricas()
      expect(vezes()).toBe(1)
      m.relogio.avancar(60_000)
      m.motor.coletarMetricas()
      expect(vezes()).toBe(1)
    } finally {
      aviso.mockRestore()
    }
  })
})
