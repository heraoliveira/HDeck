import type { EstadoCanal } from '../../src/main/nucleo/lives/estado-canal.ts'
import type { ResultadoChat, ResultadoSeguir, SorteioLido } from '../../src/main/nucleo/lives/sorteio.ts'
import type {
  CanaisLocais,
  ClienteHttp,
  CofreLogins,
  DadosLogin,
  EstadoLidoLive,
  EventosLive,
  EventosPagina,
  Exibicao,
  FabricaLives,
  FabricaPaginas,
  Log,
  Metrica,
  PaginaConta,
  PaginaLive,
  PedidoHttp,
  Rede,
  RespostaHttp,
  ResultadoClique,
  Seletores,
  Sistema,
} from '../../src/main/nucleo/portas.ts'
import type { Aviso, Conta, Live, PlataformaLive } from '../../src/shared/tipos/dominio.ts'

let pidSeq = 1000

export class PaginaFalsa implements PaginaConta {
  url: string
  carregamentos: string[] = []
  recargas: { semCache: boolean }[] = []
  fechada = false
  exibicao: Exibicao = { modo: 'fora' }
  mudo = false
  zoom = 1
  estrangulada = false
  vigiando = false
  capturas = 0
  textosNaTela: string[] = []
  campos: DadosLogin | null = null
  enviou = false
  temCampos = true
  seletoresExistentes = new Set<string>()
  cacheLimpo = 0
  devtoolsAbertas = 0
  emTelaCheia = 0
  readonly meuPid = pidSeq++
  /** RN-195: o que os scripts das automações fazem nesta página falsa. */
  executor: ((codigo: string) => unknown) | null = null
  scripts: string[] = []
  /** RN-195: o mouse real nesta página falsa. */
  mouse: ((codigo: string, forcar: boolean) => ResultadoClique) | null = null
  cliques: { codigo: string; forcar: boolean }[] = []

  constructor(
    readonly conta: Conta,
    readonly ev: EventosPagina,
  ) {
    this.url = conta.url
  }

  carregar(url: string): void {
    this.url = url
    this.carregamentos.push(url)
  }
  recarregar(semCache: boolean): void {
    this.recargas.push({ semCache })
  }
  renovacoes = 0
  renovarProcesso(): void {
    this.renovacoes++
  }
  fechar(): void {
    this.fechada = true
  }
  urlAtual(): string {
    return this.url
  }
  exibir(e: Exibicao): void {
    this.exibicao = e
  }
  definirMudo(m: boolean): void {
    this.mudo = m
  }
  definirZoom(f: number): void {
    this.zoom = f
  }
  definirEstrangulamento(e: boolean): void {
    this.estrangulada = e
  }
  vigiar(l: boolean): void {
    this.vigiando = l
  }
  ultimaCaptura: { largura: number; altura: number; natural?: { largura: number; altura: number } } | null =
    null
  async capturar(
    largura = 0,
    altura = 0,
    natural?: { largura: number; altura: number },
  ): Promise<Uint8Array | null> {
    this.capturas++
    this.ultimaCaptura = { largura, altura, ...(natural ? { natural } : {}) }
    return new Uint8Array([1, 2, 3])
  }
  pid(): number | null {
    return this.fechada ? null : this.meuPid
  }
  async procurarTextos(textos: string[]): Promise<string[]> {
    return textos.filter((t) => this.textosNaTela.some((x) => x.toLowerCase().includes(t)))
  }
  async preencherLogin(dados: DadosLogin, _s: Seletores | null): Promise<boolean> {
    if (!this.temCampos) return false
    this.campos = dados
    return true
  }
  /** RN-103: sorteios que o jogo falso mostra (null = o jogo não tem sorteios). */
  sorteios: SorteioLido[] | null = null
  cliquesSorteio: number[] = []
  /** Link que o clique no cartão abre (o motor recebe como pop-up); null = o clique não abre nada. */
  aoClicarSorteio: ((indice: number) => void) | null = null
  /** Quantas vezes o painel de sorteios foi lido, e quando (relógio do teste). */
  leiturasSorteio: number[] = []
  /** Leitura lenta (testa leituras sobrepostas): enquanto não for resolvida, a leitura não termina. */
  segurarLeitura: Promise<void> | null = null
  agora: () => number = () => 0
  async lerSorteios(): Promise<SorteioLido[] | null> {
    this.leiturasSorteio.push(this.agora())
    if (this.segurarLeitura) await this.segurarLeitura
    return this.sorteios ? this.sorteios.map((x) => ({ ...x })) : null
  }
  async clicarSorteio(indice: number): Promise<boolean> {
    this.cliquesSorteio.push(indice)
    if (!this.sorteios?.[indice]) return false
    this.aoClicarSorteio?.(indice)
    return true
  }
  async executar<T>(codigo: string): Promise<T> {
    if (this.fechada) throw new Error('página fechada')
    this.scripts.push(codigo)
    return (this.executor ? this.executor(codigo) : null) as T
  }
  async clicarFisico(codigo: string, forcar: boolean): Promise<ResultadoClique> {
    if (this.fechada) throw new Error('página fechada')
    this.cliques.push({ codigo, forcar })
    return this.mouse ? this.mouse(codigo, forcar) : 'semAlvo'
  }
  async existeSeletor(s: string): Promise<boolean> {
    return this.seletoresExistentes.has(s)
  }
  async limparCache(): Promise<void> {
    this.cacheLimpo++
  }
  abrirDevtools(): void {
    this.devtoolsAbertas++
  }
  telaCheia(): void {
    this.emTelaCheia++
  }
}

export class FabricaPaginasFalsa implements FabricaPaginas {
  paginas = new Map<string, PaginaFalsa>()
  todas: PaginaFalsa[] = []
  sessoesApagadas: string[] = []
  criar(conta: Conta, ev: EventosPagina): PaginaConta {
    const p = new PaginaFalsa(conta, ev)
    this.paginas.set(conta.id, p)
    this.todas.push(p)
    return p
  }
  async apagarSessao(id: string): Promise<void> {
    this.sessoesApagadas.push(id)
  }
  de(id: string): PaginaFalsa {
    const p = this.paginas.get(id)
    if (!p) throw new Error(`sem página ${id}`)
    return p
  }
}

export class PaginaLiveFalsa implements PaginaLive {
  carregamentos: { url: string; qualidade: string }[] = []
  fechada = false
  visivel = false
  som = false
  economico = false
  estadoLido: EstadoLidoLive = { aoVivo: true, offline: false, pedeLogin: false, tocando: true }
  /** Faz a próxima leitura falhar (erro de comunicação com a página). */
  falhar: Error | null = null
  /** Segura as leituras até `soltar()` (leitura lenta, para testar respostas atrasadas). */
  segurar = false
  leituras = 0
  private presas: (() => void)[] = []
  readonly meuPid = pidSeq++
  constructor(
    readonly live: Live,
    readonly ev: EventosLive,
  ) {}
  carregar(url: string, qualidade: string): void {
    this.carregamentos.push({ url, qualidade })
  }
  fechar(): void {
    this.fechada = true
  }
  bonusDisponivel = false
  bonusProcurado = 0
  bonusResgatados = 0
  async resgatarBonus(): Promise<boolean> {
    this.bonusProcurado++
    if (!this.bonusDisponivel) return false
    this.bonusDisponivel = false
    this.bonusResgatados++
    return true
  }
  /** RN-103: mensagens enviadas no chat; `chat` = o que a próxima tentativa responde. */
  mensagens: string[] = []
  chat: ResultadoChat = 'enviado'
  async enviarNoChat(texto: string): Promise<ResultadoChat> {
    if (this.chat === 'enviado') {
      this.mensagens.push(texto)
      this.passos.push(texto)
    }
    return this.chat
  }
  /** RN-103: a conta segue o canal? `seguidas` = quantas vezes o HDeck clicou em seguir. */
  segue = true
  seguidas = 0
  /** Ordem do que o HDeck fez no chat ("seguir", "!sorteio"), para conferir que seguir vem antes. */
  passos: string[] = []
  async seguirCanal(): Promise<ResultadoSeguir> {
    if (this.segue) return 'ja_segue'
    this.seguidas++
    this.segue = true
    this.passos.push('seguir')
    return 'seguiu'
  }
  async lerEstado(): Promise<EstadoLidoLive> {
    this.leituras++
    if (this.segurar) await new Promise<void>((r) => this.presas.push(r))
    if (this.falhar) throw this.falhar
    return this.estadoLido
  }
  soltar(): void {
    for (const r of this.presas.splice(0)) r()
  }
  mostrar(som: boolean): void {
    this.visivel = true
    this.som = som
  }
  esconder(): void {
    this.visivel = false
    this.som = false
  }
  definirEconomico(l: boolean): void {
    this.economico = l
  }
  /** Simula a janela destruída por fora: o pid lança, como no Electron. */
  pidLanca = false
  pid(): number | null {
    if (this.pidLanca) throw new TypeError('Object has been destroyed')
    return this.fechada ? null : this.meuPid
  }
}

export class FabricaLivesFalsa implements FabricaLives {
  criadas: PaginaLiveFalsa[] = []
  logins: string[] = []
  criar(live: Live, ev: EventosLive): PaginaLive {
    const p = new PaginaLiveFalsa(live, ev)
    this.criadas.push(p)
    return p
  }
  urlDoCanal(p: PlataformaLive, canal: string): string {
    return p === 'twitch' ? `https://www.twitch.tv/${canal}` : `https://kick.com/${canal}`
  }
  canalDaUrl(p: PlataformaLive, url: string): string | null {
    try {
      const u = new URL(url)
      // Endereço da Kick é só da Kick; o resto (Twitch, live falsa) vale para a Twitch, como antes.
      if (u.hostname.includes('kick') !== (p === 'kick')) return null
      return u.pathname.split('/').filter(Boolean)[0] ?? null
    } catch {
      return null
    }
  }
  abrirLogin(contaId: string, plataforma: PlataformaLive): void {
    this.logins.push(`${contaId}:${plataforma}`)
  }
  /** RN-096: o que a consulta pública do canal responde (null = não deu para saber). */
  estadoCanal: EstadoCanal = null
  consultasCanal: string[] = []
  /** RN-191: de que conta (rede do grupo) cada consulta saiu. */
  consultasDaConta: string[] = []
  async estadoDoCanal(p: PlataformaLive, canal: string, contaId = ''): Promise<EstadoCanal> {
    this.consultasCanal.push(`${p}:${canal}`)
    this.consultasDaConta.push(contaId)
    return this.estadoCanal
  }
  abertas(): PaginaLiveFalsa[] {
    return this.criadas.filter((p) => !p.fechada)
  }
  ultimaDe(liveId: string): PaginaLiveFalsa | undefined {
    return [...this.criadas].reverse().find((p) => p.live.id === liveId)
  }
}

export class HttpFalso implements ClienteHttp {
  pedidos: PedidoHttp[] = []
  respostas: RespostaHttp[] = []
  padrao: RespostaHttp = { status: 204, esperarSeg: null }
  medicoes: { ms: number | null; status: number }[] = []
  async postar(p: PedidoHttp): Promise<RespostaHttp> {
    this.pedidos.push(p)
    return this.respostas.shift() ?? this.padrao
  }
  /** RN-191: por qual grupo cada ping saiu (null = direto). */
  rotas: (string | null)[] = []
  async medir(_url: string, rota: string | null = null): Promise<{ ms: number | null; status: number }> {
    this.rotas.push(rota)
    return this.medicoes.shift() ?? { ms: 100, status: 200 }
  }
}

export class RedeFalsa implements Rede {
  ligada = true
  online(): boolean {
    return this.ligada
  }
}

export class LocaisFalsos implements CanaisLocais {
  notificacoes: { aviso: Aviso; titulo: string }[] = []
  sons = 0
  selos: number[] = []
  piscadas = 0
  notificar(aviso: Aviso, titulo: string): void {
    this.notificacoes.push({ aviso, titulo })
  }
  tocarSom(): void {
    this.sons++
  }
  selo(n: number): void {
    this.selos.push(n)
  }
  piscar(): void {
    this.piscadas++
  }
}

export class SistemaFalso implements Sistema {
  acordado = false
  ms: Metrica[] = []
  impedirDormir(l: boolean): void {
    this.acordado = l
  }
  metricas(): Metrica[] {
    return this.ms
  }
}

export class CofreFalso implements CofreLogins {
  logins = new Map<string, DadosLogin & { seletores: Seletores | null }>()
  senhaMestra = false
  trancado = false
  aberto(): boolean {
    return !this.trancado
  }
  dados(id: string) {
    return this.trancado ? null : (this.logins.get(id) ?? null)
  }
  contasComLogin(): string[] {
    return [...this.logins.keys()]
  }
  apagar(id: string): void {
    this.logins.delete(id)
  }
  senhaMestraLigada(): boolean {
    return this.senhaMestra
  }
  trancar(): void {
    this.trancado = true
  }
}

export const logMudo: Log = { info: () => {}, aviso: () => {}, erro: () => {} }
