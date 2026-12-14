import type { Grupo } from '@shared/tipos/dominio.ts'
import type { ProxyComSenha } from '@shared/util/proxy.ts'
import type { Log } from '../../nucleo/portas.ts'
import { PonteProxy, type ResultadoTeste, type Saida } from './ponte-proxy.ts'

export type OpcoesRedes = {
  log: Log
  /** Senha do proxy do grupo (guardada pelo Windows, RN-190); null = sem senha guardada. */
  senha: (grupoId: string) => string | null
  /** RN-191: o proxy de um grupo parou ou voltou a responder. */
  aoMudarSaude: (grupoId: string, funcionando: boolean, erro: string) => void
}

/**
 * RN-190/RN-191: uma ponte de rede por grupo. A porta da ponte de um grupo não muda enquanto o HDeck está
 * aberto (o navegador do grupo foi aberto apontando para ela); trocar o proxy só troca a saída da ponte.
 */
export class RedesDosGrupos {
  private readonly pontes = new Map<string, PonteProxy>()
  private readonly iniciando = new Map<string, Promise<PonteProxy>>()

  constructor(private readonly o: OpcoesRedes) {}

  /** Saída do grupo: o proxy dele com a senha guardada, ou direta. */
  saidaDe(g: Grupo): Saida {
    const p = g.rede.proxy
    if (!p) return { modo: 'direta' }
    const senha = p.temSenha ? (this.o.senha(g.id) ?? '') : ''
    // Sem a senha guardada (ex.: backup de outro PC) o proxy recusa: as contas ficam sem rede, nunca saem direto.
    if (p.temSenha && !senha)
      this.o.log.aviso('a senha do proxy do grupo não foi encontrada', { grupo: g.id })
    return { modo: 'proxy', proxy: { tipo: p.tipo, host: p.host, porta: p.porta, usuario: p.usuario, senha } }
  }

  /** Cria (se preciso) a ponte do grupo e põe a saída dele. Devolve a porta. */
  async garantir(g: Grupo): Promise<number> {
    let ponte = this.pontes.get(g.id)
    if (!ponte) {
      let criando = this.iniciando.get(g.id)
      if (!criando) {
        criando = (async () => {
          const p = new PonteProxy((ok, erro) => this.o.aoMudarSaude(g.id, ok, erro))
          await p.iniciar()
          this.pontes.set(g.id, p)
          return p
        })().finally(() => this.iniciando.delete(g.id))
        this.iniciando.set(g.id, criando)
      }
      ponte = await criando
    }
    const saida = this.saidaDe(g)
    if (!mesmaSaida(ponte, saida)) ponte.definirSaida(saida)
    return ponte.porta
  }

  /** Para o núcleo (síncrono): a ponte acompanha o grupo; erros só vão para o registro. */
  aplicar(g: Grupo): void {
    void this.garantir(g).catch((e: unknown) =>
      this.o.log.erro('a ponte de rede do grupo não abriu', { grupo: g.id, erro: String(e) }),
    )
  }

  porta(grupoId: string): number | null {
    return this.pontes.get(grupoId)?.porta || null
  }

  remover(grupoId: string): void {
    const p = this.pontes.get(grupoId)
    this.pontes.delete(grupoId)
    void p?.parar()
  }

  /** RN-190: testa um proxy (antes de salvar) ou a saída atual do grupo. */
  async testar(grupoId: string, proxy: ProxyComSenha | null): Promise<ResultadoTeste> {
    const ponte = this.pontes.get(grupoId) ?? new PonteProxy()
    return ponte.testar(proxy ? { modo: 'proxy', proxy } : undefined)
  }

  async pararTodas(): Promise<void> {
    await Promise.all([...this.pontes.values()].map((p) => p.parar()))
    this.pontes.clear()
  }
}

/** Mesma saída de antes: não fecha as conexões abertas à toa. */
function mesmaSaida(p: PonteProxy, s: Saida): boolean {
  return JSON.stringify(p.saidaAtual) === JSON.stringify(s)
}
