import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ArmazemSqlite } from '../../src/main/adaptadores/node/armazem-sqlite.ts'
import { RestosApagados } from '../../src/main/adaptadores/node/restos.ts'

const A = '15905aba-912f-4661-a810-2e9106fa6b5b'
const B = '1967dc8c-2fa1-4bd1-b626-2ab689469695'
const pastas: string[] = []
const nova = () => {
  const p = mkdtempSync(join(tmpdir(), 'hdeck-restos-'))
  pastas.push(p)
  return p
}
afterEach(() => {
  for (const p of pastas.splice(0)) rmSync(p, { recursive: true, force: true })
})

describe('restos de contas e grupos apagados', () => {
  it('RN-015 só saem as pastas anotadas; as dos outros grupos e contas ficam', () => {
    const p = nova()
    const nomes = [`WebView2-g-${A}`, `WebView2-g-${A}-Aceleracao`, `WebView2-g-${B}`, 'WebView2']
    for (const n of [...nomes, `Partitions/live-${A}`, `Partitions/live-${B}`])
      mkdirSync(join(p, n, 'x'), { recursive: true })
    const r = new RestosApagados(p)
    r.limpar() // nada anotado: nada sai
    expect(nomes.every((n) => existsSync(join(p, n)))).toBe(true)
    r.grupo(A)
    r.conta(A)
    r.grupo('../..') // id que não é id não vira caminho
    new RestosApagados(p).limpar()
    expect(nomes.map((n) => existsSync(join(p, n)))).toEqual([false, false, true, true])
    expect(existsSync(join(p, `Partitions/live-${A}`))).toBe(false)
    expect(existsSync(join(p, `Partitions/live-${B}`))).toBe(true)
    expect(existsSync(join(p, 'apagar-ao-abrir.json'))).toBe(false)
  })

  it('RN-015 anotação estragada não apaga nada', () => {
    const p = nova()
    mkdirSync(join(p, `WebView2-g-${B}`))
    writeFileSync(join(p, 'apagar-ao-abrir.json'), '{quebrado')
    new RestosApagados(p).limpar()
    expect(existsSync(join(p, `WebView2-g-${B}`))).toBe(true)
  })

  it('RN-015 avisos, métricas e eventos de conta que não existe saem; os gerais ficam', () => {
    const arq = join(nova(), 'h.db')
    const a = new ArmazemSqlite(arq)
    const db = new DatabaseSync(arq)
    db.exec(`INSERT INTO avisos VALUES ('1','sumiu','t','m',1,0),('2',NULL,'t','m',1,0);
      INSERT INTO metricas VALUES ('sumiu',1,1,1,'ativa');
      INSERT INTO eventos_conta VALUES ('sumiu','t','m',1);`)
    a.apagarHistoricoOrfao()
    const n = (t: string) => (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n
    expect([n('avisos'), n('metricas'), n('eventos_conta')]).toEqual([1, 0, 0])
    db.close()
    a.fechar()
  })
})
