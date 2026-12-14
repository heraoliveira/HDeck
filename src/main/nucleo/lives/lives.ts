import type { Config } from '@shared/config/esquema.ts'
import type { EstadoLive, Live } from '@shared/tipos/dominio.ts'
import type { Cancelar, EstadoLidoLive, FabricaLives, Log, PaginaLive, Relogio } from '../portas.ts'
import type { EstadoCanal } from './estado-canal.ts'
import type { QualidadeLive } from './qualidade.ts'
import type { ResultadoChat, ResultadoSeguir } from './sorteio.ts'

export type AvisosLive = {
  encerrou(live: Live): void
  voltou(live: Live): void
  pedeLogin(live: Live): void
  mudou(liveId: string, estado: EstadoLive): void
  /** RN-090: o bônus da live foi resgatado. */
  bonus?(live: Live): void
}

/**
 * RN-096: o que uma leitura da página permite afirmar.
 * - `ao_vivo`: há sinal de ao vivo, ou um vídeo ao vivo (sem duração) tocando, e nenhum sinal de offline;
 * - `offline_confirmado`: a página mostra que está offline, ou toca um vídeo gravado (a página do canal depois
 *   que a live acaba), e nenhum sinal de ao vivo; com marca de offline e nenhum vídeo ao vivo tocando, um selo
 *   de ao vivo não impede (é de outro canal da página);
 * - `pede_login`: a plataforma pede login (e não há vídeo);
 * - `estado_desconhecido`: falha de leitura, página carregando, sinais contraditórios ou nenhum sinal.
 */
export type Leitura = 'ao_vivo' | 'offline_confirmado' | 'pede_login' | 'estado_desconhecido'

export function classificarLeitura(l: EstadoLidoLive | null): Leitura {
  if (!l) return 'estado_desconhecido'
  if (l.pedeLogin) return 'pede_login'
  // Um vídeo gravado tocando na página do canal (vídeo anterior, clipe) é a tela de canal offline, não a live.
  // Na tela offline, um player ao vivo tocando é de outro canal (recomendado) e não conta.
  if (l.offline || l.gravado === true) {
    // Marca de offline e nenhum vídeo ao vivo tocando: um selo "AO VIVO" que sobrou é de outro canal
    // (vitrine da página inicial do canal), não desta live.
    if (l.aoVivo && (l.tocando || !l.offline)) return 'estado_desconhecido'
    if (!l.offline && l.tocando) return 'estado_desconhecido' // gravado e ao vivo tocando juntos
    return 'offline_confirmado'
  }
  if (l.aoVivo || l.tocando) return 'ao_vivo'
  return 'estado_desconhecido'
}

type Viva = {
  live: Live
  pagina: PaginaLive | null
  estado: EstadoLive
  /** O único temporizador da live: conferência agendada ou prazo da conferência em curso (RN-097). */
  timer: Cancelar | null
  /** Intervalo (ms) do agendamento pendente; null = nada agendado. */
  agendadaCom: number | null
  /** Quando a live foi vista encerrada pela última vez: base do intervalo de conferência (RN-097). */
  encerradaEm: number | null
  /** Leitura em andamento: não começa outra da mesma live (RN-097). */
  lendo: boolean
  carregouAoConferir: boolean
  /** Leituras inconclusivas seguidas na conferência em curso (RN-096). */
  tentativas: number
  /** Leituras inconclusivas seguidas fora da conferência. */
  desconhecidas: number
  /** Leituras inconclusivas seguidas com indício de offline (RN-096): marca de offline ou nenhum vídeo ao vivo. */
  semAoVivo: number
  /** A última leitura: o que a página mostrou (null = falhou). */
  lido: EstadoLidoLive | null
  qualidade: QualidadeLive | null
  /** RN-090: quando o botão de bônus foi procurado pela última vez; null = ainda não nesta página. */
  bonusEm: number | null
  /** RN-096: quando o estado público do canal pode ser consultado de novo. */
  canalEm: number
  /** RN-096: consultas seguidas em que o canal estava offline com a live tocando. */
  canalOffline: number
  consultandoCanal: boolean
}

const LER_A_CADA_MS = 30_000
/** Tempo que a live tem para começar a tocar ao conferir se voltou (RN-089). */
const ESPERA_CONFERIR_MS = 20_000
/** RN-096: leituras inconclusivas aceitas numa conferência antes de desistir dela. */
const TENTATIVAS_CONFERIR = 3
/** RN-096: leituras inconclusivas seguidas de uma live aberta que vão para o registro. */
const REGISTRAR_DESCONHECIDAS = 3
/**
 * RN-096: leituras inconclusivas seguidas (30 s cada) com indício de offline que fecham a live como
 * encerrada: a página mostra a marca de offline (e toca a live de outro canal) ou não toca nenhum vídeo
 * ao vivo (a página mudou e não mostra a marca).
 */
export const ENCERRAR_SEM_AO_VIVO = 6
/** RN-090: de quanto em quanto tempo a live tocando procura o botão de resgatar bônus. */
export const BONUS_A_CADA_MS = 5 * 60_000
/** RN-096: leitura da página que não responde neste tempo é uma falha de leitura (não prende as próximas). */
export const LEITURA_LIMITE_MS = 20_000
/** RN-096: de quanto em quanto tempo a live tocando confere o estado público do canal. */
export const CANAL_A_CADA_MS = 5 * 60_000
/** RN-096: canal visto offline confere de novo neste tempo antes de recarregar a página. */
export const CANAL_CONFIRMAR_MS = 60_000
/** RN-096: depois de recarregar a página pelo estado do canal, a próxima consulta só depois deste tempo. */
export const CANAL_DEPOIS_DE_RECARREGAR_MS = 60 * 60_000

/**
 * Lives da Twitch e da Kick (Seção 8). Decide quais páginas de live existem e reage ao que elas
 * mostram. Só abre, lê, grava a qualidade do player e fecha; o único clique é no botão de resgatar
 * bônus da Twitch (RN-090), procurado a cada 5 min nas lives que estão tocando.
 * Cada live tem um ciclo de vida só (docs/REGRAS.md, 7.1): um temporizador por vez, uma leitura
 * por vez, e toda resposta que chega depois de a live mudar de página é ignorada.
 */
export class ControleLives {
  private vivas = new Map<string, Viva>()
  private leitura: Cancelar | null = null

  constructor(
    private readonly relogio: Relogio,
    private readonly config: () => Config,
    private readonly fabrica: FabricaLives,
    private readonly avisos: AvisosLive,
    private readonly log: Log,
  ) {}

  iniciar(): void {
    this.leitura ??= this.relogio.aCada(LER_A_CADA_MS, () => void this.lerTodas())
  }

  /** Ao sair do HDeck: nenhuma conferência pendente sobra (RN-092). */
  parar(): void {
    this.leitura?.()
    this.leitura = null
    for (const id of [...this.vivas.keys()]) this.fechar(id)
  }

  estado(liveId: string): EstadoLive {
    return this.vivas.get(liveId)?.estado ?? 'desligada'
  }

  estados(): Record<string, EstadoLive> {
    return Object.fromEntries([...this.vivas].map(([id, v]) => [id, v.estado]))
  }

  /** RN-093: a qualidade em uso de cada live aberta (ex.: "160p30"), quando já se sabe. */
  qualidades(): Record<string, QualidadeLive> {
    const out: Record<string, QualidadeLive> = {}
    for (const [id, v] of this.vivas) if (v.pagina && v.qualidade) out[id] = v.qualidade
    return out
  }

  /** Temporizadores pendentes (conferências e prazos), para testes e diagnóstico. */
  agendadas(): number {
    return [...this.vivas.values()].filter((v) => v.timer !== null).length
  }

  /** Lives com a página aberta agora (todas as contas). */
  abertas(): number {
    return [...this.vivas.values()].filter((v) => v.pagina !== null).length
  }

  abertasDaConta(contaId: string): number {
    return [...this.vivas.values()].filter((v) => v.live.contaId === contaId && v.pagina !== null).length
  }

  /** Processo de cada live aberta (para RAM e CPU por live no painel da conta). */
  pidsPorLive(): Map<number, string> {
    const out = new Map<number, string>()
    for (const [id, v] of this.vivas) {
      let pid: number | null | undefined = null
      try {
        pid = v.pagina?.pid()
      } catch {
        pid = null // página que morreu no meio: só fica fora da medição
      }
      if (pid) out.set(pid, id)
    }
    return out
  }

  pids(): Map<number, string> {
    const out = new Map<number, string>()
    for (const v of this.vivas.values()) {
      const pid = v.pagina?.pid()
      if (pid) out.set(pid, v.live.contaId)
    }
    return out
  }

  /**
   * Põe as páginas de acordo com o que deve estar aberto: lives ligadas de contas ligadas,
   * com o sistema de lives ligado (RN-082) e respeitando o limite por conta (RN-086).
   * Também aplica, na hora, as opções das lives às que já estão encerradas (RN-174, RN-097).
   */
  sincronizar(lives: readonly Live[], contasLigadas: ReadonlySet<string>): void {
    const cfg = this.config().lives
    const devem = new Set(
      cfg.ligadas ? lives.filter((l) => l.ligada && contasLigadas.has(l.contaId)).map((l) => l.id) : [],
    )
    for (const [id, v] of this.vivas) {
      if (!devem.has(id)) {
        this.fechar(id)
        continue
      }
      const nova = lives.find((l) => l.id === id)
      if (!nova) continue
      // Mudou o canal ou a plataforma: a página antiga não vale mais.
      if (nova.canal !== v.live.canal || nova.plataforma !== v.live.plataforma) {
        this.fechar(id)
        continue
      }
      v.live = nova
    }
    for (const l of [...lives].sort((a, b) => a.ordem - b.ordem)) {
      if (!devem.has(l.id) || this.vivas.has(l.id)) continue
      if (!this.cabeMaisUma(l.contaId)) continue
      this.abrir(l)
    }
    this.aplicarOpcoes()
  }

  /** RN-086: diminuir o limite não fecha as abertas, só impede abrir novas. */
  cabeMaisUma(contaId: string): boolean {
    const lim = this.config().lives.porConta
    return lim === 0 || this.abertasDaConta(contaId) < lim
  }

  /** RN-084: aplica o modo econômico a todos os players escondidos. */
  aplicarEconomia(): void {
    const eco = this.config().lives.economico
    for (const v of this.vivas.values()) v.pagina?.definirEconomico(eco)
  }

  /**
   * RN-083: "Mostrar" abre a live numa janela pequena; RN-101: com som só se o usuário ligar.
   * O player escondido continua no modo econômico: quem aparece é a janela nova.
   */
  mostrar(liveId: string, som: boolean): boolean {
    const v = this.vivas.get(liveId)
    if (!v?.pagina) return false
    v.pagina.mostrar(som)
    return true
  }

  esconder(liveId: string): void {
    this.vivas.get(liveId)?.pagina?.esconder()
  }

  /** RN-103: manda um texto no chat de uma live aberta (o "!sorteio" dos sorteios). */
  async enviarNoChat(liveId: string, texto: string): Promise<ResultadoChat> {
    const pagina = this.vivas.get(liveId)?.pagina
    if (!pagina) return 'sem_pagina'
    return pagina.enviarNoChat(texto)
  }

  /** RN-103: segue o canal de uma live aberta, se ainda não segue (antes do "!sorteio"). */
  async seguirCanal(liveId: string): Promise<ResultadoSeguir> {
    const pagina = this.vivas.get(liveId)?.pagina
    if (!pagina) return 'sem_pagina'
    return pagina.seguirCanal()
  }

  /** Recarrega as lives da conta (ex.: depois do login, RN-081), com a qualidade vigente (RN-085). */
  recarregarDaConta(contaId: string): void {
    for (const v of this.vivas.values()) {
      if (v.live.contaId !== contaId || !v.pagina) continue
      this.carregar(v)
    }
  }

  async lerTodas(): Promise<void> {
    await Promise.all([...this.vivas.keys()].map((id) => this.ler(id)))
  }

  /** Leitura periódica de uma live aberta (não durante a conferência, que tem a sua). */
  async ler(liveId: string): Promise<void> {
    const v = this.vivas.get(liveId)
    if (!v?.pagina || v.lendo || v.estado === 'conferindo') return
    const pagina = v.pagina
    const r = await this.lerPagina(v, pagina)
    // A conferência sempre abre uma página nova, então `atual` também descarta leituras de antes dela.
    if (!this.atual(v, pagina)) return
    await this.tratarLeitura(v, pagina, r)
    if (this.atual(v, pagina) && v.estado === 'tocando') await this.conferirCanal(v, pagina)
  }

  private async tratarLeitura(v: Viva, pagina: PaginaLive, r: Leitura): Promise<void> {
    if (r === 'estado_desconhecido') {
      v.desconhecidas++
      const l = v.lido
      v.semAoVivo = !l || (l.tocando && !l.offline) ? 0 : v.semAoVivo + 1
      if (v.desconhecidas === REGISTRAR_DESCONHECIDAS)
        this.log.aviso('live sem estado conhecido', {
          plataforma: v.live.plataforma,
          canal: v.live.canal,
          leituras: v.desconhecidas,
          lido: l,
        })
      // Indício de offline por 3 min: a live acabou, mesmo que a página toque a live de outro canal
      // ou não mostre a marca de offline.
      if (v.semAoVivo >= ENCERRAR_SEM_AO_VIVO && v.estado !== 'encerrada') {
        this.log.aviso('live sem sinal de ao vivo; dada como encerrada', {
          plataforma: v.live.plataforma,
          canal: v.live.canal,
          leituras: v.semAoVivo,
          lido: l,
        })
        v.desconhecidas = 0
        v.semAoVivo = 0
        this.encerrou(v)
      }
      return
    }
    v.desconhecidas = 0
    v.semAoVivo = 0
    if (r === 'pede_login') return this.pediuLogin(v)
    if (r === 'offline_confirmado') {
      if (v.estado !== 'encerrada') this.encerrou(v)
      return
    }
    // ao_vivo
    const antes = v.estado
    v.encerradaEm = null
    this.mudar(v, 'tocando')
    if (antes === 'encerrada') this.avisos.voltou(v.live) // player mantido aberto (RN-088 desligada)
    await this.resgatarBonus(v, pagina)
  }

  /** RN-090: na live tocando, procura o botão de bônus na primeira leitura e depois a cada 5 min. */
  private async resgatarBonus(v: Viva, pagina: PaginaLive): Promise<void> {
    const agora = this.relogio.agora()
    if (v.bonusEm !== null && agora - v.bonusEm < BONUS_A_CADA_MS) return
    v.bonusEm = agora
    let clicou = false
    try {
      clicou = await pagina.resgatarBonus()
    } catch {
      return
    }
    if (clicou && this.atual(v, pagina)) this.avisos.bonus?.(v.live)
  }

  /**
   * RN-096: a página da live aberta há horas pode ficar parada no layout de "ao vivo" depois que a transmissão
   * acaba (ou parar de responder). A cada 5 min a live tocando confere o estado público do canal; offline duas
   * vezes seguidas (1 min entre elas), recarrega a página, e a página nova decide pelas leituras normais. A
   * consulta sozinha nunca encerra a live; depois de recarregar, a próxima só em 1 h (nada de ciclo de recargas).
   */
  private async conferirCanal(v: Viva, pagina: PaginaLive): Promise<void> {
    if (!this.fabrica.estadoDoCanal || v.consultandoCanal || this.relogio.agora() < v.canalEm) return
    v.consultandoCanal = true
    let e: EstadoCanal = null
    try {
      e = await this.fabrica.estadoDoCanal(v.live.plataforma, v.live.canal, v.live.contaId)
    } catch {
      e = null
    } finally {
      v.consultandoCanal = false
    }
    if (!this.atual(v, pagina) || v.estado !== 'tocando') return
    const agora = this.relogio.agora()
    if (e !== 'offline') {
      v.canalOffline = 0
      v.canalEm = agora + CANAL_A_CADA_MS
      return
    }
    if (++v.canalOffline < 2) {
      v.canalEm = agora + CANAL_CONFIRMAR_MS
      return
    }
    this.log.aviso('canal offline, mas a página da live segue como ao vivo; recarregando a live', {
      plataforma: v.live.plataforma,
      canal: v.live.canal,
      lido: v.lido,
    })
    v.canalOffline = 0
    v.canalEm = agora + CANAL_DEPOIS_DE_RECARREGAR_MS
    this.carregar(v)
  }

  private abrir(live: Live): void {
    const viva: Viva = {
      live,
      pagina: null,
      estado: 'abrindo',
      timer: null,
      agendadaCom: null,
      encerradaEm: null,
      lendo: false,
      carregouAoConferir: false,
      tentativas: 0,
      desconhecidas: 0,
      semAoVivo: 0,
      lido: null,
      qualidade: null,
      bonusEm: null,
      canalEm: this.relogio.agora() + CANAL_A_CADA_MS,
      canalOffline: 0,
      consultandoCanal: false,
    }
    this.vivas.set(live.id, viva)
    this.abrirPagina(viva)
    this.avisos.mudou(live.id, viva.estado)
  }

  private abrirPagina(v: Viva): void {
    v.bonusEm = null
    const pagina = this.fabrica.criar(v.live, {
      carregou: () => {
        if (!this.atual(v, pagina)) return
        if (v.estado === 'abrindo') this.mudar(v, 'tocando')
        // RN-089: ao conferir, dá um tempo para a página mostrar se está ao vivo depois de carregar.
        if (v.estado === 'conferindo' && !v.carregouAoConferir) {
          v.carregouAoConferir = true
          this.agendar(v, ESPERA_CONFERIR_MS, () => void this.concluirConferencia(v, pagina))
        }
      },
      navegou: (url) => {
        if (this.atual(v, pagina)) this.navegou(v, url)
      },
      // RN-085: a recuperação usa a qualidade vigente, não a da primeira abertura.
      morreu: () => {
        if (this.atual(v, pagina)) this.carregar(v)
      },
      // Janela fechada por fora: nunca usar a página morta (o app cairia); a live abre de novo.
      fechadaPorFora: () => {
        if (!this.atual(v, pagina)) return
        this.log.aviso('a página da live foi fechada por fora; abrindo de novo', {
          plataforma: v.live.plataforma,
        })
        pagina.fechar()
        this.abrirPagina(v)
      },
      qualidade: (q) => {
        if (!this.atual(v, pagina)) return
        v.qualidade = q
        this.avisos.mudou(v.live.id, v.estado)
      },
    })
    v.pagina = pagina
    v.qualidade = null
    pagina.definirEconomico(this.config().lives.economico)
    this.carregar(v)
  }

  private carregar(v: Viva): void {
    v.pagina?.carregar(
      this.fabrica.urlDoCanal(v.live.plataforma, v.live.canal),
      this.config().lives.qualidade,
    )
  }

  /** A página ainda é a desta live (respostas de uma página fechada ou trocada não valem). */
  private atual(v: Viva, pagina: PaginaLive): boolean {
    return this.vivas.get(v.live.id) === v && v.pagina === pagina
  }

  /** Uma leitura da página; a que não responde em 20 s é falha de leitura e não prende as próximas (RN-096). */
  private async lerPagina(v: Viva, pagina: PaginaLive): Promise<Leitura> {
    v.lendo = true
    v.lido = null
    let cancelar: Cancelar | null = null
    try {
      const leitura = pagina.lerEstado()
      leitura.catch(() => {}) // resposta que chega depois do limite é ignorada
      const limite = new Promise<never>((_, falhar) => {
        cancelar = this.relogio.depois(LEITURA_LIMITE_MS, () => falhar(new Error('a página não respondeu')))
      })
      const l = await Promise.race([leitura, limite])
      v.lido = l
      return classificarLeitura(l)
    } catch (e) {
      this.log.info('falha ao ler a live', {
        plataforma: v.live.plataforma,
        canal: v.live.canal,
        erro: String(e),
      })
      return 'estado_desconhecido'
    } finally {
      ;(cancelar as Cancelar | null)?.()
      v.lendo = false
    }
  }

  /** RN-087: raid/host/clique levou a outro canal → volta ao cadastrado. */
  private navegou(v: Viva, url: string): void {
    if (!this.config().lives.voltarAoCanal || !v.pagina) return
    const canal = this.fabrica.canalDaUrl(v.live.plataforma, url)
    if (canal !== null && canal.toLowerCase() === v.live.canal.toLowerCase()) return
    this.carregar(v)
  }

  private pediuLogin(v: Viva): void {
    if (v.estado === 'pede_login') return
    this.cancelar(v)
    this.mudar(v, 'pede_login')
    this.avisos.pedeLogin(v.live) // RN-091
  }

  /** RN-088 e RN-089: a live acabou de ser vista encerrada. */
  private encerrou(v: Viva): void {
    this.log.info('live encerrada', { plataforma: v.live.plataforma, canal: v.live.canal, lido: v.lido })
    this.avisos.encerrou(v.live)
    v.encerradaEm = this.relogio.agora()
    if (this.config().lives.desligarEncerrada) this.fecharPagina(v)
    this.mudar(v, 'encerrada')
    this.agendarConferencia(v)
  }

  /**
   * RN-097: aplica na hora as opções das lives às encerradas e às conferências em curso.
   * - "Desligar a live que encerrar" ligada fecha o player de uma encerrada que ficou aberto;
   * - "Ligar de novo" desligada cancela a espera e interrompe a conferência em curso;
   * - ligada (ou com outro intervalo), agenda de novo a partir de quando a live foi vista encerrada.
   */
  private aplicarOpcoes(): void {
    const cfg = this.config().lives
    for (const v of this.vivas.values()) {
      if (v.estado === 'conferindo' && !cfg.religar) {
        this.fecharPagina(v)
        this.mudar(v, 'encerrada')
        this.cancelar(v)
        continue
      }
      if (v.estado !== 'encerrada') continue
      if (cfg.desligarEncerrada && v.pagina) this.fecharPagina(v)
      const quer = cfg.religar && !v.pagina ? cfg.religarACadaMin * 60_000 : null
      if (quer !== v.agendadaCom) this.agendarConferencia(v)
    }
  }

  /** RN-089/RN-097: uma conferência por vez, no intervalo vigente contado de quando encerrou. */
  private agendarConferencia(v: Viva): void {
    this.cancelar(v)
    const cfg = this.config().lives
    if (!cfg.religar || v.pagina || v.estado !== 'encerrada') return
    const intervalo = cfg.religarACadaMin * 60_000
    const base = v.encerradaEm ?? this.relogio.agora()
    const espera = Math.max(0, base + intervalo - this.relogio.agora())
    this.agendar(v, espera, () => this.iniciarConferencia(v))
    v.agendadaCom = intervalo
  }

  private iniciarConferencia(v: Viva): void {
    const cfg = this.config().lives
    if (this.vivas.get(v.live.id) !== v || v.pagina || v.estado !== 'encerrada' || !cfg.religar) return
    v.carregouAoConferir = false
    v.tentativas = 0
    this.mudar(v, 'conferindo')
    this.abrirPagina(v)
    const pagina = v.pagina
    // Se a página nem carregar, conclui depois de um tempo maior (e conta como leitura inconclusiva).
    if (pagina) this.agendar(v, ESPERA_CONFERIR_MS * 3, () => void this.concluirConferencia(v, pagina))
  }

  /** RN-089 e RN-096: voltou fica ligada; offline confirmado fecha; inconclusivo tenta de novo. */
  private async concluirConferencia(v: Viva, pagina: PaginaLive): Promise<void> {
    if (!this.atual(v, pagina) || v.estado !== 'conferindo' || v.lendo) return
    const r = await this.lerPagina(v, pagina)
    if (!this.atual(v, pagina) || v.estado !== 'conferindo') return
    if (r === 'ao_vivo') {
      v.encerradaEm = null
      this.mudar(v, 'tocando')
      this.avisos.voltou(v.live)
      return
    }
    if (r === 'pede_login') return this.pediuLogin(v)
    if (r === 'estado_desconhecido' && ++v.tentativas < TENTATIVAS_CONFERIR) {
      this.agendar(v, ESPERA_CONFERIR_MS, () => void this.concluirConferencia(v, pagina))
      return
    }
    // Offline confirmado, ou nada conclusivo depois das tentativas: fecha e confere no próximo
    // intervalo. Inconclusivo não avisa "encerrou" de novo, só vai para o registro.
    if (r === 'estado_desconhecido')
      this.log.aviso('conferência da live inconclusiva', { plataforma: v.live.plataforma })
    v.encerradaEm = this.relogio.agora()
    this.fecharPagina(v)
    this.mudar(v, 'encerrada')
    this.agendarConferencia(v)
  }

  private agendar(v: Viva, ms: number, fn: () => void): void {
    this.cancelar(v)
    const cancelar = this.relogio.depois(ms, () => {
      if (v.timer !== cancelar) return
      v.timer = null
      v.agendadaCom = null
      fn()
    })
    v.timer = cancelar
  }

  private cancelar(v: Viva): void {
    v.timer?.()
    v.timer = null
    v.agendadaCom = null
  }

  private fecharPagina(v: Viva): void {
    v.pagina?.fechar()
    v.pagina = null
    v.qualidade = null
  }

  /** Desligar, remover, desligar a conta/o grupo/o sistema de lives ou sair: tudo pendente acaba. */
  private fechar(id: string): void {
    const v = this.vivas.get(id)
    if (!v) return
    this.cancelar(v)
    this.fecharPagina(v)
    this.vivas.delete(id)
    this.avisos.mudou(id, 'desligada')
  }

  private mudar(v: Viva, e: EstadoLive): void {
    if (v.estado === e) return
    v.estado = e
    this.avisos.mudou(v.live.id, e)
  }
}
