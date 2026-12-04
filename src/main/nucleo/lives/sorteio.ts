import type { EstadoLive, PlataformaLive } from '@shared/tipos/dominio.ts'
import type { Cancelar, Log, Relogio } from '../portas.ts'

/** Um sorteio que o jogo mostra no painel de eventos (RN-103). */
export type SorteioLido = {
  /** Posição do cartão no painel (para clicar nele). */
  indice: number
  plataforma: PlataformaLive
  /** Nome do canal como o jogo mostra (ex.: "RushBrr"). */
  nome: string
  /** O jogo já mostra "você está participando". */
  participando: boolean
  /** O sorteio é da própria conta (não se participa). */
  meu: boolean
}

/** Resultado de mandar uma mensagem no chat da live. */
export type ResultadoChat = 'enviado' | 'sem_chat' | 'nao_enviou' | 'sem_pagina'

/** Resultado de seguir o canal da live antes de escrever no chat. */
export type ResultadoSeguir = 'ja_segue' | 'seguiu' | 'nao_seguiu' | 'sem_botao' | 'sem_pagina'

/** A live usada para entrar no sorteio, e como ela estava antes (para deixar igual depois). */
export type LiveDoSorteio = { liveId: string; existia: boolean; ligadaAntes: boolean }

export type PortasSorteio = {
  /** Contas que entram sozinhas nos sorteios agora (jogo rodando e a opção ligada). */
  contas(): string[]
  /** Sorteios no painel de eventos do jogo; null = o jogo não tem sorteios ou a leitura falhou. */
  lerSorteios(contaId: string): Promise<SorteioLido[] | null>
  /** Clica no cartão do sorteio no jogo e devolve o link da live que ele abriu (null = não abriu). */
  linkDoCartao(contaId: string, s: SorteioLido): Promise<string | null>
  /** Liga (ou cria) a live do link na conta, sem abrir a janela de lives. */
  abrirLive(contaId: string, url: string): LiveDoSorteio | null
  estadoLive(liveId: string): EstadoLive
  enviarNoChat(liveId: string, texto: string): Promise<ResultadoChat>
  /** Segue o canal da live se ainda não segue (o chat só aceita mensagem de seguidor). */
  seguirCanal(liveId: string): Promise<ResultadoSeguir>
  /** Devolve a live ao que era: desliga se estava desligada; remove se foi criada para o sorteio. */
  devolverLive(live: LiveDoSorteio): void
  /** O sorteio entrou ou não deu certo (histórico e registro). */
  concluiu(contaId: string, nome: string, plataforma: PlataformaLive, ok: boolean, motivo: string): void
}

export const COMANDO_SORTEIO = '!sorteio'
/** De quanto em quanto tempo o painel de eventos é lido. */
export const LER_SORTEIOS_A_CADA_MS = 20_000
/** Espera pelo link que o clique no cartão abre; sem ele, o link sai do nome do canal. */
const ESPERA_LINK_MS = 6_000
/** Tempo para a live abrir e começar a tocar antes de mandar a mensagem. */
export const ESPERA_LIVE_MS = 90_000
const CONFERIR_LIVE_MS = 5_000
/** Depois de seguir, alguns segundos antes de escrever no chat (a plataforma libera o chat para o seguidor). */
export const ESPERA_APOS_SEGUIR_MS = 5_000
/** Depois da mensagem, o jogo leva de 30 s a 1 min para mostrar "você está participando". */
export const CONFIRMAR_ATE_MS = 180_000
const CONFIRMAR_A_CADA_MS = 15_000
/** Sem confirmação até aqui, manda a mensagem mais uma vez. */
const REENVIAR_APOS_MS = 90_000
/** Uma tentativa que não confirmou só se repete depois disto, no máximo 3 vezes por sorteio. */
export const REPETIR_APOS_MS = 10 * 60_000
export const TENTATIVAS_POR_SORTEIO = 3

/**
 * RN-103: o canal que o cartão mostra. Com um sorteio só, o jogo escreve a frase inteira ("Sorteio na live
 * de X", ou em inglês); com vários, só o nome. O nome do canal não tem espaço: vale a última palavra.
 */
export function canalDoCartao(texto: string): string {
  const m = /([A-Za-z0-9_-]+)\W*$/.exec(texto.trim())
  return m?.[1] ?? texto.trim()
}

/** Os sorteios lidos com o nome do canal limpo (a chave do sorteio não muda quando a frase do cartão muda). */
const limpar = (lidos: SorteioLido[] | null): SorteioLido[] | null =>
  lidos?.map((s) => ({ ...s, nome: canalDoCartao(s.nome) })) ?? null

const chave = (contaId: string, s: Pick<SorteioLido, 'plataforma' | 'nome'>) =>
  `${contaId}|${s.plataforma}|${s.nome.toLowerCase()}`

/**
 * RN-103: o link da live a partir do nome que o jogo mostra, quando o clique no cartão não abriu nada.
 * O nome em minúsculas, como o jogo escreve (o "_" fica: kick.com/aninha_gameplay_trynda existe e com "-" não;
 * uma live já salva com "-" é reaproveitada, porque na Kick os dois são o mesmo canal no HDeck).
 */
export function linkPeloNome(plataforma: PlataformaLive, nome: string): string | null {
  const n = nome.trim()
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(n)) return null
  return plataforma === 'kick'
    ? `https://kick.com/${n.toLowerCase()}`
    : `https://www.twitch.tv/${n.toLowerCase()}`
}

type Tentativa = { vezes: number; ultimaEm: number; emCurso: boolean }

/**
 * RN-103: entra sozinho nos sorteios das lives que o jogo anuncia, nas contas com a opção ligada.
 * Lê o painel de eventos, abre a live do sorteio escondida, manda "!sorteio" no chat, espera o jogo
 * confirmar a participação e deixa a live como estava (fecha se não estava aberta). Um sorteio por conta
 * de cada vez; cada sorteio é tentado no máximo 3 vezes.
 */
export class SorteiosAutomaticos {
  private timer: Cancelar | null = null
  private readonly tentativas = new Map<string, Tentativa>()
  private readonly ocupadas = new Set<string>()
  /** A live que cada sorteio em andamento está usando (para devolver também se o HDeck parar no meio). */
  private readonly livesEmUso = new Map<string, LiveDoSorteio>()
  private lendo = false
  private parado = false

  constructor(
    private readonly relogio: Relogio,
    private readonly p: PortasSorteio,
    private readonly log: Log,
  ) {}

  iniciar(): void {
    this.parado = false
    this.timer ??= this.relogio.aCada(LER_SORTEIOS_A_CADA_MS, () => void this.varrer())
  }

  parar(): void {
    this.parado = true
    this.timer?.()
    this.timer = null
    // Parado no meio de um sorteio, a espera em curso não volta: a live usada é devolvida agora, senão a
    // criada para o sorteio ficaria salva e ligada e abriria na próxima vez como uma live comum.
    for (const l of this.livesEmUso.values()) this.p.devolverLive(l)
    this.livesEmUso.clear()
  }

  /** Contas com um sorteio em andamento (diagnóstico e testes). */
  emAndamento(): string[] {
    return [...this.ocupadas]
  }

  async varrer(): Promise<void> {
    if (this.lendo || this.parado) return
    this.lendo = true
    try {
      for (const contaId of this.p.contas()) {
        if (this.ocupadas.has(contaId)) continue
        let lidos: SorteioLido[] | null = null
        try {
          lidos = limpar(await this.p.lerSorteios(contaId))
        } catch {
          lidos = null
        }
        if (!lidos) continue
        this.esquecerSumidos(contaId, lidos)
        const agora = this.relogio.agora()
        const alvo = lidos.find((s) => {
          if (s.participando || s.meu) return false
          const t = this.tentativas.get(chave(contaId, s))
          if (!t) return true
          return !t.emCurso && t.vezes < TENTATIVAS_POR_SORTEIO && agora - t.ultimaEm >= REPETIR_APOS_MS
        })
        if (alvo) void this.participar(contaId, alvo)
      }
    } finally {
      this.lendo = false
    }
  }

  /** O sorteio que sumiu do painel acabou: se outro com o mesmo canal aparecer, é novo. */
  private esquecerSumidos(contaId: string, lidos: SorteioLido[]): void {
    const vistos = new Set(lidos.map((s) => chave(contaId, s)))
    for (const [k, t] of this.tentativas)
      if (k.startsWith(`${contaId}|`) && !vistos.has(k) && !t.emCurso) this.tentativas.delete(k)
  }

  private esperar(ms: number): Promise<void> {
    return new Promise((r) => this.relogio.depois(ms, r))
  }

  async participar(contaId: string, s: SorteioLido): Promise<boolean> {
    const k = chave(contaId, s)
    const t = this.tentativas.get(k) ?? { vezes: 0, ultimaEm: 0, emCurso: false }
    t.vezes++
    t.ultimaEm = this.relogio.agora()
    t.emCurso = true
    this.tentativas.set(k, t)
    this.ocupadas.add(contaId)
    try {
      const r = await this.tentar(contaId, s, (l) => {
        this.livesEmUso.set(contaId, l)
      })
      this.p.concluiu(contaId, s.nome, s.plataforma, r === 'confirmado', r)
      if (r === 'confirmado') t.vezes = TENTATIVAS_POR_SORTEIO
      return r === 'confirmado'
    } catch (e) {
      this.log.aviso('sorteio da live falhou', { erro: String(e) })
      this.p.concluiu(contaId, s.nome, s.plataforma, false, 'erro')
      return false
    } finally {
      const usada = this.livesEmUso.get(contaId)
      this.livesEmUso.delete(contaId)
      if (usada) this.p.devolverLive(usada)
      t.emCurso = false
      t.ultimaEm = this.relogio.agora()
      this.ocupadas.delete(contaId)
    }
  }

  private async tentar(
    contaId: string,
    s: SorteioLido,
    guardar: (l: LiveDoSorteio) => void,
  ): Promise<'confirmado' | 'sem_link' | 'live_nao_abriu' | 'sem_chat' | 'nao_confirmou' | 'parado'> {
    const url =
      (await Promise.race([
        this.p.linkDoCartao(contaId, s).catch(() => null),
        this.esperar(ESPERA_LINK_MS).then(() => null),
      ])) ?? linkPeloNome(s.plataforma, s.nome)
    if (!url) return 'sem_link'
    const live = this.p.abrirLive(contaId, url)
    if (!live) return 'live_nao_abriu'
    guardar(live)
    // A live precisa estar tocando (página carregada, logada) para o chat existir.
    let espera = 0
    while (this.p.estadoLive(live.liveId) !== 'tocando') {
      if (!this.vale(contaId)) return 'parado'
      if (espera >= ESPERA_LIVE_MS) return 'live_nao_abriu'
      await this.esperar(CONFERIR_LIVE_MS)
      espera += CONFERIR_LIVE_MS
    }
    if (!this.vale(contaId)) return 'parado'
    // O chat só aceita mensagem de quem segue o canal: segue antes (se ainda não segue) e espera um pouco.
    const seguiu = await this.p.seguirCanal(live.liveId).catch((): ResultadoSeguir => 'nao_seguiu')
    if (seguiu !== 'ja_segue') this.log.info('seguir o canal do sorteio', { resultado: seguiu })
    if (seguiu === 'seguiu') {
      await this.esperar(ESPERA_APOS_SEGUIR_MS)
      if (!this.vale(contaId)) return 'parado'
    }
    let enviou = await this.enviar(live.liveId)
    if (enviou === 'sem_chat') return 'sem_chat'
    let passou = 0
    let reenviou = false
    while (passou < CONFIRMAR_ATE_MS) {
      await this.esperar(CONFIRMAR_A_CADA_MS)
      passou += CONFIRMAR_A_CADA_MS
      if (!this.vale(contaId)) return 'parado'
      const agora = limpar(await this.p.lerSorteios(contaId).catch(() => null))
      const este = agora?.find(
        (x) => x.plataforma === s.plataforma && chave(contaId, x) === chave(contaId, s),
      )
      if (este?.participando) return 'confirmado'
      // Sumiu do painel: o sorteio acabou.
      if (agora && !este) return 'nao_confirmou'
      if (!reenviou && (passou >= REENVIAR_APOS_MS || enviou !== 'enviado') && this.vale(contaId)) {
        reenviou = true
        enviou = await this.enviar(live.liveId)
      }
    }
    return 'nao_confirmou'
  }

  /** A tentativa só segue com a opção ainda ligada, a conta rodando e o HDeck aberto. */
  private vale(contaId: string): boolean {
    return !this.parado && this.p.contas().includes(contaId)
  }

  /** A página da live pode ainda estar montando o chat: tenta algumas vezes. */
  private async enviar(liveId: string): Promise<ResultadoChat> {
    let r: ResultadoChat = 'sem_pagina'
    for (let i = 0; i < 4; i++) {
      r = await this.p.enviarNoChat(liveId, COMANDO_SORTEIO).catch((): ResultadoChat => 'nao_enviou')
      this.log.info('mensagem do sorteio no chat', { tentativa: i + 1, resultado: r })
      if (r === 'enviado') return r
      await this.esperar(CONFERIR_LIVE_MS)
    }
    return r
  }
}
