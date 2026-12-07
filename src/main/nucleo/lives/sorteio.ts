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
  /** Segundos que faltam na contagem regressiva do cartão (null/ausente = o jogo não mostra). */
  restante?: number | null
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
  /** Sorteios no painel de eventos do jogo; null = o jogo não tem sorteios, o painel ainda não apareceu ou a leitura falhou. */
  lerSorteios(contaId: string): Promise<SorteioLido[] | null>
  /**
   * Clica no cartão do sorteio no jogo e devolve o link da live que ele abriu (null = não abriu).
   * Com o sinal cancelado, desiste na hora (devolve null) e um link que chegar depois é descartado.
   */
  linkDoCartao(contaId: string, s: SorteioLido, sinal: AbortSignal): Promise<string | null>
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
/**
 * RN-103: de quanto em quanto tempo o painel de eventos é lido à procura de sorteios novos (5 min). A primeira
 * leitura é na hora em que a conta passa a valer (opção ligada, jogo carregado, HDeck aberto). Um sorteio que
 * aparece e some entre duas leituras (dura menos de 5 min) pode passar sem ser visto: limitação aceita pela dona.
 */
export const PROCURAR_SORTEIOS_A_CADA_MS = 5 * 60_000
/** Painel ainda não apareceu (jogo carregando) ou a leitura falhou: tenta de novo antes, no máximo 4 vezes. */
export const RELER_SEM_PAINEL_MS = 30_000
const RELEITURAS_SEM_PAINEL = 4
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
 * Folga para comparar o fim de um sorteio entre duas leituras (a contagem do cartão é lida com atraso de
 * alguns segundos): um fim que passou disto do anterior é de um sorteio novo do mesmo canal.
 */
const FOLGA_FIM_MS = 60_000
/** Uma página de live que não responde não prende o sorteio da conta (seguir, mandar a mensagem). */
export const PRAZO_PAGINA_MS = 30_000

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

/** Quando a contagem do cartão acaba, pelo que falta agora (null = o jogo não mostra a contagem). */
const fimDo = (s: SorteioLido, agora: number): number | null =>
  typeof s.restante === 'number' ? agora + s.restante * 1000 : null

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

/**
 * Um sorteio já tentado (chave: conta, plataforma e canal). `fim` = quando a contagem do cartão acaba (estimado
 * na leitura); `confirmado` = o jogo mostrou "você está participando". Com eles, um sorteio novo do mesmo canal
 * que começa logo depois do anterior (sem o cartão sumir entre duas procuras) não passa por "já feito".
 */
type Tentativa = {
  vezes: number
  ultimaEm: number
  emCurso: boolean
  fim: number | null
  confirmado: boolean
}

/** A procura de sorteios novos de uma conta: um temporizador e uma leitura por vez. */
type Agenda = { timer: Cancelar | null; lendo: boolean; semPainel: number }

/** Uma participação em andamento: cancelável, e a live usada é devolvida uma vez só. */
type Participacao = { ctrl: AbortController; live: LiveDoSorteio | null; devolvida: boolean; t: Tentativa }

/** A espera foi cancelada (opção desligada, conta parou, HDeck fechando). */
class Cancelado extends Error {}

/**
 * RN-103: entra sozinho nos sorteios das lives que o jogo anuncia, nas contas com a opção ligada.
 * Procura sorteios novos no painel de eventos na hora em que a conta passa a valer e depois a cada 5 min;
 * achou um, abre a live do sorteio escondida, manda "!sorteio" no chat, acompanha o painel até o jogo
 * confirmar a participação (a cada 15 s) e deixa a live como estava (fecha se não estava aberta). Um sorteio
 * por conta de cada vez; cada sorteio é tentado no máximo 3 vezes. Desligar a opção (ou a conta parar, ou o
 * HDeck fechar) cancela na hora a participação em curso: nenhuma mensagem sai depois disso, a live volta ao
 * que era uma vez só, e nenhum temporizador fica pendente.
 */
export class SorteiosAutomaticos {
  private readonly agendas = new Map<string, Agenda>()
  private readonly tentativas = new Map<string, Tentativa>()
  private readonly participacoes = new Map<string, Participacao>()
  private parado = true

  constructor(
    private readonly relogio: Relogio,
    private readonly p: PortasSorteio,
    private readonly log: Log,
  ) {}

  iniciar(): void {
    this.parado = false
    this.sincronizar()
  }

  parar(): void {
    this.parado = true
    for (const id of [...this.agendas.keys()]) this.desligarConta(id)
    // Participações de conta que já tinha saído da agenda (ex.: desligando agora) também param.
    for (const id of [...this.participacoes.keys()]) this.cancelarParticipacao(id)
  }

  /**
   * Confere quais contas valem agora (o motor chama a cada mudança de estado). A que passou a valer é lida
   * na hora; a que deixou de valer perde o temporizador e a participação em curso é cancelada.
   */
  sincronizar(): void {
    if (this.parado) return
    const valem = new Set(this.p.contas())
    for (const id of valem)
      if (!this.agendas.has(id)) {
        this.agendas.set(id, { timer: null, lendo: false, semPainel: 0 })
        this.agendar(id, 0)
      }
    for (const id of [...this.agendas.keys()]) if (!valem.has(id)) this.desligarConta(id)
  }

  /** Contas com um sorteio em andamento (diagnóstico e testes). */
  emAndamento(): string[] {
    return [...this.participacoes.keys()]
  }

  /** Contas com a procura agendada (diagnóstico e testes). */
  agendadas(): string[] {
    return [...this.agendas].filter(([, a]) => a.timer !== null).map(([id]) => id)
  }

  /** Lê agora o painel de todas as contas que valem (testes e diagnóstico; o normal é a agenda). */
  async varrer(): Promise<void> {
    if (this.parado) return
    this.sincronizar()
    await Promise.all([...this.agendas.keys()].map((id) => this.procurar(id)))
  }

  private desligarConta(id: string): void {
    const a = this.agendas.get(id)
    a?.timer?.()
    this.agendas.delete(id)
    this.cancelarParticipacao(id)
  }

  private agendar(id: string, ms: number): void {
    const a = this.agendas.get(id)
    if (!a) return
    a.timer?.()
    a.timer = this.relogio.depois(ms, () => {
      a.timer = null
      void this.procurar(id)
    })
  }

  /** Uma leitura do painel de uma conta; a próxima só é agendada quando esta termina (nada se acumula). */
  private async procurar(contaId: string): Promise<void> {
    const a = this.agendas.get(contaId)
    if (!a || a.lendo) return
    // Com um sorteio em andamento, quem lê o painel é o acompanhamento dele; a procura volta quando ele acabar.
    if (this.participacoes.has(contaId)) {
      a.timer?.()
      a.timer = null
      return
    }
    a.timer?.()
    a.timer = null
    a.lendo = true
    const inicio = this.relogio.agora()
    // A próxima procura conta do começo desta: o intervalo fica em 5 min mesmo com a leitura demorando.
    const daqui = (ms: number) => Math.max(0, ms - (this.relogio.agora() - inicio))
    let lidos: SorteioLido[] | null = null
    try {
      lidos = limpar(await this.p.lerSorteios(contaId))
    } catch {
      lidos = null
    } finally {
      a.lendo = false
    }
    if (this.agendas.get(contaId) !== a) return // a conta deixou de valer durante a leitura
    a.semPainel = lidos ? 0 : a.semPainel + 1
    if (!lidos) {
      this.agendar(
        contaId,
        daqui(a.semPainel <= RELEITURAS_SEM_PAINEL ? RELER_SEM_PAINEL_MS : PROCURAR_SORTEIOS_A_CADA_MS),
      )
      return
    }
    this.esquecerSumidos(contaId, lidos)
    const agora = this.relogio.agora()
    this.renovarNovos(contaId, lidos, agora)
    const alvo = lidos.find((s) => {
      if (s.participando || s.meu) return false
      const t = this.tentativas.get(chave(contaId, s))
      if (!t) return true
      return !t.emCurso && t.vezes < TENTATIVAS_POR_SORTEIO && agora - t.ultimaEm >= REPETIR_APOS_MS
    })
    if (alvo) void this.participar(contaId, alvo)
    else this.agendar(contaId, daqui(PROCURAR_SORTEIOS_A_CADA_MS))
  }

  /** O sorteio que sumiu do painel acabou: se outro com o mesmo canal aparecer, é novo. */
  private esquecerSumidos(contaId: string, lidos: SorteioLido[]): void {
    const vistos = new Set(lidos.map((s) => chave(contaId, s)))
    for (const [k, t] of this.tentativas)
      if (k.startsWith(`${contaId}|`) && !vistos.has(k) && !t.emCurso) this.tentativas.delete(k)
  }

  /**
   * RN-103: o cartão do mesmo canal pode ser de um sorteio novo (o canal abriu outro logo depois do que a conta
   * já entrou, e o cartão nunca sumiu do painel). É novo quando o jogo diz que a conta não participa de um
   * sorteio que ela já tinha confirmado, ou quando a contagem regressiva termina bem depois da anterior.
   * O novo começa do zero (três tentativas); a contagem do mesmo sorteio só é atualizada.
   */
  private renovarNovos(contaId: string, lidos: SorteioLido[], agora: number): void {
    for (const s of lidos) {
      const k = chave(contaId, s)
      const t = this.tentativas.get(k)
      if (!t || t.emCurso || s.meu) continue
      const fim = fimDo(s, agora)
      const novo =
        (t.confirmado && !s.participando) || (fim !== null && t.fim !== null && fim > t.fim + FOLGA_FIM_MS)
      if (novo) {
        this.tentativas.delete(k)
        this.log.info('sorteio novo no mesmo canal', { plataforma: s.plataforma, canal: s.nome })
      } else if (fim !== null) t.fim = fim
    }
  }

  /** Espera cancelável: o temporizador sai da fila quando o sinal é cancelado. */
  private esperar(ms: number, sinal: AbortSignal): Promise<void> {
    return new Promise((ok, falhou) => {
      if (sinal.aborted) return falhou(new Cancelado())
      const aoCancelar = () => {
        cancelar()
        falhou(new Cancelado())
      }
      const cancelar = this.relogio.depois(ms, () => {
        sinal.removeEventListener('abort', aoCancelar)
        ok()
      })
      sinal.addEventListener('abort', aoCancelar, { once: true })
    })
  }

  /** Cancela a participação da conta e devolve a live na hora (o HDeck pode estar fechando). */
  private cancelarParticipacao(contaId: string): void {
    const run = this.participacoes.get(contaId)
    if (!run) return
    this.participacoes.delete(contaId)
    run.ctrl.abort()
    this.devolver(run)
    // Cancelada não conta como tentativa: ligando de novo, o mesmo sorteio é tentado na hora.
    run.t.emCurso = false
    run.t.vezes--
    run.t.ultimaEm = 0
  }

  private devolver(run: Participacao): void {
    if (run.devolvida) return
    run.devolvida = true
    if (run.live) this.p.devolverLive(run.live)
  }

  async participar(contaId: string, s: SorteioLido): Promise<boolean> {
    const k = chave(contaId, s)
    const t = this.tentativas.get(k) ?? {
      vezes: 0,
      ultimaEm: 0,
      emCurso: false,
      fim: null,
      confirmado: false,
    }
    t.fim = fimDo(s, this.relogio.agora()) ?? t.fim
    t.vezes++
    t.ultimaEm = this.relogio.agora()
    t.emCurso = true
    this.tentativas.set(k, t)
    const run: Participacao = { ctrl: new AbortController(), live: null, devolvida: false, t }
    this.participacoes.set(contaId, run)
    let r: Awaited<ReturnType<SorteiosAutomaticos['tentar']>> | 'erro' = 'erro'
    try {
      r = await this.tentar(contaId, s, run)
    } catch (e) {
      if (e instanceof Cancelado) r = 'parado'
      else this.log.aviso('sorteio da live falhou', { erro: String(e) })
    } finally {
      if (this.participacoes.get(contaId) === run) this.participacoes.delete(contaId)
      this.devolver(run)
      if (!run.ctrl.signal.aborted) {
        t.emCurso = false
        t.ultimaEm = this.relogio.agora()
      }
    }
    // Cancelado (opção desligada, conta parou, HDeck fechando) não é falha: só vai para o registro.
    if (r === 'parado') this.log.info('sorteio da live cancelado', { plataforma: s.plataforma })
    else {
      this.p.concluiu(contaId, s.nome, s.plataforma, r === 'confirmado', r)
      if (r === 'confirmado') {
        t.vezes = TENTATIVAS_POR_SORTEIO
        t.confirmado = true
      }
    }
    // Acabou: a procura volta (logo, se houver outro sorteio no painel esperando a vez).
    if (!run.ctrl.signal.aborted) this.agendar(contaId, 0)
    return r === 'confirmado'
  }

  private async tentar(
    contaId: string,
    s: SorteioLido,
    run: Participacao,
  ): Promise<'confirmado' | 'sem_link' | 'live_nao_abriu' | 'sem_chat' | 'nao_confirmou' | 'parado'> {
    const sinal = run.ctrl.signal
    // O prazo do link sai da fila assim que o link chega (ou a participação é cancelada).
    const fimDoPrazo = new AbortController()
    const prazo = this.esperar(ESPERA_LINK_MS, AbortSignal.any([sinal, fimDoPrazo.signal])).then(
      () => null,
      () => null,
    )
    const link = await Promise.race([this.p.linkDoCartao(contaId, s, sinal).catch(() => null), prazo])
    fimDoPrazo.abort()
    const url = link ?? linkPeloNome(s.plataforma, s.nome)
    if (!this.vale(contaId, sinal)) return 'parado'
    if (!url) return 'sem_link'
    const live = this.p.abrirLive(contaId, url)
    if (!live) return 'live_nao_abriu'
    run.live = live
    // A live precisa estar tocando (página carregada, logada) para o chat existir.
    let espera = 0
    while (this.p.estadoLive(live.liveId) !== 'tocando') {
      if (espera >= ESPERA_LIVE_MS) return 'live_nao_abriu'
      await this.esperar(CONFERIR_LIVE_MS, sinal)
      espera += CONFERIR_LIVE_MS
      if (!this.vale(contaId, sinal)) return 'parado'
    }
    // O chat só aceita mensagem de quem segue o canal: segue antes (se ainda não segue) e espera um pouco.
    const seguiu = await this.comPrazo(this.p.seguirCanal(live.liveId), 'nao_seguiu', sinal)
    if (!this.vale(contaId, sinal)) return 'parado'
    if (seguiu !== 'ja_segue') this.log.info('seguir o canal do sorteio', { resultado: seguiu })
    if (seguiu === 'seguiu') await this.esperar(ESPERA_APOS_SEGUIR_MS, sinal)
    let enviou = await this.enviar(contaId, live.liveId, sinal)
    if (enviou === 'parado') return 'parado'
    if (enviou === 'sem_chat') return 'sem_chat'
    // Acompanhamento: lê o painel a cada 15 s até o jogo confirmar (não é a procura de 5 min).
    let passou = 0
    // A página que não respondeu ainda pode mandar a mensagem quando voltar: nunca se manda outra por cima.
    let reenviou = enviou === 'sem_resposta'
    while (passou < CONFIRMAR_ATE_MS) {
      await this.esperar(CONFIRMAR_A_CADA_MS, sinal)
      passou += CONFIRMAR_A_CADA_MS
      if (!this.vale(contaId, sinal)) return 'parado'
      const agora = limpar(await this.p.lerSorteios(contaId).catch(() => null))
      if (!this.vale(contaId, sinal)) return 'parado'
      const este = agora?.find((x) => chave(contaId, x) === chave(contaId, s))
      if (este?.participando) return 'confirmado'
      // Sumiu do painel: o sorteio acabou.
      if (agora && !este) return 'nao_confirmou'
      if (!reenviou && (passou >= REENVIAR_APOS_MS || enviou !== 'enviado')) {
        reenviou = true
        enviou = await this.enviar(contaId, live.liveId, sinal)
        if (enviou === 'parado') return 'parado'
      }
    }
    return 'nao_confirmou'
  }

  /** A tentativa só segue com a opção ainda ligada, a conta rodando, o HDeck aberto e nada cancelado. */
  private vale(contaId: string, sinal: AbortSignal): boolean {
    return !sinal.aborted && !this.parado && this.p.contas().includes(contaId)
  }

  /**
   * Uma chamada à página da live com prazo: a página travada (ou que recarregou no meio) não segura o sorteio
   * da conta para sempre; erro vale `falhou`, prazo vencido vale `semResposta` (o script da página não é
   * cancelado e pode terminar depois). Cancelado, desiste na hora.
   */
  private async comPrazo<T, U = T>(
    p: Promise<T>,
    falhou: T,
    sinal: AbortSignal,
    semResposta?: U,
  ): Promise<T | U> {
    const fim = new AbortController()
    const vencido = (semResposta ?? falhou) as T | U
    const prazo = this.esperar(PRAZO_PAGINA_MS, AbortSignal.any([sinal, fim.signal])).then(
      () => vencido,
      () => vencido,
    )
    try {
      return await Promise.race([p.catch(() => falhou), prazo])
    } finally {
      fim.abort()
    }
  }

  /**
   * A página da live pode ainda estar montando o chat: tenta algumas vezes. Cancelado, não manda mais nada.
   * Página que não respondeu no prazo ('sem_resposta'): para de tentar, porque o script abandonado ainda pode
   * enviar quando ela voltar (nada de "!sorteio" repetido).
   */
  private async enviar(
    contaId: string,
    liveId: string,
    sinal: AbortSignal,
  ): Promise<ResultadoChat | 'parado' | 'sem_resposta'> {
    let r: ResultadoChat | 'sem_resposta' = 'sem_pagina'
    for (let i = 0; i < 4; i++) {
      if (!this.vale(contaId, sinal)) return 'parado'
      r = await this.comPrazo(
        this.p.enviarNoChat(liveId, COMANDO_SORTEIO),
        'nao_enviou',
        sinal,
        'sem_resposta' as const,
      )
      this.log.info('mensagem do sorteio no chat', { tentativa: i + 1, resultado: r })
      if (r === 'enviado' || r === 'sem_resposta') return r
      await this.esperar(CONFERIR_LIVE_MS, sinal)
    }
    return r
  }
}
