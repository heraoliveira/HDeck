import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Log } from '../../nucleo/portas.ts'

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * RN-015: pastas de contas e grupos apagados. O navegador ainda as segura na hora de apagar, então elas
 * ficam anotadas e saem na próxima vez que o HDeck abre, antes de qualquer página. Só sai o que foi anotado:
 * nunca se deduz do banco o que sobra, porque um banco ilegível apagaria os logins de todas as contas.
 */
export class RestosApagados {
  private readonly arquivo: string

  constructor(
    private readonly pastaDados: string,
    private readonly log?: Log,
  ) {
    this.arquivo = join(pastaDados, 'apagar-ao-abrir.json')
  }

  /** A sessão das lives da conta. */
  conta(id: string): void {
    if (ID.test(id)) this.gravar([...this.ler(), `conta:${id}`])
  }

  /** O navegador do grupo, com e sem aceleração. */
  grupo(id: string): void {
    if (ID.test(id)) this.gravar([...this.ler(), `grupo:${id}`])
  }

  /** Apaga o que está anotado; o que não sair fica anotado para a próxima vez. */
  limpar(): void {
    const ficam = this.ler().filter((x) => {
      try {
        for (const p of this.pastas(x)) rmSync(p, { recursive: true, force: true, maxRetries: 3 })
        return false
      } catch (e) {
        this.log?.aviso('pasta de conta ou grupo apagado não saiu', { erro: String(e) })
        return true
      }
    })
    this.gravar(ficam)
  }

  private pastas(anotado: string): string[] {
    const [tipo, id = ''] = anotado.split(':')
    if (!ID.test(id)) return []
    if (tipo === 'conta') return [join(this.pastaDados, 'Partitions', `live-${id}`)]
    if (tipo !== 'grupo') return []
    return readdirSync(this.pastaDados)
      .filter((n) => n === `WebView2-g-${id}` || n === `WebView2-g-${id}-Aceleracao`)
      .map((n) => join(this.pastaDados, n))
  }

  private ler(): string[] {
    try {
      const v: unknown = JSON.parse(readFileSync(this.arquivo, 'utf8'))
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  private gravar(lista: string[]): void {
    if (lista.length > 0) writeFileSync(this.arquivo, JSON.stringify([...new Set(lista)]))
    else if (existsSync(this.arquivo)) rmSync(this.arquivo, { force: true })
  }
}
