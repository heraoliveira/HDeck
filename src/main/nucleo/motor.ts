import {
  type AutomacaoPokeAfk,
  alterarCaminho,
  automacaoPokeAfkSchema,
  type Config,
  configPadrao,
} from '@shared/config/esquema.ts'
import { CORES_CONTA, PADROES } from '@shared/dados/padroes-config.ts'
import { t } from '@shared/i18n/index.ts'
import type {
  AcaoLote,
  DetalheConta,
  EspacoTela,
  EstadoDaConta,
  MetricasEvento,
  PainelDados,
  Snapshot,
} from '@shared/ipc/contrato.ts'
import type {
  Aviso,
  Conta,
  EstadoLive,
  Grupo,
  Jogo,
  LayoutGrupo,
  Live,
  PlataformaLive,
  PoliticaForaTela,
  ProxyGrupo,
  SaidaRede,
  TextoVigiado,
  TipoAviso,
  Visao,
} from '@shared/tipos/dominio.ts'
import { layoutGrupoSchema } from '@shared/tipos/dominio.ts'
import { falha, ok, type Resultado } from '@shared/tipos/resultado.ts'
import { normalizar } from '@shared/util/texto.ts'
import { deveRodarAgora, diaLocal } from './automacoes/agenda.ts'
import { RotinaPokeAfk, resumir } from './automacoes/rotina-pokeafk.ts'
import { CentralAvisos } from './avisos/avisos.ts'
import { FilaEnvio } from './avisos/envio.ts'
import { DetectorTextos, textosDaConta } from './avisos/textos.ts'
import { TravaCofre } from './cofre/cofre.ts'
import {
  contasDoGrupo,
  criarConta,
  duplicarConta,
  moverConta,
  type NovaConta,
  sugerirJogo,
  urlDeRecarga,
} from './contas/contas.ts'
import {
  type EstadoInterno,
  type EventoEstado,
  estadoInicial,
  estadoVisivel,
  estaLigada,
  type ModoExibicao,
  podeRecarregar,
  transicionar,
} from './contas/estado.ts'
import { FilaEscalonada } from './contas/fila.ts'
import {
  contaMuda,
  decidirExibicao,
  deveEstrangular,
  deveVoltarAFoto,
  intervaloDaFotoMs,
  politicaEfetiva,
} from './economia/economia.ts'
import { AgendaOtimizacao } from './economia/otimizacao.ts'
import {
  type Excesso,
  excessosDeLimite,
  gruposAoAbrir,
  pertoDoLimite,
  planoDeTroca,
  reordenarGrupos,
} from './grupos/grupos.ts'
import { ControleLives } from './lives/lives.ts'
import { type LiveDoSorteio, SorteiosAutomaticos } from './lives/sorteio.ts'
import { metricasPorConta, resumirConta, serieTotal, totais } from './painel/painel.ts'
import { AgendaPing, resumoPing } from './ping/ping.ts'
import type {
  Armazem,
  ArmazemConfig,
  CanaisLocais,
  Cancelar,
  ClienteHttp,
  CofreLogins,
  FabricaLives,
  FabricaPaginas,
  LinhaMetrica,
  Log,
  Metrica,
  PaginaConta,
  PedidoHttp,
  Rede,
  Relogio,
  Retangulo,
  Sistema,
} from './portas.ts'
import { novaSemente, sementeDistinta } from './rede/dispositivo.ts'
import { type MotivoRecarga, VigiaSaude } from './saude/vigia.ts'
import { googleRecusou } from './seguranca/politicas.ts'

export type DependenciasMotor = {
  relogio: Relogio
  armazem: Armazem
  configArquivo: ArmazemConfig
  paginas: FabricaPaginas
  lives: FabricaLives
  http: ClienteHttp
  rede: Rede
  locais: CanaisLocais
  sistema: Sistema
  log: Log
  cofre: CofreLogins & { senhaMestraLigada(): boolean; trancar(): void }
  segredos: {
    discord(): string | null
    telegram(): string | null
    existe(canal: 'discord' | 'telegram'): boolean
  }
  gerarId: () => string
  versao: Snapshot['versao']
  /** Envia um evento para as interfaces abertas. */
  emitir: (evento: string, dados: unknown) => void
  /** Pergunta ao usuário (diálogo nativo). */
  janelas: {
    soltar(contaId: string, nome: string): void
    devolver(contaId: string): void
    /** Abre (da bandeja ou minimizada) e traz para a frente a janela onde a conta aparece. */
    mostrar(janelaId: string): void
  }
  endpoints?: { discord?: (url: string) => string; telegram?: (token: string) => string }
  /**
   * RN-190/RN-191: a ponte de rede de cada grupo acompanha o grupo (nasceu, mudou o proxy, saiu).
   * Sem isto (testes do núcleo), nada muda na rede.
   */
  redes?: { aplicar(g: Grupo): void; remover(grupoId: string): void }
}

type Rt = {
  pagina: PaginaConta
  estado: EstadoInterno
  saude: VigiaSaude
  onlineDesde: number
  ultimoUso: number
  devtools: boolean
  google: boolean
  fotoTimer: Cancelar | null
  espaco: { janela: string; retangulo: Retangulo | null; tipo: 'conta' | 'miniatura' } | null
  /** Último tamanho em que a conta apareceu ao vivo (para a foto quando a janela não tem espaço de conta). */
  ultimoTamanhoVivo?: { largura: number; altura: number }
  exibicao: ModoExibicao
  solta: boolean
  loginPedido: boolean
  ultimaMemoria: number
}

export type ResultadoLigar = Resultado<{ ligadas: number }, { excessos: Excesso[] }>

const SEM_INTERNET = 'sem_internet'
/** RN-195: quanto um clique da automação espera o HDeck poder ficar em primeiro plano. */
const ESPERA_MOUSE_MS = 10 * 60_000

/** O mesmo canal: sem diferença de maiúsculas; na Kick, "_" e "-" são o mesmo endereço (RN-103). */
function mesmoCanal(p: PlataformaLive, a: string, b: string): boolean {
  const n = (x: string) => (p === 'kick' ? x.toLowerCase().replaceAll('_', '-') : x.toLowerCase())
  return n(a) === n(b)
}

/**
 * Motor do HDeck: dono de toda a verdade (Seção 4.2). Liga e desliga contas, decide
 * exibição, foto, estrangulamento, recarga, avisos e lives. Não conhece o Electron.
 */
export class Motor {
  private config: Config = configPadrao()
  private jogos: Jogo[] = []
  private grupos: Grupo[] = []
  private contas: Conta[] = []
  private lives: Live[] = []
  private textos: TextoVigiado[] = []
  private rt = new Map<string, Rt>()
  private ativaId: string | null = null
  private grupoAtualId: string | null = null
  private silenciarTudo = false
  /** RN-033: contas ligadas ou desligadas pela dona (espelho do armazém). */
  private ligadas = new Map<string, boolean>()
  private dialogoAberto = false
  private painelAberto = false
  private aoVivoManual = new Set<string>()
  private espacosPorJanela = new Map<string, EspacoTela[]>()
  private filaLigar: FilaEscalonada
  private otimizacao: AgendaOtimizacao
  private ping: AgendaPing
  private controleLives: ControleLives
  /** RN-103: sorteios das lives anunciados no jogo. */
  private sorteios: SorteiosAutomaticos
  /** RN-103: o clique no cartão do sorteio está esperando o link que o jogo abre. */
  private linkSorteio = new Map<string, (url: string) => void>()
  /** RN-020: com que aceleração cada conta abriu pela primeira vez nesta execução. */
  private readonly aceleracaoAberta = new Map<string, boolean>()
  private avisos: CentralAvisos
  private filaDiscord: FilaEnvio
  private filaTelegram: FilaEnvio
  private detector = new DetectorTextos()
  private trava: TravaCofre
  private timers: Cancelar[] = []
  /** RN-195: automações rodando agora (por conta), com a etapa atual. */
  private automacoes = new Map<string, { etapa: string; desde: number; parar: boolean }>()
  private timerMetricas: Cancelar | null = null
  private timerVarredura: Cancelar | null = null
  private varreduraSeg = 0
  private offlineDesde: number | null = null
  private avisouSemInternet = false
  private ultimasMetricas: MetricasEvento = { porConta: {}, total: { ramMb: 0, cpuPct: 0 } }
  private ultimoMinutoGravado = 0
  private emitirAgendado = false
  /** O último estado enviado à interface (JSON), para não reenviar o mesmo. */
  private ultimoEstadoEmitido = ''
  private limitesAvisados = new Set<string>()

  constructor(private readonly d: DependenciasMotor) {
    const r = d.relogio
    this.filaLigar = new FilaEscalonada(r, 3000, (p) => d.emitir('lote.progresso', p))
    this.otimizacao = new AgendaOtimizacao(r, () => this.config, {
      planoDe: (id) => this.conta(id)?.otimizarAuto ?? null,
      ligadas: () => this.idsLigadas(),
      emUso: (id) =>
        id === this.ativaId &&
        r.agora() - (this.rt.get(id)?.ultimoUso ?? 0) < PADROES.ativaProtegidaSeg * 1000,
      recarregar: (id, motivo) => this.recarregar(id, false, motivo),
      limparCache: (id) => void this.limparCache(id),
      otimizar: (id) => this.otimizar(id),
      avisarMemoria: (id, lim) =>
        this.avisar(
          'memoria',
          id,
          t('avisos.memoria', { conta: this.nomeConta(id), limite: this.formatarMb(lim) }),
        ),
    })
    this.ping = new AgendaPing(
      r,
      () => this.config,
      d.http,
      () => this.jogosLigados(),
      (l) => {
        d.armazem.registrarPing(l)
        d.emitir('ping.resultado', l)
      },
      (a) =>
        this.avisar(
          'ping',
          null,
          a.tipo === 'lento'
            ? t('avisos.ping', { jogo: a.jogo.nome, ms: a.ms })
            : t('avisos.pingErro', { jogo: a.jogo.nome, n: a.n }),
          `ping:${a.jogo.id}`,
        ),
      (jogoId) => this.rotaDoJogo(jogoId),
    )
    this.controleLives = new ControleLives(
      r,
      () => this.config,
      d.lives,
      {
        encerrou: (l) =>
          this.avisar(
            'live',
            l.contaId,
            t('avisos.liveEncerrou', { canal: l.canal, conta: this.nomeConta(l.contaId) }),
          ),
        voltou: (l) =>
          this.avisar(
            'live',
            l.contaId,
            t('avisos.liveVoltou', { canal: l.canal, conta: this.nomeConta(l.contaId) }),
          ),
        pedeLogin: (l) =>
          this.avisar(
            'login_pedido',
            l.contaId,
            t('avisos.livePedeLogin', {
              plataforma: this.nomePlataforma(l.plataforma),
              conta: this.nomeConta(l.contaId),
            }),
          ),
        mudou: () => this.emitirEstado(),
        bonus: (l) => d.log.info('bônus da live resgatado', { plataforma: l.plataforma }),
      },
      d.log,
    )
    this.sorteios = new SorteiosAutomaticos(
      r,
      {
        contas: () =>
          this.config.lives.ligadas
            ? [...this.rt]
                .filter(([id, x]) => x.estado.fase === 'rodando' && this.conta(id)?.sorteioAutomatico)
                .map(([id]) => id)
            : [],
        lerSorteios: async (id) => {
          const pg = this.rt.get(id)?.pagina
          return pg ? pg.lerSorteios() : null
        },
        linkDoCartao: (id, s, sinal) => {
          const pg = this.rt.get(id)?.pagina
          if (!pg || sinal.aborted) return Promise.resolve(null)
          return new Promise<string | null>((resolver) => {
            let prazo: Cancelar | null = null
            const acabar = (url: string | null) => {
              prazo?.()
              sinal.removeEventListener('abort', cancelado)
              resolver(url)
            }
            // Cancelado: desiste agora, mas o link que o clique ainda abrir é do sorteio e é descartado
            // (não abre a janela de lives) até o prazo de 10 s.
            const cancelado = () => {
              if (this.linkSorteio.get(id) === receber) this.linkSorteio.set(id, () => {})
              resolver(null)
            }
            const receber = (url: string) => acabar(url)
            this.linkSorteio.set(id, receber)
            prazo = r.depois(10_000, () => {
              const atual = this.linkSorteio.get(id)
              if (atual === receber || (atual && sinal.aborted)) this.linkSorteio.delete(id)
              sinal.removeEventListener('abort', cancelado)
              resolver(null)
            })
            sinal.addEventListener('abort', cancelado, { once: true })
            void pg.clicarSorteio(s.indice).then(
              (clicou) => {
                if (!clicou && this.linkSorteio.get(id) === receber) {
                  this.linkSorteio.delete(id)
                  acabar(null)
                }
              },
              () => {
                if (this.linkSorteio.get(id) === receber) {
                  this.linkSorteio.delete(id)
                  acabar(null)
                }
              },
            )
          })
        },
        abrirLive: (id, url) => this.abrirLiveDoSorteio(id, url),
        estadoLive: (liveId) => this.controleLives.estado(liveId),
        enviarNoChat: (liveId, texto) => this.controleLives.enviarNoChat(liveId, texto),
        seguirCanal: (liveId) => this.controleLives.seguirCanal(liveId),
        devolverLive: (l) => this.devolverLiveDoSorteio(l),
        concluiu: (id, nome, plataforma, certo, motivo) => {
          d.log.info(certo ? 'entrou no sorteio da live' : 'não entrou no sorteio da live', {
            conta: this.nomeConta(id),
            plataforma,
            canal: nome,
            motivo,
          })
          this.avisar(
            'live',
            id,
            t(certo ? 'avisos.sorteioEntrou' : 'avisos.sorteioFalhou', {
              canal: nome,
              conta: this.nomeConta(id),
            }),
            `sorteio:${id}:${nome.toLowerCase()}`,
          )
        },
      },
      d.log,
    )
    const discordUrl = d.endpoints?.discord ?? ((u: string) => u)
    const telegramUrl =
      d.endpoints?.telegram ?? ((tk: string) => `https://api.telegram.org/bot${tk}/sendMessage`)
    this.filaDiscord = new FilaEnvio(r, d.http, (texto): PedidoHttp | null => {
      const url = d.segredos.discord()
      return url ? { url: discordUrl(url), corpo: { content: texto, username: 'HDeck' } } : null
    })
    this.filaTelegram = new FilaEnvio(
      r,
      d.http,
      (texto): PedidoHttp | null => {
        const tk = d.segredos.telegram()
        const chat = this.config.avisos.telegramChatId
        return tk && chat ? { url: telegramUrl(tk), corpo: { chat_id: chat, text: texto } } : null
      },
      3900,
    )
    this.avisos = new CentralAvisos(
      r,
      () => this.config,
      d.armazem,
      d.locais,
      { discord: this.filaDiscord, telegram: this.filaTelegram },
      () => this.naoLidos(),
      () => d.gerarId(),
    )
    this.avisos.aoAvisar((a) => {
      d.emitir('aviso.novo', a)
      this.emitirEstado()
    })
    this.trava = new TravaCofre(
      r,
      () => this.config.cofre.trancarAposMin,
      () => d.cofre.senhaMestraLigada(),
      () => {
        d.cofre.trancar()
        this.emitirEstado()
      },
    )
  }

  // ======================= início e fim =======================

  /** @param reaberto o app reabriu depois de um erro (RN-070): restaura os grupos que estavam ligados. */
  iniciar(opcoes: { reaberto?: boolean } = {}): void {
    this.aceleracaoAberta.clear() // RN-020: nova execução, os perfis podem mudar de navegador
    const d = this.d
    this.config = d.configArquivo.ler()
    this.jogos = d.armazem.listarJogos()
    this.grupos = d.armazem.listarGrupos().sort((a, b) => a.ordem - b.ordem)
    this.contas = d.armazem.listarContas()
    this.lives = d.armazem.listarLives()
    this.textos = d.armazem.listarTextos()
    if (this.grupos.length === 0) this.criarGrupo(t('grupo.novoNome', { n: 1 }))
    // RN-192: grupo sem dispositivo (backup antigo) ganha um agora, antes de qualquer conta abrir.
    for (const g of this.grupos)
      if (!g.dispositivo) this.salvarGrupo({ ...g, dispositivo: this.novaSemente() })
    for (const g of this.grupos) d.redes?.aplicar(g)
    this.grupoAtualId = this.grupos[0]?.id ?? null
    this.filaLigar.definirIntervalo(this.config.geral.abrirAosPoucosSeg * 1000)
    // RN-033: restaura os grupos.
    const cfgAbrir = opcoes.reaberto
      ? { ...this.config, geral: { ...this.config.geral, restaurarAoAbrir: 'ligados' as const } }
      : this.config
    const ligar = new Set(gruposAoAbrir(cfgAbrir, this.grupos))
    for (const g of this.grupos) this.salvarGrupo({ ...g, ligado: ligar.has(g.id) })
    const primeiroLigado = this.grupos.find((g) => g.ligado)
    if (primeiroLigado) this.grupoAtualId = primeiroLigado.id
    // RN-033: "os que estavam ligados" volta só com as contas que estavam ligadas (não o grupo todo).
    this.ligadas = new Map(Object.entries(d.armazem.listarLigadas()))
    const soAsLigadas = cfgAbrir.geral.restaurarAoAbrir === 'ligados'
    for (const g of this.grupos)
      if (g.ligado)
        this.enfileirarGrupo(g.id, soAsLigadas ? (c) => this.ligadas.get(c.id) ?? true : undefined)
    this.otimizacao.iniciar()
    this.ping.iniciar()
    this.controleLives.iniciar()
    this.sorteios.iniciar()
    this.sincronizarLives() // RN-102: lives de contas desligadas com "continuam com o jogo desligado"
    this.reagendarVarredura()
    this.reagendarMetricas()
    this.timers.push(d.relogio.aCada(PADROES.conferirInternetSeg * 1000, () => this.conferirInternet()))
    this.timers.push(d.relogio.aCada(60 * 60_000, () => d.armazem.aplicarRetencao(d.relogio.agora())))
    this.timers.push(d.relogio.aCada(5_000, () => this.conferirVoltarAFoto()))
    this.timers.push(d.relogio.aCada(30_000, () => this.conferirAgendaAutomacoes()))
    d.armazem.aplicarRetencao(d.relogio.agora())
    this.atualizarEnergia()
    this.emitirEstado()
  }

  encerrar(): void {
    for (const c of this.timers) c()
    this.timers = []
    this.timerMetricas?.()
    this.timerVarredura?.()
    this.filaLigar.limpar()
    this.otimizacao.parar()
    this.ping.parar()
    // Antes das lives: o sorteio em andamento devolve a live que usou (RN-103).
    this.sorteios.parar()
    this.controleLives.parar()
    this.avisos.esvaziar()
    this.filaDiscord.parar()
    this.filaTelegram.parar()
    for (const id of [...this.rt.keys()]) this.fecharPagina(id)
    this.d.sistema.impedirDormir(false)
  }

  // ======================= leitura =======================

  snapshot(): Snapshot {
    const estados: Record<string, EstadoDaConta> = {}
    for (const c of this.contas) {
      const rt = this.rt.get(c.id)
      const e = rt?.estado ?? estadoInicial
      const enfileirada = !rt && this.filaLigar.pendentes().includes(c.id)
      estados[c.id] = {
        estado: enfileirada ? 'carregando' : estadoVisivel(e),
        motivo: e.motivoErro,
        falhas: rt?.saude.falhasSeguidas() ?? 0,
        vigiaPausado: rt?.devtools ?? false,
        googleRecusou: rt?.google ?? false,
        ultimoDado: rt?.saude.ultimoDadoEm() ?? null,
        onlineDesde: rt?.onlineDesde ?? null,
        solta: rt?.solta ?? false,
        aceleracaoPendente:
          this.aceleracaoAberta.has(c.id) && this.aceleracaoAberta.get(c.id) !== c.aceleracaoHardware,
      }
    }
    const livesEstado: Record<string, EstadoLive> = {}
    for (const l of this.lives) livesEstado[l.id] = this.controleLives.estado(l.id)
    const livesQualidade: Record<string, string> = {}
    for (const [id, q] of Object.entries(this.controleLives.qualidades())) {
      // RN-094: com o vídeo noutra altura, a lista mostra a real, não a escolhida.
      const rotulo = q.emUso ?? q.escolhida
      if (rotulo) livesQualidade[id] = rotulo
    }
    return {
      config: this.config,
      jogos: this.jogos,
      grupos: this.grupos,
      contas: [...this.contas].sort((a, b) => a.ordem - b.ordem),
      lives: this.lives,
      textos: this.textos,
      estados,
      livesEstado,
      livesQualidade,
      ativaId: this.ativaId,
      grupoAtualId: this.grupoAtualId,
      silenciarTudo: this.silenciarTudo,
      avisosPausados: this.avisos.pausado(),
      naoLidos: this.naoLidos(),
      cofre: {
        senhaMestra: this.d.cofre.senhaMestraLigada(),
        aberto: this.trava.aberto(),
        comLogin: this.d.cofre.contasComLogin(),
      },
      segredos: { discord: this.d.segredos.existe('discord'), telegram: this.d.segredos.existe('telegram') },
      versao: this.d.versao,
      dialogoAberto: this.dialogoAberto,
    }
  }

  obterConfig(): Config {
    return this.config
  }

  contasLigadas(): number {
    return this.rt.size
  }

  idsLigadas(): string[] {
    return [...this.rt.keys()]
  }

  estadoInterno(id: string): EstadoInterno | undefined {
    return this.rt.get(id)?.estado
  }

  pagina(id: string): PaginaConta | undefined {
    return this.rt.get(id)?.pagina
  }

  conta(id: string): Conta | undefined {
    return this.contas.find((c) => c.id === id)
  }

  listarContas(): Conta[] {
    return [...this.contas]
  }

  listarGrupos(): Grupo[] {
    return [...this.grupos]
  }

  pendentesDeLigar(): string[] {
    return this.filaLigar.pendentes()
  }

  // ======================= configuração =======================

  /** RN-174: vale na hora. */
  alterarConfig(caminho: string, valor: unknown): Resultado<Config> {
    const nova = alterarCaminho(this.config, caminho, valor)
    if (!nova) return falha('valor inválido')
    this.definirConfig(nova)
    return ok(nova)
  }

  definirConfig(nova: Config): void {
    const antes = this.config
    this.config = nova
    this.d.configArquivo.gravar(nova)
    this.filaLigar.definirIntervalo(nova.geral.abrirAosPoucosSeg * 1000)
    if (antes.economia !== nova.economia) this.reaplicarExibicao()
    if (antes.som !== nova.som) this.aplicarSom()
    if (antes.ping.intervaloMin !== nova.ping.intervaloMin) this.ping.iniciar()
    if (antes.avisos.varreduraSeg !== nova.avisos.varreduraSeg) this.reagendarVarredura()
    if (antes.lives !== nova.lives) {
      this.sincronizarLives()
      this.controleLives.aplicarEconomia()
    }
    if (antes.cofre.trancarAposMin !== nova.cofre.trancarAposMin) this.trava.usar()
    if (antes.queda !== nova.queda) for (const [id, rt] of this.rt) rt.pagina.vigiar(this.precisaVigia(id))
    this.atualizarEnergia()
    this.emitirEstado()
  }

  redefinirConfig(): void {
    this.definirConfig(configPadrao())
  }

  // ======================= grupos =======================

  criarGrupo(nome: string, cor?: string): Grupo {
    const g: Grupo = {
      id: this.d.gerarId(),
      nome: nome.slice(0, 60),
      cor: cor ?? CORES_CONTA[0],
      ordem: this.grupos.length,
      // RN-030 (pedido da dona): grupo novo já vem ligado; as contas que entrarem nele já abrem.
      ligado: true,
      visao: 'grade',
      layout: layoutGrupoSchema.parse({}),
      rede: { proxy: null, saida: null, placa: null, wifi: null },
      // RN-192: cada grupo nasce como um computador diferente.
      dispositivo: this.novaSemente(),
    }
    this.salvarGrupo(g)
    this.d.redes?.aplicar(g)
    this.emitirEstado()
    return g
  }

  private novaSemente(): string {
    // RN-192: não repete o computador de outro grupo. Dois ids aleatórios garantem hex suficiente mesmo que
    // o gerador não seja um UUID.
    return sementeDistinta(
      this.grupos.map((g) => g.dispositivo),
      () => novaSemente(`${this.d.gerarId()}${this.d.gerarId()}`.replace(/[^0-9a-f]/gi, '').padEnd(32, '0')),
    )
  }

  grupo(id: string): Grupo | undefined {
    return this.grupos.find((g) => g.id === id)
  }

  /**
   * RN-190: define (ou tira, com null) o proxy do grupo e a saída lida no teste. Vale na hora: a ponte do
   * grupo passa a usar o novo caminho, as contas ligadas do grupo abrem de novo (num processo novo, com o
   * fuso da saída nova, RN-192) e as lives delas recarregam.
   */
  definirRedeGrupo(id: string, proxy: ProxyGrupo | null, saida: SaidaRede | null): boolean {
    const g = this.grupos.find((x) => x.id === id)
    if (!g) return false
    this.trocarRede(g, { ...g.rede, proxy, saida: proxy ? saida : null })
    this.d.log.info('rede do grupo mudou', {
      grupo: id,
      proxy: proxy ? `${proxy.tipo}:${proxy.host}:${proxy.porta}` : 'direta',
    })
    return true
  }

  /**
   * RN-193: por qual placa de rede do Windows o grupo sai (null = a rota padrão do PC). Vale na hora, como
   * trocar o proxy: as contas ligadas abrem de novo e as lives recarregam.
   */
  definirPlacaGrupo(id: string, placa: string | null, wifi: string | null = null): boolean {
    const g = this.grupos.find((x) => x.id === id)
    if (!g) return false
    const nome = placa?.trim() || null
    const rede = nome ? wifi || null : null
    const igual = nome === g.rede.placa && rede === g.rede.wifi
    // O lugar e o fuso lidos antes eram da outra placa.
    this.trocarRede(g, { ...g.rede, placa: nome, wifi: rede, saida: igual ? g.rede.saida : null })
    this.d.log.info('placa de rede do grupo mudou', {
      grupo: id,
      placa: nome ?? 'padrão do PC',
      wifi: rede ?? '',
    })
    return true
  }

  private trocarRede(g: Grupo, rede: Grupo['rede']): void {
    const novo: Grupo = { ...g, rede }
    this.salvarGrupo(novo)
    this.d.redes?.aplicar(novo)
    for (const c of contasDoGrupo(this.contas, g.id)) {
      this.rt.get(c.id)?.pagina.renovarProcesso()
      this.controleLives.recarregarDaConta(c.id)
    }
    this.emitirEstado()
  }

  /** RN-190/RN-193: guarda a saída lida no teste (IP, lugar e fuso) sem mexer em mais nada. */
  definirSaidaGrupo(id: string, saida: SaidaRede): boolean {
    const g = this.grupos.find((x) => x.id === id)
    if (!g) return false
    this.salvarGrupo({ ...g, rede: { ...g.rede, saida } })
    this.emitirEstado()
    return true
  }

  /** RN-191: o proxy de um grupo parou (ou voltou) de responder. */
  avisoProxy(grupoId: string, funcionando: boolean, erro: string): void {
    const g = this.grupos.find((x) => x.id === grupoId)
    if (!g) return
    if (funcionando) {
      this.d.log.info('o proxy do grupo voltou', { grupo: grupoId })
      return
    }
    this.d.log.aviso('o proxy do grupo não responde', { grupo: grupoId, erro })
    this.avisar('proxy', null, t('avisos.proxy', { grupo: g.nome, erro }), `proxy:${grupoId}`)
  }

  editarGrupo(id: string, patch: { nome?: string | undefined; cor?: string | undefined }): boolean {
    const g = this.grupos.find((x) => x.id === id)
    if (!g) return false
    this.salvarGrupo({
      ...g,
      ...(patch.nome ? { nome: patch.nome } : {}),
      ...(patch.cor ? { cor: patch.cor } : {}),
    })
    this.emitirEstado()
    return true
  }

  async apagarGrupo(id: string): Promise<boolean> {
    const g = this.grupos.find((x) => x.id === id)
    if (!g) return false
    for (const c of contasDoGrupo(this.contas, id)) await this.apagarConta(c.id, true)
    this.grupos = this.grupos.filter((x) => x.id !== id)
    this.d.armazem.apagarGrupo(id)
    this.d.redes?.remover(id)
    if (this.grupos.length === 0) this.criarGrupo(t('grupo.novoNome', { n: 1 }))
    if (this.grupoAtualId === id) this.grupoAtualId = this.grupos[0]?.id ?? null
    this.emitirEstado()
    return true
  }

  reordenarGrupos(ids: string[]): void {
    this.grupos = reordenarGrupos(this.grupos, ids)
    this.d.armazem.transacao(() => {
      for (const g of this.grupos) this.d.armazem.salvarGrupo(g)
    })
    this.emitirEstado()
  }

  selecionarGrupo(id: string): void {
    if (!this.grupos.some((g) => g.id === id)) return
    this.grupoAtualId = id
    this.emitirEstado()
  }

  /** RN-035: cada grupo lembra a visão e a divisão. */
  definirLayout(id: string, visao?: Visao, layout?: Partial<LayoutGrupo>): boolean {
    const g = this.grupos.find((x) => x.id === id)
    if (!g) return false
    const novoLayout = layoutGrupoSchema.safeParse({ ...g.layout, ...(layout ?? {}) })
    if (!novoLayout.success) return false
    this.salvarGrupo({ ...g, visao: visao ?? g.visao, layout: novoLayout.data })
    this.emitirEstado()
    return true
  }

  /** RN-051: política por jogo no "⋯" do grupo. */
  definirPolitica(grupoId: string, jogoId: string, politica: PoliticaForaTela): void {
    const g = this.grupos.find((x) => x.id === grupoId)
    if (!g) return
    this.salvarGrupo({
      ...g,
      layout: { ...g.layout, politicas: { ...g.layout.politicas, [jogoId]: politica } },
    })
    this.reaplicarExibicao()
    this.emitirEstado()
  }

  /**
   * RN-030 / RN-034: ligar um grupo; sem confirmação, recusa se passar do limite do jogo.
   * @param comContas false só marca o grupo como ligado, sem abrir as contas (quem chamou abre as certas).
   */
  ligarGrupo(id: string, ligado: boolean, confirmado = false, comContas = true): ResultadoLigar {
    const g = this.grupos.find((x) => x.id === id)
    if (!g) return ok({ ligadas: 0 })
    if (!ligado) {
      for (const c of contasDoGrupo(this.contas, id)) this.desligarConta(c.id)
      this.salvarGrupo({ ...g, ligado: false })
      this.atualizarEnergia()
      this.emitirEstado()
      return ok({ ligadas: 0 })
    }
    const novas = contasDoGrupo(this.contas, id).map((c) => c.id)
    if (!confirmado) {
      const excessos = excessosDeLimite(this.jogos, this.contas, new Set(this.rt.keys()), novas)
      if (excessos.length > 0) return falha({ excessos })
    }
    this.salvarGrupo({ ...g, ligado: true })
    if (comContas) this.enfileirarGrupo(id)
    this.emitirEstado()
    return ok({ ligadas: comContas ? novas.length : 0 })
  }

  /** RN-031: desliga os outros e liga este, aos poucos (RN-032). */
  trocarGrupo(id: string, confirmado = false): ResultadoLigar {
    const plano = planoDeTroca(this.grupos, id)
    if (!confirmado) {
      const fica = new Set(
        [...this.rt.keys()].filter((cid) => !plano.desligar.includes(this.conta(cid)?.grupoId ?? '')),
      )
      const excessos = excessosDeLimite(
        this.jogos,
        this.contas,
        fica,
        contasDoGrupo(this.contas, id).map((c) => c.id),
      )
      if (excessos.length > 0) return falha({ excessos })
    }
    for (const gid of plano.desligar) this.ligarGrupo(gid, false)
    this.grupoAtualId = id
    return this.ligarGrupo(id, true, true)
  }

  private enfileirarGrupo(grupoId: string, filtro?: (c: Conta) => boolean): void {
    const contas = contasDoGrupo(this.contas, grupoId).filter((c) => !filtro || filtro(c))
    const lote = `grupo:${grupoId}:${this.d.relogio.agora()}`
    for (const c of contas) this.enfileirarLigar(c.id, lote)
  }

  /** RN-033: guarda se a conta está ligada, para o app reabrir só com as que estavam. */
  private lembrarLigada(id: string, ligada: boolean): void {
    if (this.ligadas.get(id) === ligada || !this.conta(id)) return
    this.ligadas.set(id, ligada)
    this.d.armazem.marcarLigada(id, ligada)
  }

  private enfileirarLigar(contaId: string, lote?: string): void {
    this.lembrarLigada(contaId, true)
    if (this.rt.has(contaId)) return
    this.filaLigar.adicionar({
      chave: contaId,
      executar: () => this.ligarConta(contaId),
      ...(lote ? { lote } : {}),
    })
  }

  // ======================= contas =======================

  /**
   * RN-037: a conta nova começa no endereço padrão do grupo (o usuário pode trocar);
   * o jogo sai do endereço (RN-013) e, se não houver no catálogo, é criado pelo domínio.
   */
  adicionarConta(
    dados: Omit<NovaConta, 'jogoId' | 'url'> & { jogoId?: string | undefined; url?: string | undefined },
  ): Resultado<Conta, string> {
    const g = this.grupos.find((x) => x.id === dados.grupoId)
    if (!g) return falha('grupo')
    const url = (dados.url ?? '').trim() || g.layout.urlPadrao
    if (!url) return falha('url')
    const jogoId = dados.jogoId ?? this.jogoParaUrl(url)
    if (!jogoId) return falha('url')
    if (!g.layout.urlPadrao) this.salvarGrupo({ ...g, layout: { ...g.layout, urlPadrao: url } })
    const r = criarConta(
      { ...dados, url, jogoId },
      {
        id: this.d.gerarId(),
        agora: this.d.relogio.agora(),
        grupos: this.grupos,
        jogos: this.jogos,
        contas: this.contas,
      },
    )
    if (!r.ok) return r
    this.contas.push(r.valor)
    this.d.armazem.salvarConta(r.valor)
    const doGrupo = this.grupos.find((x) => x.id === r.valor.grupoId)
    if (doGrupo?.ligado) this.enfileirarLigar(r.valor.id)
    // A conta que a pessoa acabou de criar é a que ela quer ver: já entra como a ativa (ao vivo).
    if (doGrupo?.id === (this.grupoAtualId ?? doGrupo?.id)) this.ativaId = r.valor.id
    this.emitirEstado()
    return r
  }

  editarConta(id: string, patch: Partial<Omit<Conta, 'id' | 'grupoId' | 'ordem' | 'criadaEm'>>): boolean {
    const c = this.conta(id)
    if (!c) return false
    if (patch.jogoId && !this.jogos.some((j) => j.id === patch.jogoId)) return false
    const nova = { ...c, ...patch }
    this.substituirConta(nova)
    const rt = this.rt.get(id)
    if (rt) {
      if (patch.zoom !== undefined) rt.pagina.definirZoom(nova.zoom)
      if (patch.url && patch.url !== c.url) rt.pagina.carregar(nova.url)
    }
    // Endereço novo: o link guardado do anterior não vale mais.
    if (patch.url && patch.url !== c.url) this.d.armazem.salvarUltimaUrl(id, null)
    if (patch.som !== undefined) this.aplicarSom()
    if (patch.politicaForaTela) this.reaplicarExibicao()
    if (patch.livesSemJogo !== undefined && patch.livesSemJogo !== c.livesSemJogo) this.sincronizarLives()
    this.emitirEstado()
    return true
  }

  /** RN-015: apagar a conta sempre apaga a sessão dela (não existe sessão órfã). */
  async apagarConta(id: string, _apagarLogin: boolean): Promise<boolean> {
    if (!this.conta(id)) return false
    this.desligarConta(id)
    this.filaLigar.remover((k) => k === id)
    for (const l of this.lives.filter((x) => x.contaId === id)) this.removerLive(l.id)
    this.contas = this.contas.filter((c) => c.id !== id)
    this.d.armazem.apagarConta(id)
    this.d.cofre.apagar(id)
    await this.d.paginas.apagarSessao(id)
    if (this.ativaId === id) this.ativaId = null
    this.emitirEstado()
    return true
  }

  /** RN-016 */
  duplicar(id: string): Conta | null {
    const c = this.conta(id)
    if (!c) return null
    const nova = duplicarConta(
      c,
      this.d.gerarId(),
      this.d.relogio.agora(),
      t('conta.copiaNome', { nome: c.nome }),
      contasDoGrupo(this.contas, c.grupoId).length,
    )
    this.contas.push(nova)
    this.d.armazem.salvarConta(nova)
    if (this.grupos.find((g) => g.id === nova.grupoId)?.ligado) this.enfileirarLigar(nova.id)
    this.emitirEstado()
    return nova
  }

  /** RN-036 */
  moverConta(id: string, grupoId: string, posicao: number): boolean {
    if (!this.conta(id) || !this.grupos.some((g) => g.id === grupoId)) return false
    const antes = this.conta(id)!.grupoId
    const novas = moverConta(this.contas, id, grupoId, posicao)
    this.d.armazem.transacao(() => {
      for (const c of novas) {
        const velha = this.contas.find((x) => x.id === c.id)
        if (velha && (velha.ordem !== c.ordem || velha.grupoId !== c.grupoId)) this.d.armazem.salvarConta(c)
      }
    })
    this.contas = novas
    const destinoLigado = this.grupos.find((g) => g.id === grupoId)?.ligado ?? false
    if (antes !== grupoId) {
      // RN-191/RN-192: outro grupo é outra rede e outro computador: a página aberta no navegador do grupo
      // antigo fecha e, se o grupo novo está ligado, a conta abre de novo no navegador dele. As lives da
      // conta passam a sair pela rede do grupo novo.
      const estavaAberta = this.rt.has(id)
      if (estavaAberta) this.desligarConta(id)
      if (destinoLigado) this.enfileirarLigar(id)
      else if (!estavaAberta) this.desligarConta(id)
      this.controleLives.recarregarDaConta(id)
    }
    this.emitirEstado()
    return true
  }

  /** RN-043: clicar numa conta a torna ativa; RN-053: foto clicada vai ao vivo. */
  ativar(id: string): void {
    const rt = this.rt.get(id)
    if (rt) rt.ultimoUso = this.d.relogio.agora()
    if (this.ativaId === id && !this.aoVivoManual.has(`foto:${id}`)) return
    this.aoVivoManual.delete(`foto:${id}`)
    this.ativaId = id
    this.reaplicarExibicao()
    this.aplicarSom()
    this.emitirEstado()
  }

  /** RN-018: guarda o link atual da conta (só se for do jogo; login de terceiros não conta). */
  private lembrarUrl(id: string, url: string): void {
    const c = this.conta(id)
    if (!c || !url || urlDeRecarga(url, c, this.jogoDe(id)) !== url) return
    if (this.d.armazem.ultimaUrl(id) !== url) this.d.armazem.salvarUltimaUrl(id, url)
  }

  /** A página avisou que o usuário mexeu nela (clique ou tecla). */
  usou(id: string): void {
    const rt = this.rt.get(id)
    if (!rt) return
    rt.ultimoUso = this.d.relogio.agora()
    if (this.ativaId !== id) this.ativar(id)
  }

  ligarConta(id: string): void {
    const c = this.conta(id)
    if (!c || this.rt.has(id)) return
    this.lembrarLigada(id, true)
    const jogo = this.jogos.find((j) => j.id === c.jogoId)
    let rtRef: Rt | null = null
    const contaId = id
    const saude = new VigiaSaude(
      this.d.relogio,
      () => this.config,
      () => this.jogoDe(contaId),
      this.d.rede,
      {
        recarregar: (motivo) => this.recarregar(contaId, false, motivo),
        avisar: (tipo, dados) => this.avisoDaSaude(contaId, tipo, dados),
        resolverAviso: (tipo) => this.evento(contaId, { tipo: 'avisoResolvido', chave: tipo }),
        registrar: (tipo, motivo) =>
          this.d.armazem.registrarEvento({ contaId, tipo, motivo, em: this.d.relogio.agora() }),
        estado: (ev) => this.evento(contaId, ev),
      },
    )
    // RN-020: o perfil aberto nesta execução fica no navegador em que abriu até o HDeck reiniciar.
    if (!this.aceleracaoAberta.has(c.id)) this.aceleracaoAberta.set(c.id, c.aceleracaoHardware)
    const pagina = this.d.paginas.criar(c, {
      comecouCarregar: () => saude.comecouCarregar(),
      carregou: () => {
        if (rtRef) rtRef.google = false
        saude.carregou()
      },
      falhouCarregar: (codigo, desc) => saude.falhouCarregar(codigo, desc),
      statusPrincipal: (s) => saude.statusPrincipal(s),
      travou: () => saude.travou(),
      respondeu: () => saude.respondeu(),
      processoMorreu: (motivo) => saude.processoMorreu(motivo),
      wsAbriu: (wid, url) => saude.wsAbriu(wid, url),
      wsFechou: (wid) => saude.wsFechou(wid),
      dadoRecebido: (wid) => saude.dado(wid),
      navegou: (url) => this.lembrarUrl(contaId, url),
      devtools: (aberto) => {
        if (rtRef) rtRef.devtools = aberto
        this.emitirEstado()
      },
      interagiu: () => this.usou(contaId),
      tituloMudou: (titulo) => {
        if (rtRef && googleRecusou(pagina.urlAtual(), titulo)) {
          rtRef.google = true
          this.emitirEstado()
        }
      },
    })
    const agora = this.d.relogio.agora()
    rtRef = {
      pagina,
      estado: transicionar(estadoInicial, { tipo: 'ligar' }),
      saude,
      onlineDesde: agora,
      ultimoUso: 0,
      devtools: false,
      google: false,
      fotoTimer: null,
      espaco: null,
      exibicao: 'fora',
      solta: false,
      loginPedido: false,
      ultimaMemoria: 0,
    }
    this.rt.set(id, rtRef)
    rtRef.espaco = this.espacoDe(id, false)
    pagina.definirZoom(c.zoom)
    pagina.vigiar(this.precisaVigia(id))
    // RN-018: abre no link em que a conta estava; o endereço cadastrado só vale na primeira vez.
    pagina.carregar(urlDeRecarga(this.d.armazem.ultimaUrl(id) ?? c.url, c, jogo))
    this.otimizacao.marcarRecarga(id)
    this.reaplicarExibicao()
    this.aplicarSom()
    this.sincronizarLives()
    this.verificarPertoDoLimite(jogo)
    this.atualizarEnergia()
    this.emitirEstado()
  }

  desligarConta(id: string): void {
    this.lembrarLigada(id, false)
    this.filaLigar.remover((k) => k === id)
    if (!this.rt.has(id)) return
    this.fecharPagina(id)
    this.sincronizarLives()
    this.atualizarEnergia()
    this.emitirEstado()
  }

  private fecharPagina(id: string): void {
    const rt = this.rt.get(id)
    if (!rt) return
    rt.fotoTimer?.()
    rt.saude.desligar()
    if (rt.solta) this.d.janelas.devolver(id)
    rt.pagina.fechar()
    this.rt.delete(id)
    this.detector.esquecer(id)
    this.otimizacao.esquecer(id)
  }

  /** RN-018: recarrega mantendo a URL do jogo. Nunca duas recargas ao mesmo tempo. */
  recarregar(id: string, semCache: boolean, motivo: MotivoRecarga = 'manual'): boolean {
    const rt = this.rt.get(id)
    const c = this.conta(id)
    if (!rt || !c || !podeRecarregar(rt.estado)) return false
    if (motivo === 'manual' || motivo === 'programada' || motivo === 'memoria' || motivo === 'suspensao') {
      rt.saude.recarregouPorFora()
      this.d.armazem.registrarEvento({ contaId: id, tipo: 'recarga', motivo, em: this.d.relogio.agora() })
    }
    // Toda recarga fica no log com o motivo (para saber por que uma conta recarregou).
    this.d.log.info('recarga', { conta: c.nome, motivo, semCache })
    this.evento(id, { tipo: 'recarregar' })
    this.detector.esquecer(id)
    rt.loginPedido = false
    const url = urlDeRecarga(rt.pagina.urlAtual(), c, this.jogoDe(id))
    if (semCache || url !== rt.pagina.urlAtual()) {
      if (semCache) rt.pagina.recarregar(true)
      else rt.pagina.carregar(url)
    } else {
      rt.pagina.recarregar(false)
    }
    this.otimizacao.marcarRecarga(id)
    this.emitirEstado()
    return true
  }

  /** RN-019: abre a conta numa janela própria, sem recarregar. */
  soltar(id: string): boolean {
    const rt = this.rt.get(id)
    const c = this.conta(id)
    if (!rt || !c || rt.solta) return false
    rt.solta = true
    rt.espaco = this.espacoDe(id, true)
    this.aplicarExibicao(id)
    this.d.janelas.soltar(id, c.nome)
    this.emitirEstado()
    return true
  }

  /** A janela própria fechou: a conta volta ao grupo (RN-019). */
  devolvida(id: string): void {
    const rt = this.rt.get(id)
    if (!rt) return
    rt.solta = false
    rt.espaco = this.espacoDe(id, false)
    this.aplicarExibicao(id)
    this.emitirEstado()
  }

  abrirDevtools(id: string): void {
    this.rt.get(id)?.pagina.abrirDevtools()
  }

  telaCheia(id?: string): void {
    const alvo = id ?? this.ativaId
    if (alvo) this.rt.get(alvo)?.pagina.telaCheia()
  }

  /** Jogo do endereço: do catálogo pelo domínio, ou um jogo do usuário criado agora. */
  jogoParaUrl(url: string): string | null {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      return null
    }
    if (!/^https?:$/.test(u.protocol)) return null
    const achado = sugerirJogo(url, this.jogos)
    if (achado) return achado.id
    const host = u.hostname.replace(/^www\./, '')
    const id = `jogo-${host.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`.slice(0, 64)
    if (!this.jogos.some((j) => j.id === id))
      this.salvarJogo({
        id,
        nome: host.slice(0, 80),
        dominios: [host],
        urlInicial: `${u.origin}/`,
        icone: '🎮',
        farmaEscondido: true,
        dadosContinuos: false,
        semDadosMinPadrao: 0,
        limiteContas: null,
        bonusLive: false,
        plataformasLive: [],
        wsPrincipal: null,
        seletoresLogin: null,
        seletorPedeLogin: null,
        canvas: false,
        origem: 'usuario',
      })
    return id
  }

  /** "Início": volta a conta ao endereço cadastrado. */
  irParaInicio(id: string): boolean {
    const rt = this.rt.get(id)
    const c = this.conta(id)
    if (!rt || !c) return false
    rt.pagina.carregar(c.url)
    return true
  }

  /** RN-058: reabre a página num processo novo, sem perder o login. */
  otimizar(id: string): boolean {
    const rt = this.rt.get(id)
    if (!rt || !podeRecarregar(rt.estado)) return false
    rt.saude.recarregouPorFora()
    this.d.armazem.registrarEvento({
      contaId: id,
      tipo: 'recarga',
      motivo: 'otimizar',
      em: this.d.relogio.agora(),
    })
    this.d.log.info('otimizar', { conta: this.conta(id)?.nome })
    this.evento(id, { tipo: 'recarregar' })
    this.detector.esquecer(id)
    rt.pagina.renovarProcesso()
    this.otimizacao.marcarRecarga(id)
    this.emitirEstado()
    return true
  }

  /** Limpar dados (deslogar): apaga a sessão da conta e o login salvo, e abre de novo no endereço dela. */
  async limparDados(id: string): Promise<boolean> {
    const c = this.conta(id)
    if (!c) return false
    this.d.cofre.apagar(id)
    await this.d.paginas.apagarSessao(id)
    this.d.armazem.salvarUltimaUrl(id, null)
    this.rt.get(id)?.pagina.carregar(c.url)
    this.emitirEstado()
    return true
  }

  async limparCache(id: string): Promise<void> {
    const rt = this.rt.get(id)
    if (!rt) return
    await rt.pagina.limparCache()
    this.d.armazem.registrarEvento({
      contaId: id,
      tipo: 'limpou_cache',
      motivo: 'cache',
      em: this.d.relogio.agora(),
    })
  }

  async limparCacheTodas(): Promise<void> {
    for (const id of this.idsLigadas()) await this.limparCache(id)
  }

  // ======================= exibição, foto e diálogos =======================

  /**
   * A interface (ou uma janela solta) informa onde cada conta aparece.
   * `janela` identifica a janela que mediu; espaços de outras janelas não são tocados.
   */
  definirEspacos(janela: string, espacos: readonly EspacoTela[]): void {
    if (espacos.length === 0) this.espacosPorJanela.delete(janela)
    else this.espacosPorJanela.set(janela, [...espacos])
    for (const [id, rt] of this.rt) rt.espaco = this.espacoDe(id, rt.solta)
    this.reaplicarExibicao()
  }

  /** Onde a conta aparece: conta solta só vale na janela dela; o primeiro espaço de 'conta' vence. */
  private espacoDe(id: string, solta: boolean): Rt['espaco'] {
    let achado: Rt['espaco'] = null
    for (const [janela, lista] of this.espacosPorJanela) {
      if (solta !== janela.startsWith('solta:')) continue
      for (const e of lista) {
        if (e.contaId !== id) continue
        if (
          !achado ||
          (achado.tipo === 'miniatura' && e.tipo === 'conta') ||
          (achado.retangulo === null && e.retangulo)
        )
          achado = { janela, retangulo: e.retangulo, tipo: e.tipo }
      }
    }
    return achado
  }

  /**
   * RN-177: a janela voltou a ser a ativa do Windows (Alt+Tab, clique na barra de tarefas): a conta que
   * deve receber o teclado. Na janela solta, a conta dela; nas outras, a conta ativa, se estiver ao vivo
   * nessa janela. Conta em foto, fora da tela ou com diálogo aberto não pega o teclado.
   */
  contaParaTeclado(janela: string): string | null {
    if (janela.startsWith('solta:')) {
      const id = janela.slice('solta:'.length)
      return this.rt.get(id)?.exibicao === 'viva' ? id : null
    }
    const id = this.ativaId
    const rt = id ? this.rt.get(id) : undefined
    if (!id || !rt || rt.exibicao !== 'viva' || rt.espaco?.janela !== janela) return null
    return id
  }

  /** RN-044: com um diálogo aberto, as contas viram foto e continuam rodando. */
  definirDialogo(aberto: boolean): void {
    this.dialogoAberto = aberto
    this.reaplicarExibicao()
    this.emitirEstado()
  }

  definirPainelAberto(aberto: boolean): void {
    this.painelAberto = aberto
    this.reagendarMetricas()
  }

  alternarEconomia(): void {
    this.alterarConfig('economia.modoEconomico', !this.config.economia.modoEconomico)
  }

  private reaplicarExibicao(): void {
    this.garantirAtiva()
    for (const id of this.rt.keys()) this.aplicarExibicao(id)
  }

  /**
   * RN-043: se nenhuma conta visível é a ativa (conta nova, troca de grupo), a primeira conta
   * na tela passa a ser a ativa e já abre ao vivo, no tamanho do espaço, sem precisar de clique.
   */
  private garantirAtiva(): void {
    const naTela = (id: string) => {
      const e = this.rt.get(id)?.espaco
      return !!e?.retangulo && e.tipo === 'conta' && !this.rt.get(id)?.solta
    }
    if (this.ativaId && naTela(this.ativaId)) return
    // A ativa ainda está abrindo (ou a interface ainda não mediu o espaço dela): espera.
    const a = this.ativaId
    if (a && (this.filaLigar.pendentes().includes(a) || (this.rt.has(a) && !this.rt.get(a)!.espaco))) return
    for (const [janela, lista] of this.espacosPorJanela) {
      if (janela !== 'principal') continue
      const primeira = lista.find((e) => e.tipo === 'conta' && e.retangulo && this.rt.has(e.contaId))
      if (primeira) {
        this.ativaId = primeira.contaId
        this.aplicarSom()
        return
      }
    }
  }

  private modoDe(id: string): ModoExibicao {
    const rt = this.rt.get(id)
    if (!rt?.espaco || rt.espaco.retangulo === null) return 'fora'
    if (rt.espaco.tipo === 'miniatura') return 'foto'
    if (rt.solta) return this.dialogoAberto && rt.espaco.janela === 'principal' ? 'foto' : 'viva'
    if (this.dialogoAberto) return 'foto'
    if (this.aoVivoManual.has(`foto:${id}`)) return 'foto'
    const visiveis = [...this.rt]
      .filter(([, r]) => r.espaco?.retangulo && r.espaco.tipo === 'conta' && !r.solta)
      .map(([cid]) => cid)
    return decidirExibicao(visiveis, this.ativaId, this.config.economia.modoEconomico).get(id) ?? 'fora'
  }

  private aplicarExibicao(id: string): void {
    const rt = this.rt.get(id)
    const c = this.conta(id)
    if (!rt || !c) return
    const modo = this.modoDe(id)
    const mudou = modo !== rt.exibicao
    rt.exibicao = modo
    if (modo === 'viva' && rt.espaco?.retangulo) {
      rt.ultimoTamanhoVivo = { largura: rt.espaco.retangulo.largura, altura: rt.espaco.retangulo.altura }
      rt.pagina.exibir({ modo: 'viva', retangulo: rt.espaco.retangulo, janela: rt.espaco.janela })
    } else {
      rt.pagina.exibir({ modo: modo === 'viva' ? 'fora' : modo })
    }
    const politica = politicaEfetiva(
      c,
      this.grupos.find((g) => g.id === c.grupoId),
      this.jogoDe(id),
    )
    // A conta ativa que só virou foto porque um diálogo abriu continua desenhando (volta ao vivo em seguida).
    const porDialogo = this.dialogoAberto && id === this.ativaId
    // RN-195: durante uma automação o jogo roda a toda (a rota a pé anda e luta na página).
    rt.pagina.definirEstrangulamento(
      deveEstrangular(politica, modo) && !porDialogo && !this.automacoes.has(id),
    )
    this.evento(id, { tipo: 'exibir', modo })
    // Foto: captura logo e depois a cada N s (RN-052), só com espaço na tela (RN-054).
    if (mudou || (modo === 'foto' && !rt.fotoTimer)) {
      rt.fotoTimer?.()
      rt.fotoTimer = null
      if (modo === 'foto') {
        // A primeira foto espera 300 ms: na troca de conta (Ctrl+Tab), a conta nova aparece antes; a foto da
        // que saiu de cena vem logo depois, sem disputar a máquina com a troca.
        const primeira = this.d.relogio.depois(300, () => void this.capturarFoto(id))
        const ms =
          rt.espaco?.tipo === 'miniatura' && this.painelAberto
            ? PADROES.fotoPainelSeg * 1000
            : intervaloDaFotoMs(this.config, id)
        const periodica = this.d.relogio.aCada(ms, () => void this.capturarFoto(id))
        rt.fotoTimer = () => {
          primeira()
          periodica()
        }
      }
    }
  }

  /**
   * Tamanho em que a página da conta é desenhada para a foto: o do maior espaço de conta da janela dela
   * (ex.: o principal, no "Principal + miniaturas"). Assim a miniatura mostra a tela inteira, reduzida,
   * e não a página espremida no tamanho da miniatura.
   */
  private tamanhoNatural(id: string): { largura: number; altura: number } | undefined {
    const rt = this.rt.get(id)
    const janela = rt?.espaco?.janela
    let maior: { largura: number; altura: number } | undefined
    for (const e of (janela && this.espacosPorJanela.get(janela)) || []) {
      const r = e.retangulo
      if (e.tipo !== 'conta' || !r) continue
      if (!maior || r.largura * r.altura > maior.largura * maior.altura)
        maior = { largura: r.largura, altura: r.altura }
    }
    return maior ?? rt?.ultimoTamanhoVivo ?? undefined
  }

  async capturarFoto(id: string): Promise<boolean> {
    const rt = this.rt.get(id)
    if (!rt || rt.exibicao !== 'foto' || !rt.espaco?.retangulo) return false
    const { largura, altura } = rt.espaco.retangulo
    if (largura <= 0 || altura <= 0) return false
    const dados = await rt.pagina.capturar(largura, altura, this.tamanhoNatural(id))

    if (!dados) return false
    this.d.emitir('conta.foto', { contaId: id, dados })
    return true
  }

  /** Foto de todas, para salvar em PNG (ação em lote). */
  async fotosDe(ids: readonly string[]): Promise<{ contaId: string; nome: string; dados: Uint8Array }[]> {
    const out: { contaId: string; nome: string; dados: Uint8Array }[] = []
    for (const id of ids) {
      const rt = this.rt.get(id)
      if (!rt) continue
      const dados = await rt.pagina.capturar(0, 0)
      if (dados) out.push({ contaId: id, nome: this.nomeConta(id), dados })
    }
    return out
  }

  private conferirVoltarAFoto(): void {
    const id = this.ativaId
    if (!id) return
    const rt = this.rt.get(id)
    if (!rt || rt.exibicao !== 'viva') return
    if (deveVoltarAFoto(this.config, rt.ultimoUso, this.d.relogio.agora())) {
      this.aoVivoManual.add(`foto:${id}`)
      this.aplicarExibicao(id)
      this.emitirEstado()
    }
  }

  // ======================= som =======================

  silenciar(ligado: boolean): void {
    this.silenciarTudo = ligado
    this.aplicarSom()
    this.emitirEstado()
  }

  private aplicarSom(): void {
    for (const [id, rt] of this.rt) {
      const c = this.conta(id)
      if (c) rt.pagina.definirMudo(contaMuda(this.config, c, this.ativaId, this.silenciarTudo))
    }
  }

  // ======================= ações em lote (RN-180, RN-181) =======================

  async lote(
    ids: readonly string[],
    acao: AcaoLote,
    extra: { zoom?: number | undefined; grupoId?: string | undefined; confirmado?: boolean | undefined } = {},
  ): Promise<Resultado<{ feitas: number }, { excessos: Excesso[] } | string>> {
    const validos = ids.filter((id) => this.conta(id))
    const loteId = `lote:${acao}:${this.d.relogio.agora()}`
    const escalonar = (fn: (id: string) => void) => {
      for (const id of validos)
        this.filaLigar.adicionar({ chave: `${acao}:${id}`, executar: () => fn(id), lote: loteId })
    }
    switch (acao) {
      case 'recarregar':
        escalonar((id) => this.recarregar(id, false))
        break
      case 'recarregarSemCache':
        escalonar((id) => this.recarregar(id, true))
        break
      case 'ligar': {
        if (!extra.confirmado) {
          const excessos = excessosDeLimite(this.jogos, this.contas, new Set(this.rt.keys()), validos)
          if (excessos.length > 0) return falha({ excessos })
        }
        for (const id of validos) {
          const g = this.grupos.find((x) => x.id === this.conta(id)?.grupoId)
          if (g && !g.ligado) this.salvarGrupo({ ...g, ligado: true })
        }
        escalonar((id) => this.ligarConta(id))
        break
      }
      case 'desligar':
        for (const id of validos) this.desligarConta(id)
        break
      case 'silenciar':
      case 'ativarSom':
        for (const id of validos) this.editarConta(id, { som: acao === 'ativarSom' })
        break
      case 'economiaLigar':
      case 'economiaDesligar':
        this.alterarConfig('economia.modoEconomico', acao === 'economiaLigar')
        break
      case 'manter':
      case 'economizar':
        for (const id of validos) this.editarConta(id, { politicaForaTela: acao })
        break
      case 'zoom': {
        const z = extra.zoom ?? this.conta(validos[0] ?? '')?.zoom ?? 1
        for (const id of validos) this.editarConta(id, { zoom: z })
        break
      }
      case 'preencher':
        await this.preencherLogin(validos)
        break
      case 'livesLigar':
      case 'livesDesligar':
        for (const l of this.lives.filter((x) => validos.includes(x.contaId)))
          this.ligarLive(l.id, acao === 'livesLigar')
        break
      case 'otimizar':
        escalonar((id) => this.otimizar(id))
        break
      case 'limparCache':
        for (const id of validos) await this.limparCache(id)
        break
      case 'fotos':
        // Quem salva os arquivos é o adaptador (pede a pasta); aqui só confere.
        break
      case 'mover': {
        if (!extra.grupoId) return falha('grupo')
        let pos = contasDoGrupo(this.contas, extra.grupoId).length
        for (const id of validos) this.moverConta(id, extra.grupoId, pos++)
        break
      }
    }
    this.emitirEstado()
    return ok({ feitas: validos.length })
  }

  // ======================= saúde: internet e suspensão =======================

  /** RN-063: o PC acordou. */
  aoAcordar(): void {
    if (!this.config.queda.recarregarAoAcordar) return
    const esperar = () => {
      if (!this.d.rede.online()) {
        this.d.relogio.depois(PADROES.conferirInternetSeg * 1000, esperar)
        return
      }
      const lote = `suspensao:${this.d.relogio.agora()}`
      for (const id of this.idsLigadas())
        this.filaLigar.adicionar({
          chave: `acordar:${id}`,
          executar: () => this.recarregar(id, false, 'suspensao'),
          lote,
        })
    }
    esperar()
  }

  /** RN-067: confere a cada 10 s; quando a internet volta, recarrega só as que caíram. */
  conferirInternet(): void {
    const online = this.d.rede.online()
    const agora = this.d.relogio.agora()
    if (!online) {
      this.offlineDesde ??= agora
      if (
        !this.avisouSemInternet &&
        agora - this.offlineDesde >= this.config.avisos.semInternetMin * 60_000
      ) {
        this.avisouSemInternet = true
        const min = Math.round((agora - this.offlineDesde) / 60_000)
        this.avisar('sem_internet', null, t('avisos.semInternet', { min }), SEM_INTERNET)
      }
      return
    }
    this.offlineDesde = null
    this.avisouSemInternet = false
    for (const rt of this.rt.values()) if (rt.saude.esperandoInternet()) rt.saude.internetVoltou()
  }

  // ======================= métricas e Painel =======================

  private reagendarMetricas(): void {
    this.timerMetricas?.()
    const seg = this.painelAberto ? PADROES.metricasPainelSeg : PADROES.metricasFundoSeg
    this.timerMetricas = this.d.relogio.aCada(seg * 1000, () => this.coletarMetricas())
  }

  /**
   * Detalhamento do consumo: cada grupo (páginas e lives das contas dele), a interface do HDeck, o desenho
   * das contas (GPU do navegador das contas) e a base desse navegador (processo principal, rede, motor).
   */
  private partesDoConsumo(
    ms: readonly Metrica[],
    pids: ReadonlyMap<number, string>,
    porConta: ReadonlyMap<string, { ramMb: number; cpuPct: number }>,
  ): NonNullable<MetricasEvento['partes']> {
    const somar = (lista: readonly { ramMb: number; cpuPct: number }[]) =>
      lista.reduce((s, x) => ({ ramMb: s.ramMb + x.ramMb, cpuPct: s.cpuPct + x.cpuPct }), {
        ramMb: 0,
        cpuPct: 0,
      })
    const out: NonNullable<MetricasEvento['partes']> = []
    for (const g of [...this.grupos].sort((a, b) => a.ordem - b.ordem)) {
      const ids = this.contas.filter((c) => c.grupoId === g.id && porConta.has(c.id)).map((c) => c.id)
      if (ids.length === 0) continue
      out.push({
        chave: `grupo:${g.id}`,
        nome: g.nome,
        detalhe: t('consumo.ligadas', { n: ids.length }),
        ...somar(ids.map((id) => porConta.get(id)!)),
      })
    }
    const soltas = ms.filter((x) => !pids.has(x.pid))
    const parte = (p: string, nome: string, detalhe: string) => {
      const s = somar(soltas.filter((x) => (x.parte ?? 'interface') === p))
      if (s.ramMb > 0 || s.cpuPct > 0) out.push({ chave: p, nome, detalhe, ...s })
    }
    parte('interface', t('consumo.interface'), t('consumo.interfaceD'))
    parte('gpuContas', t('consumo.gpu'), t('consumo.gpuD'))
    parte('baseContas', t('consumo.base'), t('consumo.baseD'))
    return out
  }

  coletarMetricas(): MetricasEvento {
    const ms = this.d.sistema.metricas()
    const pids = new Map<number, string>()
    for (const [id, rt] of this.rt) {
      const pid = rt.pagina.pid()
      if (pid) pids.set(pid, id)
    }
    // As lives são da conta: o consumo delas entra na conta e aparece também por live.
    const pidsLive = this.controleLives.pidsPorLive()
    const exibida = this.d.lives.exibidaAgora?.()
    if (exibida) pidsLive.set(exibida.pid, exibida.liveId)
    for (const [pid, liveId] of pidsLive) {
      const conta = this.lives.find((l) => l.id === liveId)?.contaId
      if (conta && !pids.has(pid)) pids.set(pid, conta)
    }
    const porConta = metricasPorConta(ms, pids)
    const porLive = metricasPorConta(ms, pidsLive)
    const evento: MetricasEvento = {
      porConta: Object.fromEntries(porConta),
      porLive: Object.fromEntries(porLive),
      total: totais(ms),
      partes: this.partesDoConsumo(ms, pids, porConta),
    }
    this.ultimasMetricas = evento
    this.d.emitir('conta.metricas', evento)
    const agora = this.d.relogio.agora()
    const minuto = Math.floor(agora / 60_000) * 60_000
    if (minuto !== this.ultimoMinutoGravado) {
      this.ultimoMinutoGravado = minuto
      const linhas: LinhaMetrica[] = [...porConta].map(([contaId, m]) => ({
        contaId,
        minuto,
        ramMb: Math.round(m.ramMb),
        cpuPct: Math.round(m.cpuPct * 10) / 10,
        estado: estadoVisivel(this.rt.get(contaId)?.estado ?? estadoInicial),
      }))
      if (linhas.length > 0) this.d.armazem.registrarMetricas(linhas)
      this.conferirContasSemConsumo(porConta, pids, ms.length, agora)
    }
    this.otimizacao.verificarMemoria(new Map([...porConta].map(([id, m]) => [id, m.ramMb])))
    return evento
  }

  private semConsumoAvisadoEm = 0

  /**
   * RN-045: conta ligada que fica sem consumo no painel é um defeito da medição; vai para o registro
   * (no máximo a cada 10 min) com o que falta para achar a causa: o pid da página e se ele foi medido.
   */
  private conferirContasSemConsumo(
    porConta: ReadonlyMap<string, unknown>,
    pids: ReadonlyMap<number, string>,
    medidos: number,
    agora: number,
  ): void {
    if (agora - this.semConsumoAvisadoEm < 10 * 60_000) return
    const faltam = [...this.rt].filter(([id, rt]) => rt.estado.fase === 'rodando' && !porConta.has(id))
    if (faltam.length === 0) return
    this.semConsumoAvisadoEm = agora
    this.d.log.aviso('contas ligadas sem consumo medido', {
      contas: faltam.length,
      ligadas: this.rt.size,
      semPid: faltam.filter(([, rt]) => !rt.pagina.pid()).length,
      pidsConhecidos: pids.size,
      processosMedidos: medidos,
    })
  }

  metricasAtuais(): MetricasEvento {
    return this.ultimasMetricas
  }

  /** Painel direito: consumo da conta na última hora (por minuto), histórico e próxima otimização. */
  detalheConta(id: string): DetalheConta {
    const agora = this.d.relogio.agora()
    return {
      serieHora: this.d.armazem
        .listarMetricas(agora - 3_600_000)
        .filter((l) => l.contaId === id)
        .map((l) => ({ em: l.minuto, ramMb: l.ramMb, cpuPct: l.cpuPct })),
      historico: this.d.armazem
        .listarEventos(agora - 7 * 86_400_000, id)
        .slice(-20)
        .reverse(),
      proximaOtimizacao: this.otimizacao.proximaOtimizacao(id),
    }
  }

  dadosDoPainel(): PainelDados {
    const agora = this.d.relogio.agora()
    const eventos = this.d.armazem.listarEventos(agora - 30 * 86_400_000)
    const metricas = this.d.armazem.listarMetricas(agora - 30 * 86_400_000)
    const pings = this.d.armazem.listarPing(agora - 86_400_000)
    const contas: PainelDados['contas'] = {}
    for (const c of this.contas) {
      const rt = this.rt.get(c.id)
      const r = resumirConta(eventos, c.id, agora, {
        onlineDesde: rt?.onlineDesde ?? null,
        ultimoDado: rt?.saude.ultimoDadoEm() ?? null,
        ramMb: 0,
        cpuPct: 0,
      })
      contas[c.id] = {
        quedasHoje: r.quedasHoje,
        recargasHoje: r.recargasHoje,
        onlineDesde: r.onlineDesde,
        ultimoDado: r.ultimoDado,
      }
    }
    const ping: PainelDados['ping'] = {}
    for (const j of this.jogos) ping[j.id] = resumoPing(pings, j.id, agora)
    const horas30 = new Map<number, { em: number; ramMb: number; cpuPct: number; n: number }>()
    for (const p of serieTotal(metricas, agora - 30 * 86_400_000)) {
      const h = Math.floor(p.em / 3_600_000) * 3_600_000
      const a = horas30.get(h) ?? { em: h, ramMb: 0, cpuPct: 0, n: 0 }
      horas30.set(h, { em: h, ramMb: a.ramMb + p.ramMb, cpuPct: a.cpuPct + p.cpuPct, n: a.n + 1 })
    }
    return {
      serie24h: serieTotal(metricas, agora - 86_400_000),
      serie30d: [...horas30.values()].map((x) => ({
        em: x.em,
        ramMb: x.ramMb / x.n,
        cpuPct: x.cpuPct / x.n,
      })),
      contas,
      ping,
      eventos: eventos.slice(-500),
    }
  }

  // ======================= textos vigiados e login pedido =======================

  private reagendarVarredura(): void {
    this.timerVarredura?.()
    this.varreduraSeg = this.config.avisos.varreduraSeg
    this.timerVarredura = this.d.relogio.aCada(this.varreduraSeg * 1000, () => void this.varrer())
  }

  /** RN-120 a RN-123: inclui contas em foto ou fora da tela. */
  async varrer(): Promise<void> {
    for (const [id, rt] of this.rt) {
      const c = this.conta(id)
      if (!c || rt.estado.fase !== 'rodando') continue
      const textos = textosDaConta(this.textos, c)
      if (textos.length > 0) {
        const procurados = [...new Set(textos.map((x) => normalizar(x.texto)))]
        let achados: string[] = []
        try {
          achados = await rt.pagina.procurarTextos(procurados)
        } catch {
          achados = []
        }
        if (!this.rt.has(id)) continue
        const antes = this.detector.ativos(id)
        const novos = this.detector.atualizar(id, achados)
        for (const n of novos) {
          const original = textos.find((x) => normalizar(x.texto) === n)?.texto ?? n
          this.evento(id, { tipo: 'aviso', chave: `texto:${n}` })
          this.avisar(
            'texto_vigiado',
            id,
            t('avisos.texto', { texto: original, conta: c.nome }),
            `texto:${n}:${id}`,
          )
        }
        for (const sumiu of antes.filter((x) => !achados.map(normalizar).includes(x)))
          this.evento(id, { tipo: 'avisoResolvido', chave: `texto:${sumiu}` })
      }
      const jogo = this.jogoDe(id)
      if (jogo?.seletorPedeLogin) {
        const pede = await rt.pagina.existeSeletor(jogo.seletorPedeLogin).catch(() => false)
        if (pede && !rt.loginPedido) {
          rt.loginPedido = true
          this.evento(id, { tipo: 'aviso', chave: 'login' })
          this.avisar('login_pedido', id, t('avisos.loginPedido', { conta: c.nome }))
        } else if (!pede && rt.loginPedido) {
          rt.loginPedido = false
          this.evento(id, { tipo: 'avisoResolvido', chave: 'login' })
        }
      }
    }
    // Sem emitirEstado aqui: o que muda nesta varredura (eventos e avisos) já avisa a interface. Antes, a
    // varredura (a cada 5 s, com ou sem contas) mandava o estado inteiro de novo sem nada ter mudado.
  }

  salvarTexto(dados: Omit<TextoVigiado, 'id'> & { id?: string | undefined }): TextoVigiado {
    const tx: TextoVigiado = { ...dados, id: dados.id ?? this.d.gerarId() }
    this.textos = [...this.textos.filter((x) => x.id !== tx.id), tx]
    this.d.armazem.salvarTexto(tx)
    this.emitirEstado()
    return tx
  }

  apagarTexto(id: string): void {
    this.textos = this.textos.filter((x) => x.id !== id)
    this.d.armazem.apagarTexto(id)
    this.emitirEstado()
  }

  // ======================= jogos =======================

  salvarJogo(j: Jogo): void {
    this.jogos = [...this.jogos.filter((x) => x.id !== j.id), j]
    this.d.armazem.salvarJogo(j)
    this.emitirEstado()
  }

  apagarJogo(id: string): boolean {
    if (this.contas.some((c) => c.jogoId === id)) return false
    this.jogos = this.jogos.filter((j) => j.id !== id)
    this.d.armazem.apagarJogo(id)
    this.emitirEstado()
    return true
  }

  listarJogos(): Jogo[] {
    return [...this.jogos]
  }

  // ======================= lives =======================

  adicionarLive(contaId: string, plataforma: PlataformaLive, canal: string): Resultado<Live> {
    if (!this.conta(contaId)) return falha('conta')
    const limpo = canal.trim().replace(/^@/, '')
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(limpo)) return falha('canal')
    const l: Live = {
      id: this.d.gerarId(),
      contaId,
      plataforma,
      canal: limpo,
      ligada: true,
      ordem: this.lives.filter((x) => x.contaId === contaId).length,
    }
    this.lives.push(l)
    this.d.armazem.salvarLive(l)
    this.sincronizarLives()
    this.emitirEstado()
    return ok(l)
  }

  removerLive(id: string): void {
    this.lives = this.lives.filter((l) => l.id !== id)
    this.d.armazem.apagarLive(id)
    this.sincronizarLives()
    this.emitirEstado()
  }

  ligarLive(id: string, ligada: boolean): Resultado<true> {
    const l = this.lives.find((x) => x.id === id)
    if (!l) return falha('live')
    if (ligada && !l.ligada && !this.controleLives.cabeMaisUma(l.contaId)) return falha('limite')
    const nova = { ...l, ligada }
    this.lives = this.lives.map((x) => (x.id === id ? nova : x))
    this.d.armazem.salvarLive(nova)
    this.sincronizarLives()
    this.emitirEstado()
    return ok(true)
  }

  mostrarLive(id: string, som: boolean): boolean {
    return this.controleLives.mostrar(id, som)
  }

  esconderLive(id: string): void {
    this.controleLives.esconder(id)
  }

  entrarNaLive(id: string): void {
    const l = this.lives.find((x) => x.id === id)
    if (l) this.d.lives.abrirLogin(l.contaId, l.plataforma)
  }

  /** Depois do login na Twitch/Kick: as lives abertas da conta recarregam já logadas. */
  recarregarLivesDaConta(contaId: string): void {
    this.controleLives.recarregarDaConta(contaId)
  }

  /** "Conectar Twitch/Kick" da janela de lives: login na sessão das lives desta conta. */
  entrarNaPlataforma(contaId: string, plataforma: PlataformaLive): boolean {
    if (!this.conta(contaId)) return false
    this.d.lives.abrirLogin(contaId, plataforma)
    return true
  }

  /**
   * Um link de live (clicado no jogo ou colado na janela de lives) vira live da conta: reconhece Twitch ou
   * Kick pelo endereço, reaproveita a live que já existe e a liga. Aceita também só o nome do canal.
   */
  abrirLinkDeLive(contaId: string, texto: string, plataforma?: PlataformaLive): Resultado<Live> {
    const t = texto.trim()
    let achado: { plataforma: PlataformaLive; canal: string } | null = null
    for (const p of ['twitch', 'kick'] as const) {
      const canal = this.d.lives.canalDaUrl(p, t)
      if (canal) {
        achado = { plataforma: p, canal }
        break
      }
    }
    if (!achado && plataforma && /^@?[A-Za-z0-9_-]{1,60}$/.test(t))
      achado = { plataforma, canal: t.replace(/^@/, '') }
    if (!achado) return falha('canal')
    const existente = this.lives.find(
      (l) =>
        l.contaId === contaId &&
        l.plataforma === achado.plataforma &&
        mesmoCanal(achado.plataforma, l.canal, achado.canal),
    )
    if (existente) {
      if (!existente.ligada) {
        const r = this.ligarLive(existente.id, true)
        if (!r.ok) return falha(r.erro)
      }
      return ok(existente)
    }
    return this.adicionarLive(contaId, achado.plataforma, achado.canal)
  }

  /**
   * RN-103: um link de live que o jogo abriu enquanto o HDeck clicava no cartão do sorteio é do sorteio:
   * não abre a janela de lives (o sorteio corre escondido). true = o link foi usado pelo sorteio.
   */
  linkDoSorteio(contaId: string, url: string): boolean {
    const esperando = this.linkSorteio.get(contaId)
    if (!esperando) return false
    if (!(['twitch', 'kick'] as const).some((p) => this.d.lives.canalDaUrl(p, url))) return false
    this.linkSorteio.delete(contaId)
    esperando(url)
    return true
  }

  /** RN-103: liga a live do sorteio guardando como ela estava (para devolver igual depois). */
  private abrirLiveDoSorteio(contaId: string, url: string): LiveDoSorteio | null {
    let antes: Live | undefined
    for (const p of ['twitch', 'kick'] as const) {
      const canal = this.d.lives.canalDaUrl(p, url)
      if (!canal) continue
      antes = this.lives.find(
        (l) => l.contaId === contaId && l.plataforma === p && mesmoCanal(p, l.canal, canal),
      )
      break
    }
    const r = this.abrirLinkDeLive(contaId, url)
    if (!r.ok) {
      this.d.log.aviso('a live do sorteio não abriu', { erro: String(r.erro) })
      return null
    }
    return { liveId: r.valor.id, existia: antes !== undefined, ligadaAntes: antes?.ligada ?? false }
  }

  /** RN-103: a live que estava aberta continua; a que não estava fecha (e a criada para o sorteio sai). */
  private devolverLiveDoSorteio(l: LiveDoSorteio): void {
    const atual = this.lives.find((x) => x.id === l.liveId)
    if (!atual) return
    if (!l.existia) this.removerLive(l.liveId)
    else if (!l.ligadaAntes && atual.ligada) this.ligarLive(l.liveId, false)
  }

  /** RN-103: sorteios em andamento agora (diagnóstico e testes). */
  sorteiosEmAndamento(): string[] {
    return this.sorteios.emAndamento()
  }

  /** RN-103: lê os sorteios na hora (testes; o normal é na hora em que a conta passa a valer e a cada 5 min). */
  async varrerSorteios(): Promise<void> {
    await this.sorteios.varrer()
  }

  /** "Ligar tudo" / "Desligar tudo" da janela de lives (de uma conta e uma plataforma). */
  ligarLivesDaConta(contaId: string, plataforma: PlataformaLive, ligada: boolean): number {
    let n = 0
    for (const l of this.lives.filter((x) => x.contaId === contaId && x.plataforma === plataforma))
      if (l.ligada !== ligada && this.ligarLive(l.id, ligada).ok) n++
    return n
  }

  async lerLives(): Promise<void> {
    await this.controleLives.lerTodas()
  }

  /**
   * RN-082/RN-092/RN-102: as lives abrem para as contas ligadas e, com "Lives continuam com o jogo desligado",
   * também para as contas desligadas.
   */
  private sincronizarLives(): void {
    const podem = new Set(this.rt.keys())
    for (const c of this.contas) if (c.livesSemJogo) podem.add(c.id)
    this.controleLives.sincronizar(this.lives, podem)
    this.atualizarEnergia()
  }

  // ======================= cofre =======================

  cofreAberto(): boolean {
    return this.trava.aberto()
  }

  cofreDestrancado(): void {
    this.trava.destrancar()
    this.emitirEstado()
  }

  trancarCofre(): void {
    this.trava.trancar()
  }

  usarCofre(): void {
    this.trava.usar()
  }

  mostrarSenha(contaId: string, aoEsconder: () => void): string | null {
    const dados = this.d.cofre.dados(contaId)
    if (!dados) return null
    return this.trava.mostrar(contaId, aoEsconder) ? dados.senha : null
  }

  /** RN-142: só preenche; nunca envia. */
  async preencherLogin(
    ids: readonly string[],
  ): Promise<{ preenchidas: string[]; semLogin: string[]; semCampos: string[] }> {
    const out = { preenchidas: [] as string[], semLogin: [] as string[], semCampos: [] as string[] }
    if (!this.trava.aberto()) return { ...out, semLogin: [...ids] }
    this.trava.usar()
    for (const id of ids) {
      const rt = this.rt.get(id)
      const dados = this.d.cofre.dados(id)
      if (!rt || !dados) {
        out.semLogin.push(id)
        continue
      }
      const seletores = dados.seletores ?? this.jogoDe(id)?.seletoresLogin ?? null
      const okP = await rt.pagina
        .preencherLogin({ usuario: dados.usuario, senha: dados.senha }, seletores)
        .catch(() => false)
      ;(okP ? out.preenchidas : out.semCampos).push(id)
    }
    return out
  }

  // ======================= automações (RN-195) =======================

  automacaoDe(contaId: string): AutomacaoPokeAfk {
    return this.config.automacoes[contaId]?.pokeafk ?? automacaoPokeAfkSchema.parse({})
  }

  estadoAutomacoes(): Record<string, { etapa: string; desde: number }> {
    return Object.fromEntries([...this.automacoes].map(([id, a]) => [id, { etapa: a.etapa, desde: a.desde }]))
  }

  private gravarAutomacao(contaId: string, a: AutomacaoPokeAfk): boolean {
    const todas = { ...this.config.automacoes, [contaId]: { pokeafk: a } }
    return this.alterarConfig('automacoes', todas).ok
  }

  /** Liga/desliga a agenda, muda o horário ou a conta principal. */
  definirAutomacao(
    contaId: string,
    mudanca: { ligada?: boolean; horario?: string; principal?: string },
  ): Resultado<AutomacaoPokeAfk> {
    if (!this.conta(contaId)) return falha('conta')
    const antes = this.automacaoDe(contaId)
    const r = automacaoPokeAfkSchema.safeParse({ ...antes, ...mudanca })
    if (!r.success) return falha('invalido')
    const nova = r.data
    // Agenda ligada agora (ou horário mudado) num horário que já passou hoje: a primeira vez é amanhã
    // (para rodar hoje, "Executar agora").
    const agora = this.d.relogio.agora()
    const mudouAgenda = (nova.ligada && !antes.ligada) || nova.horario !== antes.horario
    if (mudouAgenda && deveRodarAgora({ ...nova, ultimoDia: '' }, agora)) nova.ultimoDia = diaLocal(agora)
    return this.gravarAutomacao(contaId, nova) ? ok(nova) : falha('gravar')
  }

  private conferirAgendaAutomacoes(): void {
    const agora = this.d.relogio.agora()
    for (const [contaId, a] of Object.entries(this.config.automacoes)) {
      if (!this.conta(contaId) || this.automacoes.has(contaId)) continue
      if (!deveRodarAgora(a.pokeafk, agora)) continue
      this.gravarAutomacao(contaId, { ...a.pokeafk, ultimoDia: diaLocal(agora) })
      this.d.log.info('automação agendada começou', { conta: contaId })
      void this.executarAutomacao(contaId)
    }
  }

  pararAutomacao(contaId: string): void {
    const a = this.automacoes.get(contaId)
    if (a) a.parar = true
  }

  /** RN-195: deixa a conta ao vivo na tela (grupo, conta ativa, sem diálogo por cima e com a janela aberta). */
  private mostrarConta(contaId: string): void {
    const c = this.conta(contaId)
    const rt = this.rt.get(contaId)
    if (!c || !rt) return
    if (rt.exibicao !== 'viva') {
      this.d.emitir('comando', { cmd: 'mostrarContas' })
      if (!rt.solta) {
        this.selecionarGrupo(c.grupoId)
        this.ativar(contaId)
      }
    }
    this.d.janelas.mostrar(rt.solta ? `solta:${contaId}` : (rt.espaco?.janela ?? 'principal'))
  }

  /** Roda a rotina da PokeAFK agora (ou pela agenda). false = já estava rodando ou a conta não existe. */
  async executarAutomacao(contaId: string): Promise<boolean> {
    const conta = this.conta(contaId)
    if (!conta || this.automacoes.has(contaId)) return false
    const cfg = this.automacaoDe(contaId)
    const estado = { etapa: 'Começando', desde: this.d.relogio.agora(), parar: false }
    this.automacoes.set(contaId, estado)
    this.aplicarExibicao(contaId)
    const esperar = (ms: number) => new Promise<void>((r) => this.d.relogio.depois(ms, r))
    const paginaViva = () => {
      const rt = this.rt.get(contaId)
      if (!rt) throw new Error('a conta foi desligada')
      return rt.pagina
    }
    // Quem mandou executar (ou a agenda) espera ver o HDeck: o primeiro clique traz a conta para a tela. Depois
    // disso, se a pessoa estiver usando outro programa, o clique espera ela voltar ou largar o PC.
    let forcar = true
    const clicar = async (codigo: string): Promise<boolean> => {
      const ate = this.d.relogio.agora() + ESPERA_MOUSE_MS
      while (!estado.parar) {
        const r = await paginaViva().clicarFisico(codigo, forcar)
        if (r === 'ok' || r === 'semAlvo') {
          forcar = false
          return r === 'ok'
        }
        if (this.d.relogio.agora() >= ate)
          throw new Error('o HDeck não ficou em primeiro plano para o mouse clicar')
        if (r === 'oculta') this.mostrarConta(contaId)
        await esperar(1000)
      }
      return false
    }
    const rotina = new RotinaPokeAfk(
      {
        pagina: async () => {
          if (!this.rt.has(contaId)) this.ligarConta(contaId)
          for (let i = 0; i < 60 && !this.rt.has(contaId); i++) await esperar(1000)
          if (!this.rt.has(contaId)) return null
          this.aplicarExibicao(contaId)
          return {
            executar: <T>(codigo: string, ms?: number) => paginaViva().executar<T>(codigo, ms),
            clicarFisico: clicar,
          }
        },
        recarregar: async () => {
          this.recarregar(contaId, false, 'manual')
          await esperar(5000)
        },
        login: () => {
          if (!this.trava.aberto()) return null
          const dados = this.d.cofre.dados(contaId)
          return dados ? { usuario: dados.usuario, senha: dados.senha } : null
        },
        esperar,
        agora: () => this.d.relogio.agora(),
        etapa: (texto) => {
          estado.etapa = texto
        },
        parar: () => estado.parar,
        log: (msg, extra) => this.d.log.info(`automação: ${msg}`, { conta: contaId, ...extra }),
      },
      cfg.principal.trim() || conta.nome,
    )
    try {
      const r = await rotina.rodar()
      const resumo = resumir(r).slice(0, 2000)
      this.gravarAutomacao(contaId, {
        ...this.automacaoDe(contaId),
        ultimo: { em: this.d.relogio.agora(), ok: r.ok, resumo },
      })
      this.avisar('automacao', contaId, resumo, `automacao:${contaId}:${this.d.relogio.agora()}`)
      return true
    } finally {
      this.automacoes.delete(contaId)
      if (this.rt.has(contaId)) this.aplicarExibicao(contaId)
    }
  }

  // ======================= avisos =======================

  pausarAvisos(ms: number): void {
    this.avisos.pausar(ms)
    this.emitirEstado()
  }

  async testarCanal(canal: 'discord' | 'telegram'): Promise<{ ok: boolean; status: number }> {
    return (canal === 'discord' ? this.filaDiscord : this.filaTelegram).testar(t('avisos.teste'))
  }

  avisoDeTeste(): void {
    this.avisos.emitir({
      tipo: 'caiu',
      contaId: null,
      mensagem: t('avisos.teste'),
      chave: `teste:${this.d.relogio.agora()}`,
    })
  }

  marcarAvisosLidos(): void {
    this.d.armazem.marcarAvisosLidos()
    this.d.locais.selo(0)
    this.emitirEstado()
  }

  listarAvisos(limite: number): Aviso[] {
    return this.d.armazem.listarAvisos(limite)
  }

  private naoLidos(): number {
    return this.d.armazem.listarAvisos(1000).filter((a) => !a.lido).length
  }

  private avisoDaSaude(
    id: string,
    tipo: 'caiu' | 'sem_dados' | 'travou' | 'fechou' | 'site_fora',
    dados: Record<string, string | number>,
  ): void {
    const conta = this.nomeConta(id)
    const jogo = this.jogoDe(id)?.nome ?? ''
    switch (tipo) {
      case 'caiu':
        this.evento(id, { tipo: 'erro', motivo: 'desistiu' })
        this.avisar(
          'caiu',
          id,
          t('avisos.caiu', { conta, n: dados.n ?? 4 }),
          `caiu:${this.jogoDe(id)?.id}`,
          (n) => t('avisos.caiuVarias', { n, jogo }),
        )
        break
      case 'sem_dados':
        this.evento(id, { tipo: 'aviso', chave: 'sem_dados' })
        this.avisar('sem_dados', id, t('avisos.semDados', { conta, min: dados.min ?? 0 }))
        break
      case 'travou':
        this.avisar('travou', id, t('avisos.travou', { conta }))
        break
      case 'fechou':
        this.avisar('travou', id, t('avisos.fechou', { conta, motivo: String(dados.motivo ?? '') }))
        break
      case 'site_fora':
        this.avisar('site_fora', id, t('avisos.siteFora', { jogo, conta }), `site:${this.jogoDe(id)?.id}`)
        break
    }
  }

  private avisar(
    tipo: TipoAviso,
    contaId: string | null,
    mensagem: string,
    chave?: string,
    agrupado?: (n: number) => string,
  ): void {
    this.avisos.emitir({
      tipo,
      contaId,
      mensagem,
      chave: chave ?? `${tipo}:${contaId ?? ''}`,
      titulo: contaId ? this.nomeConta(contaId) : t('app.nome'),
      ...(agrupado ? { agrupado } : {}),
    })
  }

  /** RN-111: "perto do limite de contas". */
  private verificarPertoDoLimite(jogo: Jogo | undefined): void {
    if (!jogo || jogo.limiteContas === null) return
    const ligadas = [...this.rt.keys()].filter((id) => this.conta(id)?.jogoId === jogo.id).length
    if (pertoDoLimite(jogo, ligadas)) {
      if (this.limitesAvisados.has(jogo.id)) return
      this.limitesAvisados.add(jogo.id)
      this.avisar(
        'limite_contas',
        null,
        t('avisos.limite', { jogo: jogo.nome, limite: jogo.limiteContas }),
        `limite:${jogo.id}`,
      )
    } else {
      this.limitesAvisados.delete(jogo.id)
    }
  }

  // ======================= utilidades =======================

  /** RN-055: impede o PC de dormir enquanto houver conta ligada. */
  /**
   * RN-102: o PC não dorme com conta ligada **ou com live aberta** (as lives de contas desligadas, com
   * "Lives continuam com o jogo desligado", também precisam do PC acordado para contar o tempo assistido).
   */
  private atualizarEnergia(): void {
    this.d.sistema.impedirDormir(
      this.config.geral.impedirDormir && (this.rt.size > 0 || this.controleLives.abertas() > 0),
    )
  }

  private precisaVigia(_id: string): boolean {
    const q = this.config.queda
    const jogo = this.jogoDe(_id)
    return q.recarregarQuandoCair || q.avisarSemDadosMin > 0 || (jogo?.dadosContinuos ?? false)
  }

  private evento(id: string, ev: EventoEstado): void {
    const rt = this.rt.get(id)
    if (!rt) return
    const novo = transicionar(rt.estado, ev)
    if (novo === rt.estado) return
    rt.estado = novo
    if (ev.tipo === 'carregou' && estaLigada(novo)) this.aplicarExibicao(id)
    this.emitirEstado()
  }

  private jogoDe(id: string): Jogo | undefined {
    const c = this.conta(id)
    return c ? this.jogos.find((j) => j.id === c.jogoId) : undefined
  }

  /** RN-130/RN-191: o ping de um jogo sai pela rede do grupo da primeira conta ligada dele. */
  private rotaDoJogo(jogoId: string): string | null {
    for (const id of this.rt.keys()) {
      const c = this.conta(id)
      if (c?.jogoId === jogoId) return c.grupoId
    }
    return null
  }

  private jogosLigados(): Jogo[] {
    const ids = new Set([...this.rt.keys()].map((id) => this.conta(id)?.jogoId))
    return this.jogos.filter((j) => ids.has(j.id))
  }

  private nomeConta(id: string): string {
    return this.conta(id)?.nome ?? id
  }

  private nomePlataforma(p: PlataformaLive): string {
    return t(p === 'twitch' ? 'lives.twitch' : 'lives.kick')
  }

  private formatarMb(mb: number): string {
    return t('comum.gb', { n: String(Math.round((mb / 1024) * 10) / 10).replace('.', ',') })
  }

  private salvarGrupo(g: Grupo): void {
    this.grupos = this.grupos.some((x) => x.id === g.id)
      ? this.grupos.map((x) => (x.id === g.id ? g : x))
      : [...this.grupos, g]
    this.d.armazem.salvarGrupo(g)
  }

  private substituirConta(c: Conta): void {
    this.contas = this.contas.map((x) => (x.id === c.id ? c : x))
    this.d.armazem.salvarConta(c)
  }

  /**
   * Junta vários pedidos de "estado mudou" num só envio, e só envia se o estado mudou mesmo: cada envio
   * redesenha a interface inteira (ela troca o estado todo), e vários pedidos não mudam nada visível.
   * Também é aqui que os sorteios conferem quais contas valem agora (RN-103): toda mudança passa por aqui.
   */
  private emitirEstado(): void {
    if (this.emitirAgendado) return
    this.emitirAgendado = true
    this.d.relogio.depois(30, () => {
      this.emitirAgendado = false
      this.sorteios.sincronizar()
      const s = this.snapshot()
      const texto = JSON.stringify(s)
      if (texto === this.ultimoEstadoEmitido) return
      this.ultimoEstadoEmitido = texto
      this.d.emitir('estado', s)
    })
  }
}
