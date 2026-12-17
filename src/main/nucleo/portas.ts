/**
 * Portas: tudo o que o núcleo precisa do mundo de fora (Seção 4.1, ADR 0009).
 * O núcleo nunca importa `electron`; os adaptadores implementam estas interfaces.
 */
import type { Config } from '@shared/config/esquema.ts'
import type {
  Aviso,
  Conta,
  EventoConta,
  Grupo,
  Jogo,
  Live,
  PlataformaLive,
  TextoVigiado,
} from '@shared/tipos/dominio.ts'
import type { EstadoCanal } from './lives/estado-canal.ts'
import type { QualidadeLive } from './lives/qualidade.ts'
import type { ResultadoChat, ResultadoSeguir, SorteioLido } from './lives/sorteio.ts'

export type Cancelar = () => void

export interface Relogio {
  agora(): number
  /** Chama `fn` uma vez depois de `ms`. */
  depois(ms: number, fn: () => void): Cancelar
  /** Chama `fn` a cada `ms`. */
  aCada(ms: number, fn: () => void): Cancelar
}

export type Retangulo = { x: number; y: number; largura: number; altura: number }

/** Como a página de uma conta aparece agora. */
export type Exibicao =
  | { modo: 'viva'; retangulo: Retangulo; janela: string }
  | { modo: 'foto' }
  | { modo: 'fora' }

export type EventosPagina = {
  /** A página começou a carregar (as conexões antigas morreram). */
  comecouCarregar(): void
  carregou(urlAtual: string): void
  falhouCarregar(codigo: number, descricao: string): void
  statusPrincipal(status: number): void
  travou(): void
  respondeu(): void
  processoMorreu(motivo: string): void
  wsAbriu(id: string, url: string): void
  wsFechou(id: string): void
  dadoRecebido(wsId: string | null): void
  navegou(url: string): void
  devtools(aberto: boolean): void
  tituloMudou(titulo: string): void
  /** O usuário clicou ou digitou na página (RN-043, RN-053). */
  interagiu(): void
}

/**
 * RN-195: clique com o mouse real. 'semAlvo' = o botão não está na tela; 'oculta' = a conta precisa ser mostrada
 * antes; 'semFoco' = outro programa está na frente. Só em 'ok' houve clique.
 */
export type ResultadoClique = 'ok' | 'semAlvo' | 'oculta' | 'semFoco'

export interface PaginaConta {
  carregar(url: string): void
  recarregar(semCache: boolean): void
  /** RN-058: abre a mesma página num processo novo (solta a memória acumulada; login fica). */
  renovarProcesso(): void
  fechar(): void
  urlAtual(): string
  exibir(exibicao: Exibicao): void
  definirMudo(mudo: boolean): void
  definirZoom(fator: number): void
  /** true = deixar o Chromium desacelerar (política Economizar fora da tela). */
  definirEstrangulamento(estrangular: boolean): void
  /** Liga/desliga o vigia de rede (CDP). */
  vigiar(ligado: boolean): void
  /** Foto que cabe em largura × altura. Com `natural`, a página é desenhada nesse tamanho e reduzida (sem distorcer). */
  capturar(
    largura: number,
    altura: number,
    natural?: { largura: number; altura: number },
  ): Promise<Uint8Array | null>
  pid(): number | null
  /** Procura os textos (já normalizados) no DOM, num mundo isolado; devolve os encontrados. */
  procurarTextos(textos: string[]): Promise<string[]>
  /** Preenche sem enviar (RN-142). */
  preencherLogin(dados: DadosLogin, seletores: { usuario: string; senha: string } | null): Promise<boolean>
  existeSeletor(seletor: string): Promise<boolean>
  /** RN-195: roda um script das automações (mundo isolado, como clique da pessoa) e devolve o resultado. */
  executar<T>(codigo: string, timeoutMs?: number): Promise<T>
  /** RN-195: leva o mouse real do Windows até o ponto do script e clica; `forcar` traz o HDeck para a frente. */
  clicarFisico(codigo: string, forcar: boolean): Promise<ResultadoClique>
  /** RN-103: sorteios das lives que o jogo mostra (só lê); null = o jogo não tem sorteios. */
  lerSorteios(): Promise<SorteioLido[] | null>
  /** RN-103: clica no cartão do sorteio (abre a live dele); true se o cartão estava lá. */
  clicarSorteio(indice: number): Promise<boolean>
  limparCache(): Promise<void>
  abrirDevtools(): void
  telaCheia(): void
}

export type DadosLogin = { usuario: string; senha: string }

export interface FabricaPaginas {
  criar(conta: Conta, eventos: EventosPagina): PaginaConta
  /** Apaga a sessão da conta do disco (RN-015). */
  apagarSessao(contaId: string): Promise<void>
}

export type EventosLive = {
  carregou(url: string): void
  navegou(url: string): void
  morreu(): void
  /** A janela da live foi fechada por fora (não pelo controle): a página não serve mais. */
  fechadaPorFora?(): void
  /** RN-093/RN-094: o que aconteceu com a qualidade deste carregamento. */
  qualidade?(q: QualidadeLive): void
}

export interface PaginaLive {
  /** `qualidade`: modo das Configurações ('minima', '160p'… ou 'auto'), sempre o vigente. */
  carregar(url: string, qualidade: string): void
  fechar(): void
  lerEstado(): Promise<EstadoLidoLive>
  /** RN-090: clica no botão de resgatar bônus, se estiver lá e habilitado; true se clicou. */
  resgatarBonus(): Promise<boolean>
  /** RN-103: escreve o texto no chat da live e envia. */
  enviarNoChat(texto: string): Promise<ResultadoChat>
  /** RN-103: segue o canal da live se ainda não segue. */
  seguirCanal(): Promise<ResultadoSeguir>
  mostrar(somLigado: boolean): void
  esconder(): void
  definirEconomico(ligado: boolean): void
  pid(): number | null
}

/**
 * O que a página da live mostra (RN-096). `tocando` = vídeo ao vivo tocando (duração sem fim); `gravado` = vídeo
 * gravado tocando (o que a Twitch e a Kick tocam na página do canal depois que a live acaba).
 */
export type EstadoLidoLive = {
  aoVivo: boolean
  offline: boolean
  pedeLogin: boolean
  tocando: boolean
  gravado?: boolean | undefined
}

export interface FabricaLives {
  criar(live: Live, eventos: EventosLive): PaginaLive
  urlDoCanal(plataforma: PlataformaLive, canal: string): string
  canalDaUrl(plataforma: PlataformaLive, url: string): string | null
  /** Login da Twitch/Kick na sessão das lives desta conta (RN-081). */
  abrirLogin(contaId: string, plataforma: PlataformaLive): void
  /** Live aberta na janela de lives agora (processo dela), para o consumo contar na conta e na live. */
  exibidaAgora?(): { liveId: string; pid: number } | null
  /**
   * RN-096: o estado público do canal (página pública da Twitch, API pública da Kick), sem login e sem a
   * página da live; null = não deu para saber.
   */
  estadoDoCanal?(plataforma: PlataformaLive, canal: string, contaId: string): Promise<EstadoCanal>
}

export type LinhaMetrica = { contaId: string; minuto: number; ramMb: number; cpuPct: number; estado: string }
export type LinhaPing = { jogoId: string; em: number; ms: number | null; status: number }

export interface Armazem {
  listarJogos(): Jogo[]
  salvarJogo(j: Jogo): void
  apagarJogo(id: string): void
  listarGrupos(): Grupo[]
  salvarGrupo(g: Grupo): void
  apagarGrupo(id: string): void
  listarContas(): Conta[]
  salvarConta(c: Conta): void
  apagarConta(id: string): void
  /** RN-018: o link em que a conta estava (null = nunca abriu; usa o endereço cadastrado). */
  ultimaUrl(contaId: string): string | null
  salvarUltimaUrl(contaId: string, url: string | null): void
  /** RN-033: se a conta estava ligada (sem registro = segue o grupo, como antes desta regra). */
  listarLigadas(): Record<string, boolean>
  marcarLigada(contaId: string, ligada: boolean): void
  listarLives(): Live[]
  salvarLive(l: Live): void
  apagarLive(id: string): void
  listarTextos(): TextoVigiado[]
  salvarTexto(t: TextoVigiado): void
  apagarTexto(id: string): void
  registrarAviso(a: Aviso): void
  listarAvisos(limite: number): Aviso[]
  marcarAvisosLidos(): void
  registrarEvento(e: EventoConta): void
  listarEventos(desde: number, contaId?: string): EventoConta[]
  registrarMetricas(linhas: LinhaMetrica[]): void
  listarMetricas(desde: number): LinhaMetrica[]
  registrarPing(p: LinhaPing): void
  listarPing(desde: number): LinhaPing[]
  /** RN-163 */
  aplicarRetencao(agora: number): void
  transacao<T>(fn: () => T): T
}

export interface ArmazemConfig {
  ler(): Config
  gravar(c: Config): void
}

export type PedidoHttp = { url: string; corpo: unknown }
export type RespostaHttp = { status: number; esperarSeg: number | null }

export interface ClienteHttp {
  postar(p: PedidoHttp): Promise<RespostaHttp>
  /** RN-130/RN-191: `rota` = grupo cuja rede leva o pedido (o mesmo proxy das contas dele); null = direto. */
  medir(url: string, rota?: string | null): Promise<{ ms: number | null; status: number }>
}

export interface Rede {
  online(): boolean
}

export interface CanaisLocais {
  notificar(aviso: Aviso, titulo: string): void
  tocarSom(): void
  selo(naoLidos: number): void
  piscar(): void
}

/** Medida de um processo. `parte` diz de onde ele é (para o detalhamento do consumo). */
export type Metrica = { pid: number; ramMb: number; cpuPct: number; parte?: ParteConsumo }
export type ParteConsumo = 'interface' | 'gpuContas' | 'baseContas'

export interface Sistema {
  impedirDormir(ligado: boolean): void
  metricas(): Metrica[]
}

export type Seletores = { usuario: string; senha: string }

/** Cofre já decifrado (Seção 10). Devolve null com o cofre trancado. */
export interface CofreLogins {
  aberto(): boolean
  dados(contaId: string): (DadosLogin & { seletores: Seletores | null }) | null
  contasComLogin(): string[]
  apagar(contaId: string): void
}

export interface Log {
  info(msg: string, dados?: Record<string, unknown>): void
  aviso(msg: string, dados?: Record<string, unknown>): void
  erro(msg: string, dados?: Record<string, unknown>): void
}
