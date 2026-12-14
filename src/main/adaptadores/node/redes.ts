import { appendFile } from 'node:fs'
import type { Grupo } from '@shared/tipos/dominio.ts'
import type { ProxyComSenha } from '@shared/util/proxy.ts'
import type { Log } from '../../nucleo/portas.ts'
import {
  enderecoDaPlaca,
  PonteProxy,
  type ResultadoTeste,
  resolverNaPlaca,
  type Saida,
} from './ponte-proxy.ts'

export type OpcoesRedes = {
  log: Log
  /** Senha do proxy do grupo (guardada pelo Windows, RN-190); null = sem senha guardada. */
  senha: (grupoId: string) => string | null
  /** RN-191: o proxy de um grupo parou ou voltou a responder. */
  aoMudarSaude: (grupoId: string, funcionando: boolean, erro: string) => void
  /** RN-193: SSID atual de uma placa Wi-Fi (undefined = não é Wi-Fi). */
  ssid?: (placa: string) => string | undefined
  /** Arquivo de texto com cada conexão que falhou (diagnóstico da rede; sem senhas nem endereços completos). */
  arquivoRegistro?: string
}

/** Uma conexão do grupo que não abriu. */
export type FalhaDeRede = { em: number; alvo: string; erro: string }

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
    const placa = g.rede.placa ?? null
    const wifi = placa ? (g.rede.wifi ?? null) : null
    if (!p) return { modo: 'direta', placa, wifi }
    const senha = p.temSenha ? (this.o.senha(g.id) ?? '') : ''
    // Sem a senha guardada (ex.: backup de outro PC) o proxy recusa: as contas ficam sem rede, nunca saem direto.
    if (p.temSenha && !senha)
      this.o.log.aviso('a senha do proxy do grupo não foi encontrada', { grupo: g.id })
    return {
      modo: 'proxy',
      proxy: { tipo: p.tipo, host: p.host, porta: p.porta, usuario: p.usuario, senha },
      placa,
      wifi,
    }
  }

  /** Cria (se preciso) a ponte do grupo e põe a saída dele. Devolve a porta. */
  async garantir(g: Grupo): Promise<number> {
    let ponte = this.pontes.get(g.id)
    if (!ponte) {
      let criando = this.iniciando.get(g.id)
      if (!criando) {
        criando = (async () => {
          const p = new PonteProxy(
            (ok, erro) => this.o.aoMudarSaude(g.id, ok, erro),
            this.placas,
            (alvo, erro) => this.registrarFalha(g.id, alvo, erro),
          )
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

  /** Conexões que falharam, no registro: cada alvo no máximo uma vez a cada 5 min (sem endereço completo). */
  private readonly falhasVistas = new Map<string, number>()
  private readonly recentes = new Map<string, FalhaDeRede[]>()

  /** As últimas conexões do grupo que não abriram (as mais novas primeiro). */
  falhas(grupoId: string): FalhaDeRede[] {
    return [...(this.recentes.get(grupoId) ?? [])].reverse()
  }

  private registrarFalha(grupoId: string, alvo: string, erro: string): void {
    const agora = Date.now()
    const lista = this.recentes.get(grupoId) ?? []
    lista.push({ em: agora, alvo, erro: erro.slice(0, 200) })
    if (lista.length > 30) lista.splice(0, lista.length - 30)
    this.recentes.set(grupoId, lista)
    if (this.o.arquivoRegistro)
      appendFile(
        this.o.arquivoRegistro,
        `${new Date(agora).toISOString()} grupo=${grupoId} alvo=${alvo} erro=${erro.replace(/\s+/g, ' ').slice(0, 200)}\n`,
        () => {},
      )
    const chave = `${grupoId}|${alvo}`
    if ((this.falhasVistas.get(chave) ?? 0) > agora - 300_000) return
    if (this.falhasVistas.size > 500) this.falhasVistas.clear()
    this.falhasVistas.set(chave, agora)
    this.o.log.aviso('a rede do grupo não conectou', { grupo: grupoId, alvo, erro })
  }

  private readonly placas = {
    endereco: enderecoDaPlaca,
    resolver: resolverNaPlaca,
    ssid: (placa: string) => this.o.ssid?.(placa),
  }

  /** RN-193: alguma rede Wi-Fi mudou: as pontes presas a uma placa fecham tudo e conferem de novo. */
  redeWifiMudou(): void {
    for (const p of this.pontes.values()) if (p.saidaAtual.placa) p.reiniciarConexoes()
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
  async testar(grupoId: string, proxy: ProxyComSenha | null, placa?: string | null): Promise<ResultadoTeste> {
    const ponte = this.pontes.get(grupoId) ?? new PonteProxy(undefined, this.placas)
    const atual = ponte.saidaAtual
    const p = placa === undefined ? (atual.placa ?? null) : placa
    const wifi = p ? (atual.placa === p ? (atual.wifi ?? null) : (this.o.ssid?.(p) ?? null)) : null
    return ponte.testar(
      proxy
        ? { modo: 'proxy', proxy, placa: p, wifi }
        : placa === undefined
          ? undefined
          : { modo: 'direta', placa: p, wifi },
    )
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
