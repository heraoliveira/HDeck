import { describe, expect, it } from 'vitest'
import { montarMotor } from '../falsos/montar-motor.ts'

/** Liga o grupo e deixa as contas abertas (cada uma num tique da fila). */
function ligar(m: ReturnType<typeof montarMotor>, grupoId: string, n: number) {
  const contas = Array.from({ length: n }, (_, i) => m.novaConta({ grupoId, nome: `C${i}` }))
  m.motor.ligarGrupo(grupoId, true, true)
  m.relogio.avancar(n * 3000 + 100)
  for (const c of contas) m.paginas.de(c.id)?.ev.carregou(c.url)
  return contas
}

const proxy = { tipo: 'socks5' as const, host: 'p.exemplo', porta: 1080, usuario: 'u', temSenha: true }
const saida = {
  ip: '1.2.3.4',
  pais: 'US',
  cidade: 'Nova York',
  fuso: 'America/New_York',
  operadora: 'AS1 Casa',
  rotativo: false,
  em: 1,
}

describe('RN-190 a RN-192 · rede e dispositivo dos grupos (núcleo)', () => {
  it('RN-192: cada grupo nasce com um dispositivo próprio, e a ponte dele é criada junto', () => {
    const m = montarMotor()
    const g2 = m.motor.criarGrupo('Outro')
    const [a, b] = m.motor.listarGrupos()
    expect(a!.dispositivo).toMatch(/^[0-9a-f]{32}$/)
    expect(b!.dispositivo).toMatch(/^[0-9a-f]{32}$/)
    expect(a!.dispositivo).not.toBe(b!.dispositivo)
    expect(m.redes.aplicadas.map((g) => g.id)).toContain(g2.id)
    expect(g2.rede).toEqual({ proxy: null, saida: null, placa: null, wifi: null })
  })

  it('RN-192: grupo sem dispositivo (backup antigo) ganha um ao abrir, e todos os grupos ganham a ponte', () => {
    const m = montarMotor()
    const g = m.motor.listarGrupos()[0]!
    m.armazem.salvarGrupo({ ...g, dispositivo: '' })
    m.motor.encerrar()
    m.redes.aplicadas.length = 0
    m.motor.iniciar()
    const depois = m.motor.grupo(g.id)!
    expect(depois.dispositivo).toMatch(/^[0-9a-f]{32}$/)
    expect(m.redes.aplicadas.map((x) => x.id)).toEqual([g.id])
  })

  it('RN-190: pôr o proxy guarda sem a senha, aplica na ponte e abre de novo as contas e lives do grupo', () => {
    const m = montarMotor()
    const [a, b] = ligar(m, m.grupoId, 2)
    m.motor.adicionarLive(a!.id, 'twitch', 'canal')
    const live = m.lives.abertas()[0]!
    const cargas = live.carregamentos.length
    m.redes.aplicadas.length = 0
    expect(m.motor.definirRedeGrupo(m.grupoId, proxy, saida)).toBe(true)
    expect(m.motor.grupo(m.grupoId)?.rede).toEqual({ proxy, saida, placa: null, wifi: null })
    expect(JSON.stringify(m.armazem.listarGrupos())).not.toContain('senha')
    expect(m.redes.aplicadas.map((g) => g.rede.proxy?.host)).toEqual(['p.exemplo'])
    expect(m.paginas.de(a!.id).renovacoes).toBe(1)
    expect(m.paginas.de(b!.id).renovacoes).toBe(1)
    expect(live.carregamentos.length).toBe(cargas + 1)
    // Tirar o proxy apaga a saída lida (o grupo volta para a internet do PC).
    m.motor.definirRedeGrupo(m.grupoId, null, saida)
    expect(m.motor.grupo(m.grupoId)?.rede).toEqual({ proxy: null, saida: null, placa: null, wifi: null })
    expect(m.motor.definirRedeGrupo('nao-existe', null, null)).toBe(false)
  })

  it('RN-190: a saída lida no teste é guardada no grupo', () => {
    const m = montarMotor()
    expect(m.motor.definirSaidaGrupo('nao-existe', saida)).toBe(false)
    m.motor.definirRedeGrupo(m.grupoId, proxy, null)
    expect(m.motor.definirSaidaGrupo(m.grupoId, saida)).toBe(true)
    expect(m.motor.grupo(m.grupoId)?.rede.saida).toEqual(saida)
  })

  it('RN-191: proxy sem resposta vira aviso (uma vez por grupo); a volta só vai para o registro', () => {
    const m = montarMotor()
    m.motor.avisoProxy(m.grupoId, false, 'recusou a conexão')
    m.motor.avisoProxy(m.grupoId, true, '')
    m.motor.avisoProxy('nao-existe', false, 'x')
    const avisos = m.motor.listarAvisos(10).filter((a) => a.tipo === 'proxy')
    expect(avisos).toHaveLength(1)
    expect(avisos[0]!.mensagem).toContain('recusou a conexão')
  })

  it('RN-191: conta que muda de grupo fecha no navegador do grupo antigo e abre no do grupo novo', () => {
    const m = montarMotor()
    const [a] = ligar(m, m.grupoId, 1)
    const g2 = m.motor.criarGrupo('Proxy')
    const antiga = m.paginas.de(a!.id)
    expect(m.motor.moverConta(a!.id, g2.id, 0)).toBe(true)
    expect(antiga.fechada).toBe(true)
    m.relogio.avancar(3100)
    const nova = m.paginas.de(a!.id)
    expect(nova).not.toBe(antiga)
    expect(nova.fechada).toBe(false)
    expect(nova.conta.grupoId).toBe(g2.id)
  })

  it('RN-191: conta desligada que muda para um grupo desligado continua desligada', () => {
    const m = montarMotor()
    const a = m.novaConta()
    const g2 = m.motor.criarGrupo('Parado')
    m.motor.ligarGrupo(g2.id, false)
    m.motor.moverConta(a.id, g2.id, 0)
    m.relogio.avancar(5000)
    expect(m.motor.idsLigadas()).toEqual([])
  })

  it('RN-130/RN-191: o ping de um jogo sai pela rede do grupo das contas dele', async () => {
    const m = montarMotor()
    ligar(m, m.grupoId, 1)
    m.relogio.avancar(5 * 60_000)
    await Promise.resolve()
    expect(m.http.rotas.length).toBeGreaterThan(0)
    expect(new Set(m.http.rotas)).toEqual(new Set([m.grupoId]))
  })

  it('RN-096/RN-191: o estado público do canal é consultado pela rede da conta da live', async () => {
    const m = montarMotor()
    const [a] = ligar(m, m.grupoId, 1)
    m.motor.adicionarLive(a!.id, 'twitch', 'canal')
    const p = m.lives.abertas()[0]!
    p.ev.carregou('https://www.twitch.tv/canal')
    await m.motor.lerLives()
    for (let i = 0; i < 12; i++) {
      m.relogio.avancar(30_000)
      await new Promise((r) => setTimeout(r, 0))
    }
    await m.motor.lerLives()
    expect(m.lives.consultasDaConta.length).toBeGreaterThan(0)
    expect(new Set(m.lives.consultasDaConta)).toEqual(new Set([a!.id]))
  })

  it('RN-055/RN-102: o PC não dorme com live aberta de conta desligada (lives continuam com o jogo desligado)', () => {
    const m = montarMotor()
    const [a] = ligar(m, m.grupoId, 1)
    m.motor.editarConta(a!.id, { livesSemJogo: true })
    m.motor.adicionarLive(a!.id, 'twitch', 'canal')
    expect(m.sistema.acordado).toBe(true)
    m.motor.desligarConta(a!.id)
    expect(m.motor.idsLigadas()).toEqual([])
    expect(m.lives.abertas()).toHaveLength(1)
    expect(m.sistema.acordado).toBe(true)
    // Sem a opção, a live fecha junto e o PC pode dormir.
    m.motor.editarConta(a!.id, { livesSemJogo: false })
    expect(m.lives.abertas()).toHaveLength(0)
    expect(m.sistema.acordado).toBe(false)
  })

  it('RN-193: escolher a placa (e a rede Wi-Fi dela) vale na hora; os grupos que já existiam ficam na rede padrão', () => {
    const m = montarMotor()
    const [a] = ligar(m, m.grupoId, 1)
    expect(m.motor.grupo(m.grupoId)?.rede.placa).toBeNull()
    m.motor.definirRedeGrupo(m.grupoId, null, null)
    m.motor.definirSaidaGrupo(m.grupoId, saida)
    const renovacoes = m.paginas.de(a!.id).renovacoes
    expect(m.motor.definirPlacaGrupo(m.grupoId, ' Wi-Fi ', 'Celular')).toBe(true)
    const r = m.motor.grupo(m.grupoId)!.rede
    expect(r).toMatchObject({ placa: 'Wi-Fi', wifi: 'Celular', saida: null })
    expect(m.redes.aplicadas.at(-1)?.rede.placa).toBe('Wi-Fi')
    expect(m.paginas.de(a!.id).renovacoes).toBe(renovacoes + 1)
    // Mesma placa e rede: a saída lida continua.
    m.motor.definirSaidaGrupo(m.grupoId, saida)
    m.motor.definirPlacaGrupo(m.grupoId, 'Wi-Fi', 'Celular')
    expect(m.motor.grupo(m.grupoId)!.rede.saida).toEqual(saida)
    // De volta ao padrão do PC: sem rede Wi-Fi presa.
    m.motor.definirPlacaGrupo(m.grupoId, null, 'Celular')
    expect(m.motor.grupo(m.grupoId)!.rede).toMatchObject({ placa: null, wifi: null })
    expect(m.motor.definirPlacaGrupo('nao-existe', null)).toBe(false)
  })

  it('RN-190: apagar o grupo fecha a ponte dele', async () => {
    const m = montarMotor()
    const g2 = m.motor.criarGrupo('Sai')
    await m.motor.apagarGrupo(g2.id)
    expect(m.redes.removidas).toEqual([g2.id])
  })
})
