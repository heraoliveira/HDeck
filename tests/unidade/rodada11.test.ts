import { describe, expect, it } from 'vitest'
import { migrarConfig } from '../../src/shared/config/esquema.ts'
import { montarMotor } from '../falsos/montar-motor.ts'

describe('pedidos de 2026-11-28 (lives, consumo, login)', () => {
  it('RN-080 link de live: reconhece, reaproveita a existente, religa a desligada e recusa o que não é live', () => {
    const m = montarMotor()
    const c = m.novaConta()
    expect(m.motor.abrirLinkDeLive(c.id, '   ').ok).toBe(false)
    const r1 = m.motor.abrirLinkDeLive(c.id, 'https://www.twitch.tv/canalx')
    expect(r1.ok).toBe(true)
    if (!r1.ok) return
    // Mesmo canal: a mesma live, sem duplicar.
    const r2 = m.motor.abrirLinkDeLive(c.id, 'https://www.twitch.tv/CanalX')
    expect(r2.ok && r2.valor.id).toBe(r1.valor.id)
    // Desligada: o link religa.
    m.motor.ligarLive(r1.valor.id, false)
    const r3 = m.motor.abrirLinkDeLive(c.id, 'https://www.twitch.tv/canalx')
    expect(r3.ok).toBe(true)
    expect(m.motor.snapshot().lives.find((l) => l.id === r1.valor.id)?.ligada).toBe(true)
    // Só o nome do canal, com a plataforma escolhida.
    const r4 = m.motor.abrirLinkDeLive(c.id, '@outrocanal', 'kick')
    expect(r4.ok && r4.valor.plataforma).toBe('kick')
    expect(m.motor.abrirLinkDeLive(c.id, 'nome com espaço', 'kick').ok).toBe(false)
  })

  it('RN-080 ligar/desligar tudo de uma plataforma; RN-081 login na plataforma só para conta que existe', () => {
    const m = montarMotor()
    const c = m.novaConta()
    m.motor.adicionarLive(c.id, 'twitch', 'a')
    m.motor.adicionarLive(c.id, 'twitch', 'b')
    m.motor.adicionarLive(c.id, 'kick', 'k')
    expect(m.motor.ligarLivesDaConta(c.id, 'twitch', false)).toBe(2)
    expect(m.motor.ligarLivesDaConta(c.id, 'twitch', false)).toBe(0)
    expect(
      m.motor
        .snapshot()
        .lives.filter((l) => l.ligada)
        .map((l) => l.canal),
    ).toEqual(['k'])
    expect(m.motor.ligarLivesDaConta(c.id, 'twitch', true)).toBe(2)
    expect(m.motor.entrarNaPlataforma('nao-existe', 'twitch')).toBe(false)
    expect(m.motor.entrarNaPlataforma(c.id, 'kick')).toBe(true)
    expect(m.lives.logins).toContain(`${c.id}:kick`)
    m.motor.recarregarLivesDaConta(c.id)
  })

  it('RN-045 detalhamento: cada grupo com as contas ligadas, interface, GPU e base; lives entram na conta e por live', () => {
    const m = montarMotor()
    const c = m.novaConta()
    m.motor.ligarGrupo(m.grupoId, true, true)
    m.relogio.avancar(5000)
    const l = m.motor.adicionarLive(c.id, 'twitch', 'canal')
    const pidConta = m.paginas.de(c.id).pid()!
    const pidLive = m.lives.abertas()[0]?.pid() ?? 999_001
    m.sistema.ms = [
      { pid: pidConta, ramMb: 100, cpuPct: 1 },
      { pid: pidLive, ramMb: 50, cpuPct: 0.5 },
      { pid: 1, ramMb: 30, cpuPct: 0.2, parte: 'interface' },
      { pid: 2, ramMb: 120, cpuPct: 2, parte: 'gpuContas' },
      { pid: 3, ramMb: 40, cpuPct: 0.1, parte: 'baseContas' },
      { pid: 4, ramMb: 10, cpuPct: 0 },
    ]
    const ev = m.motor.coletarMetricas()
    expect(l.ok).toBe(true)
    expect(ev.porConta[c.id]?.ramMb).toBe(150) // a live soma na conta
    if (l.ok) expect(ev.porLive?.[l.valor.id]?.ramMb).toBe(50)
    const chaves = ev.partes?.map((p) => p.chave)
    expect(chaves).toEqual([`grupo:${m.grupoId}`, 'interface', 'gpuContas', 'baseContas'])
    expect(ev.partes?.find((p) => p.chave === 'interface')?.ramMb).toBe(40) // sem parte = interface
  })

  it('RN-052 RN-111 migrações v4 → v5: foto de 1 s vira 5 s; escolha diferente fica', () => {
    expect(migrarConfig({ versao: 4, economia: { fotoACadaSeg: 1 } }).economia.fotoACadaSeg).toBe(5)
    expect(migrarConfig({ versao: 4, economia: { fotoACadaSeg: 10 } }).economia.fotoACadaSeg).toBe(10)
    expect(migrarConfig({ versao: 4 }).economia.fotoACadaSeg).toBe(5)
    const meu = migrarConfig({
      versao: 3,
      avisos: { tipos: { ping: { windows: true, som: true, selo: true, discord: true, telegram: true } } },
    })
    expect(meu.avisos.tipos.ping.windows).toBe(false)
  })
})
