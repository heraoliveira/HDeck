/**
 * Composição do HDeck (Seção 4.1): flags, instância única, núcleo e adaptadores.
 * Nenhuma regra de negócio aqui: só monta as peças e liga o IPC.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { type Config, configPadrao } from '@shared/config/esquema.ts'
import { type Comando, comandoDaTecla, mapaDeAtalhos } from '@shared/dados/atalhos.ts'
import { catalogoDeJogos } from '@shared/dados/catalogo.ts'
import { t } from '@shared/i18n/index.ts'
import { type Evento, eventoIpc, type ProxyEntrada } from '@shared/ipc/contrato.ts'
import type { Conta, Grupo, PlataformaLive } from '@shared/tipos/dominio.ts'
import { lerTextoProxy } from '@shared/util/proxy.ts'
import { urlSemParametros } from '@shared/util/texto.ts'
import {
  app,
  BrowserWindow,
  dialog,
  type Input,
  Menu,
  nativeTheme,
  net,
  protocol,
  safeStorage,
  session,
  shell,
} from 'electron'
import { Bandeja } from './adaptadores/electron/bandeja.ts'
import { instalarEndurecimento } from './adaptadores/electron/endurecimento.ts'
import { GerenciadorJanelas } from './adaptadores/electron/janelas.ts'
import { FabricaLivesElectron, janelasDasLives, LiveNaJanela } from './adaptadores/electron/live-offscreen.ts'
import {
  type Perguntador,
  PerguntadorDeTeste,
  PerguntadorNativo,
} from './adaptadores/electron/perguntador.ts'
import { redeDasContas, sessaoDaRede } from './adaptadores/electron/rede-lives.ts'
import { scriptEnsinar } from './adaptadores/electron/scripts-pagina.ts'
import {
  CanaisLocaisElectron,
  ouvirEnergia,
  redeElectron,
  SistemaElectron,
} from './adaptadores/electron/sistema.ts'
import { ArmazemSqlite } from './adaptadores/node/armazem-sqlite.ts'
import { exportarBackup, importarBackup } from './adaptadores/node/backup.ts'
import { Cofre } from './adaptadores/node/cofre.ts'
import { ConfigArquivo } from './adaptadores/node/config-arquivo.ts'
import { ClienteHttpFetch } from './adaptadores/node/http.ts'
import { criarLog } from './adaptadores/node/log.ts'
import { enderecoDaPlaca, PARECE_WIFI } from './adaptadores/node/ponte-proxy.ts'
import { RedesDosGrupos } from './adaptadores/node/redes.ts'
import { RestosApagados } from './adaptadores/node/restos.ts'
import { VigiaWifi } from './adaptadores/node/wifi.ts'
import { ConexaoWifi, ErroWifi } from './adaptadores/node/wifi-conexao.ts'
import { Atualizador } from './adaptadores/updater.ts'
import { ClienteMotor } from './adaptadores/webview2/cliente-motor.ts'
import { apagarParticoesAntigas, FabricaPaginasWebView2 } from './adaptadores/webview2/pagina-webview2.ts'
import { type Manipuladores, registrarIpc } from './ipc/roteador.ts'
import { sugerirJogo } from './nucleo/contas/contas.ts'
import {
  aoFecharJanela,
  iniciarEscondido,
  opcoesDeInicio,
  precisaConfirmarSaida,
} from './nucleo/geral/geral.ts'
import { Motor } from './nucleo/motor.ts'
import { podeReabrir } from './nucleo/painel/painel.ts'
import type { Relogio } from './nucleo/portas.ts'
import {
  descreverDispositivo,
  type PerfilDispositivo,
  perfilDispositivo,
  scriptDispositivo,
} from './nucleo/rede/dispositivo.ts'
import { argumentosDaRede, chaveDoAmbiente, proxySemSenha } from './nucleo/rede/proxy.ts'
import { userAgentLimpo } from './nucleo/seguranca/politicas.ts'

const modoTeste = process.env.HDECK_TESTE === '1'
if (process.env.HDECK_DADOS) app.setPath('userData', process.env.HDECK_DADOS)
app.setName('HDeck')
// Barra de tarefas: o app instalado usa o id dele; fora dele (desenvolvimento, testes) usa outro, para o
// Windows não misturar com o electron.exe e mostrar o ícone do Electron no lugar do HDeck.
const ID_APP = app.isPackaged && process.env.HDECK_TESTE !== '1' ? 'br.hera.hdeck' : 'br.hera.hdeck.dev'
app.setAppUserModelId(ID_APP)
process.env.HDECK_AUMID = ID_APP // o motor das páginas usa o mesmo id (pop-ups agrupam com o HDeck)
// Toda janela leva o ícone do HDeck também para a barra de tarefas (fixar, reabrir), não só no título.
app.on('browser-window-created', (_e, w) => {
  const icone = app.isPackaged ? process.execPath : join(import.meta.dirname, '..', '..', 'build', 'icon.ico')
  w.setAppDetails({
    appId: ID_APP,
    appIconPath: icone,
    appIconIndex: 0,
    relaunchCommand: `"${process.execPath}"`,
    relaunchDisplayName: 'HDeck',
  })
})
const pastaDados = app.getPath('userData')
mkdirSync(pastaDados, { recursive: true })

/** Onde está o motor das páginas (ADR 0014): junto do app instalado, ou o publicado na pasta do projeto. */
function caminhoDoMotor(): string {
  if (process.env.HDECK_MOTOR) return process.env.HDECK_MOTOR
  return app.isPackaged
    ? join(process.resourcesPath, 'motor', 'hdeck-motor.exe')
    : join(import.meta.dirname, '..', '..', 'motor-paginas', 'publicado', 'hdeck-motor.exe')
}

// Mesmas flags de antes, agora no navegador das contas: sem estrangular timers de página escondida
// ou coberta (ADR 0002) e sem os processos e serviços que só gastam memória (ADR 0013).
const ARGUMENTOS_WEBVIEW2 = [
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  // Barras de rolagem por cima do conteúdo: aparecer ou sumir não muda a largura da página (o jogo não fica
  // "tremendo" num tamanho em que a barra liga e desliga sem parar).
  '--enable-features=msOverlayScrollbarWinStyle,OverlayScrollbar',
  '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,BackForwardCache,SpareRendererForSitePerProcess,MediaRouter,OptimizationHints,Translate,AutofillServerCommunication,msSmartScreenProtection,msEdgeShoppingUI',
].join(' ')

/**
 * Perfis das contas: um navegador por grupo, com e sem aceleração por hardware (RN-020/RN-192), e as pastas
 * antigas de antes dos grupos terem navegador próprio (ver Ambientes.cs).
 */
const pastasSessoes = (): string[] =>
  readdirSync(pastaDados, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^WebView2(-|$)/.test(d.name))
    .map((d) => join(pastaDados, d.name, 'EBWebView'))
    .filter((p) => existsSync(p))

// ---------- Flags do Chromium (Seção 5.2, ADR 0002) ----------
// Sem isto, páginas escondidas são estranguladas: timers a 1/s e depois 1/min, e janelas cobertas param.
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
// Memória (ADR 0013): iframes de anúncio e de terceiros dividem o processo da página do jogo
// (sem um processo por site), sem cache de páginas antigas e sem processo reserva.
app.commandLine.appendSwitch('disable-site-isolation-trials')
app.commandLine.appendSwitch(
  'disable-features',
  'CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,IsolateOrigins,site-per-process,BackForwardCache,SpareRendererForSitePerProcess,MediaRouter,OptimizationHints,Translate,AutofillServerCommunication',
)

const arquivoConfig = new ConfigArquivo(join(pastaDados, 'config.json'))
if (!arquivoConfig.ler().avancado.aceleracaoHardware) app.disableHardwareAcceleration() // vale ao reiniciar

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
])

// RN-172: só uma cópia.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  iniciar().catch((e: unknown) => {
    // Uma falha ao abrir não pode deixar o HDeck rodando escondido, sem janela: avisa e fecha.
    console.error(e)
    dialog.showErrorBox('HDeck', `O HDeck não conseguiu abrir.\n\n${String((e as Error)?.message ?? e)}`)
    app.exit(1)
  })
}

/** Relógio real. No modo de teste, HDECK_TESTE_ACELERAR=N faz o tempo do núcleo andar N vezes mais rápido. */
const acelerar = modoTeste ? Math.max(1, Number(process.env.HDECK_TESTE_ACELERAR ?? 1)) : 1
const inicioRelogio = Date.now()
const relogioReal: Relogio = {
  agora: () => (acelerar === 1 ? Date.now() : inicioRelogio + (Date.now() - inicioRelogio) * acelerar),
  depois: (ms, fn) => {
    const h = setTimeout(fn, ms / acelerar)
    return () => clearTimeout(h)
  },
  aCada: (ms, fn) => {
    const h = setInterval(fn, Math.max(5, ms / acelerar))
    return () => clearInterval(h)
  },
}

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; form-action 'none'"

async function iniciar(): Promise<void> {
  const log = criarLog(join(pastaDados, 'logs'))
  const reaberto = process.argv.includes('--reaberto')
  instalarReabertura(log)

  await app.whenReady()
  Menu.setApplicationMenu(null)
  app.userAgentFallback = userAgentLimpo(app.userAgentFallback)

  // Interface carregada de app:// com CSP estrita (Seção 11).
  const pastaInterface = normalize(join(import.meta.dirname, '../renderer'))
  protocol.handle('app', async (req) => {
    const u = new URL(req.url)
    const arq = normalize(
      join(pastaInterface, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)),
    )
    if (!arq.startsWith(pastaInterface + sep) && arq !== pastaInterface)
      return new Response('proibido', { status: 403 })
    const r = await net.fetch(pathToFileURL(arq).toString())
    const tipos: Record<string, string> = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.css': 'text/css',
      '.svg': 'image/svg+xml',
    }
    return new Response(r.body, {
      status: r.status,
      headers: {
        'content-type': tipos[extname(arq)] ?? 'application/octet-stream',
        'content-security-policy': CSP,
      },
    })
  })
  const urlDev = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
  const origemInterface = urlDev ? new URL(urlDev).origin : 'app://hdeck'
  const urlInterface = (consulta: string) =>
    urlDev ? `${urlDev}?${consulta}` : `app://hdeck/index.html?${consulta}`

  const perguntador: Perguntador = modoTeste ? new PerguntadorDeTeste() : new PerguntadorNativo()
  const armazem = new ArmazemSqlite(join(pastaDados, 'hdeck.db'))
  // RN-015: o que sobrou de contas e grupos apagados sai antes de qualquer página abrir.
  armazem.apagarHistoricoOrfao()
  const restos = new RestosApagados(pastaDados, log)
  restos.limpar()
  for (const j of catalogoDeJogos())
    if (!armazem.listarJogos().some((x) => x.id === j.id)) armazem.salvarJogo(j)
  const protecao = {
    disponivel: () => safeStorage.isEncryptionAvailable(),
    proteger: (d: Uint8Array) => safeStorage.encryptString(Buffer.from(d).toString('base64')),
    desproteger: (d: Uint8Array) => Buffer.from(safeStorage.decryptString(Buffer.from(d)), 'base64'),
  }
  const cofre = new Cofre(armazem, protecao)
  if (cofre.iniciar() === 'sem_chave')
    log.aviso('o Windows não abriu a chave do cofre: os logins salvos ficam fechados nesta sessão')

  let motor: Motor | null = null
  let saindo = false
  const contasPorJanelaGrupo = new Map<string, string>()
  let mapa = mapaDeAtalhos({})
  /** RN-177: quem ficou com o teclado por último (um clique ou tecla no jogo, ou a interface). */
  let tecladoNoJogo = false

  const emitir = (evento: Evento, dados: unknown) => {
    for (const wc of janelas.interfaces()) if (!wc.isDestroyed()) wc.send(eventoIpc(evento), dados)
  }

  const janelas = new GerenciadorJanelas({
    pastaDados,
    preload: join(import.meta.dirname, '../preload/shell.cjs'),
    urlInterface,
    aoMedirSolta: (contaId, largura, altura) =>
      motor?.definirEspacos(`solta:${contaId}`, [
        { contaId, retangulo: { x: 0, y: 0, largura, altura }, tipo: 'conta' },
      ]),
    antesDeFechar: (janelaId) => fabrica.liberarJanela(janelaId),
    aoFecharSolta: (contaId) => {
      motor?.definirEspacos(`solta:${contaId}`, [])
      motor?.devolvida(contaId)
    },
    aoFecharPrincipal: (e) => {
      if (saindo) return
      e.preventDefault()
      // RN-171: fechar no X manda para a bandeja.
      if (motor && aoFecharJanela(motor.obterConfig(), saindo) === 'bandeja') janelas.principal?.hide()
      else void sair()
    },
    aoFecharJanelaGrupo: (grupoId) => {
      contasPorJanelaGrupo.delete(grupoId)
      motor?.definirEspacos(`grupo:${grupoId}`, [])
    },
    iniciarEscondida: iniciarEscondido(arquivoConfig.ler(), process.argv),
    aoAtivar: (janelaId) => {
      // RN-177: Alt+Tab de volta já deixa o jogo pronto para as teclas. A janela solta é só a conta; nas
      // outras, a interface decide (campo de texto com o cursor ou diálogo aberto ficam com o teclado).
      if (janelaId.startsWith('solta:') || tecladoNoJogo) return focarJogoDaJanela(janelaId)
      const w = janelas.obter(janelaId) as BrowserWindow | null
      if (w && !w.isDestroyed()) w.webContents.send(eventoIpc('comando'), { cmd: 'janelaAtiva' })
    },
  })

  instalarEndurecimento({
    ehInterface: (wc) => janelas.idDaInterface(wc) !== null,
    // As contas não usam mais sessões do Electron (ADR 0014): aqui só ficam a interface e as lives.
    notificacoesDaSessao: () => false,
    modoTeste,
    perguntador,
    log,
    aoBloquearDownload: (nome) =>
      emitir('mensagem', { tipo: 'aviso', texto: t('dialogo.downloadBloqueado', { nome }) }),
  })

  // ---------- Rede e dispositivo de cada grupo (RN-190 a RN-192, ADR 0017) ----------
  // RN-193: em que rede Wi-Fi cada placa está (grupo preso a um Wi-Fi só sai por ele, nessa rede).
  const vigiaWifi = new VigiaWifi()
  /** Lê as redes Wi-Fi agora; se alguma placa mudou de rede, os grupos presos a ela ficam sabendo. */
  async function lerWifiAgora(): Promise<void> {
    if (await vigiaWifi.atualizar()) redes.redeWifiMudou()
  }
  // RN-194: o HDeck conecta a placa Wi-Fi na rede do grupo (o PC continua no cabo).
  const conexaoWifi = new ConexaoWifi({
    ssid: async (placa) => {
      await lerWifiAgora()
      return vigiaWifi.ssidDe(placa)
    },
    endereco: enderecoDaPlaca,
    registro: join(pastaDados, 'logs', 'wifi.log'),
  })
  const tentativasWifi = new Map<string, number>()
  /** RN-194: placa Wi-Fi de grupo fora da rede dele (caiu, ou o Windows trocou): o HDeck conecta de novo. */
  async function manterWifi(): Promise<void> {
    if (process.platform !== 'win32' || saindo) return
    for (const g of armazem.listarGrupos()) {
      const { placa, wifi } = g.rede
      if (!placa || !wifi || vigiaWifi.ssidDe(placa) === wifi) continue
      if (Date.now() - (tentativasWifi.get(placa) ?? 0) < 30_000) continue
      tentativasWifi.set(placa, Date.now())
      await conexaoWifi
        .conectar(placa, wifi, null)
        .then(() => log.info('Wi-Fi do grupo conectado de novo', { grupo: g.id, placa }))
        .catch((e: unknown) => log.aviso('o Wi-Fi do grupo não reconectou', { grupo: g.id, erro: String(e) }))
    }
  }
  const relogioWifi = setInterval(() => void manterWifi(), 15_000)
  relogioWifi.unref?.()
  const redes = new RedesDosGrupos({
    log,
    ssid: (placa) => vigiaWifi.ssidDe(placa),
    arquivoRegistro: join(pastaDados, 'logs', 'rede.log'),
    senha: (grupoId) => cofre.segredo(`proxy:${grupoId}`),
    aoMudarSaude: (grupoId, funcionando, erro) => motor?.avisoProxy(grupoId, funcionando, erro),
  })
  const scripts = new Map<string, { perfil: PerfilDispositivo; script: string }>()
  /** A ponte, o dispositivo e o fuso do grupo de uma conta; null = a rede do grupo não está pronta. */
  function infoDaRede(contaId: string) {
    const c = motor?.conta(contaId)
    const g = c ? motor?.grupo(c.grupoId) : undefined
    if (!g?.dispositivo) return null
    const porta = redes.porta(g.id)
    if (!porta) return null
    let d = scripts.get(g.dispositivo)
    if (!d) {
      const perfil = perfilDispositivo(g.dispositivo)
      d = { perfil, script: scriptDispositivo(perfil) }
      scripts.set(g.dispositivo, d)
    }
    // O relógio acompanha o lugar de saída do proxy ou da placa escolhida (RN-193); sem os dois, o do PC.
    const fuso = g.rede.proxy || g.rede.placa ? (g.rede.saida?.fuso ?? '') : ''
    return { grupoId: g.id, porta, fuso, ...d }
  }
  function redeNoMotor(contaId: string) {
    const r = infoDaRede(contaId)
    if (!r) return null
    return {
      ambiente: { chave: chaveDoAmbiente(r.grupoId), argumentos: argumentosDaRede(r.porta).join(' ') },
      dispositivo: {
        versaoPlataforma: r.perfil.versaoPlataforma,
        nucleos: r.perfil.nucleos,
        fuso: r.fuso,
        script: r.script,
      },
    }
  }
  redeDasContas.log = log
  redeDasContas.daConta = (contaId) => {
    const r = infoDaRede(contaId)
    return r ? { porta: r.porta, perfil: r.perfil, fuso: r.fuso, script: r.script } : null
  }

  // ---------- Motor das páginas (ADR 0014): as contas rodam em WebView2 (Edge), num processo .NET ----------
  const cliente: ClienteMotor = new ClienteMotor({
    exe: caminhoDoMotor(),
    pasta: join(pastaDados, 'WebView2'),
    argumentos: ARGUMENTOS_WEBVIEW2,
    teste: modoTeste,
    log,
    aoPerguntar: (e) => fabrica.decidir(e),
    aoCair: () => {
      // As páginas morreram com o motor: o núcleo registra a queda e o motor reabre com todas.
      if (saindo) return
      fabrica.motorCaiu()
      setTimeout(
        () =>
          void cliente
            .iniciar()
            .then(() => {
              fabrica.definirAtalhos([...mapa.keys()])
              fabrica.remontarTodas()
            })
            .catch((e: unknown) => log.erro('o motor das páginas não reabriu', { erro: String(e) })),
        1000,
      )
    },
  })
  const fabrica: FabricaPaginasWebView2 = new FabricaPaginasWebView2({
    log,
    motor: cliente,
    janela: (id) => janelas.obter(id),
    principal: () => janelas.principal,
    notificacoes: (id) => motor?.conta(id)?.notificacoesDaPagina ?? false,
    perguntador,
    modoTeste,
    aoBloquearDownload: (nome) =>
      emitir('mensagem', { tipo: 'aviso', texto: t('dialogo.downloadBloqueado', { nome }) }),
    aoTecla: (texto) => {
      const cmd = mapa.get(texto)
      if (cmd) executarComando(cmd)
    },
    aoUsar: () => {
      tecladoNoJogo = true
    },
    redeDaConta: (contaId) => redeNoMotor(contaId),
    aoLinkDeLive: (contaId, url) => {
      // RN-103: o link aberto pelo sorteio automático corre escondido, sem abrir a janela de lives.
      if (motor?.linkDoSorteio(contaId, url)) return true
      const r = motor?.abrirLinkDeLive(contaId, url)
      if (!r?.ok) return false
      janelas.abrirLives(contaId, r.valor.id)
      return true
    },
  })
  apagarParticoesAntigas(pastaDados, log)
  // RN-066: o navegador das contas (com ou sem aceleração) caiu: as páginas dele não voltam sozinhas.
  cliente.ouvirGeral('navegadorSaiu', (e) => {
    if (e.motivo === 'Normal') return
    log.erro('o navegador das contas caiu; o motor reabre', { motivo: String(e.motivo) })
    cliente.reiniciar()
  })

  /** RN-177: o teclado vai para a conta ao vivo da janela (sem precisar clicar no jogo). */
  function focarJogoDaJanela(janelaId: string): void {
    const id = motor?.contaParaTeclado(janelaId)
    if (!id) return
    tecladoNoJogo = true
    void fabrica
      .pagina(id)
      ?.focarTeclado()
      .catch(() => {})
  }
  /** Avança a cada clique na interface: uma troca de conta antiga não puxa mais o teclado (RN-178). */
  let trocaSeq = 0
  /**
   * RN-178: trocar de conta ou de grupo pela interface (barra lateral, miniaturas, moldura) deixa o jogo da
   * conta ativa pronto para as teclas. Espera a conta aparecer ao vivo no espaço dela; um clique na interface
   * logo depois (ex.: num campo de texto) cancela.
   */
  function focarJogoDepoisDeTrocar(janelaId: string): void {
    const meu = ++trocaSeq
    for (const ms of [150, 500])
      setTimeout(() => {
        if (meu === trocaSeq) focarJogoDaJanela(janelaId)
      }, ms)
  }

  // ---------- Regra: todo login abre no motor do Edge (RN-154) ----------
  // O Google recusa o Electron ("navegador não seguro"). O login da Twitch/Kick das lives abre no motor
  // (mesma identidade de Edge das contas) e os cookies dele vão para a sessão das lives da conta.
  const DOMINIOS_LOGIN: Record<PlataformaLive, string[]> = {
    twitch: ['www.twitch.tv', 'twitch.tv', 'passport.twitch.tv', 'id.twitch.tv', 'gql.twitch.tv'],
    kick: ['kick.com', 'www.kick.com'],
  }
  function abrirLoginNoMotor(contaId: string, plataforma: PlataformaLive, url: string): boolean {
    if (!cliente.pid) return false
    // RN-191: o login das lives abre no navegador do grupo da conta; sem a rede do grupo, não abre.
    const rede = redeNoMotor(contaId)
    if (!rede) {
      log.aviso('login das lives sem a rede do grupo; não abre', { conta: contaId })
      return true
    }
    cliente.enviar('abrirLogin', {
      ...rede,
      chave: contaId,
      perfil: `live-${contaId}`.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64),
      url,
      dominios: modoTeste && process.env.HDECK_TESTE_LOGIN_MOTOR ? ['localhost'] : DOMINIOS_LOGIN[plataforma],
    })
    return true
  }
  type CookieMotor = {
    nome: string
    valor: string
    dominio: string
    caminho: string
    expira: number | null
    httpOnly: boolean
    seguro: boolean
    sameSite: string
  }
  const ultimosCookies = new Map<string, string>()
  cliente.ouvirGeral('cookiesLogin', (e) => {
    const contaId = String(e.chave ?? '')
    const lista = (e.cookies ?? []) as CookieMotor[]
    const chave = JSON.stringify(lista.map((c) => [c.dominio, c.nome, c.valor]))
    if (!motor?.conta(contaId) || lista.length === 0 || ultimosCookies.get(contaId) === chave) return
    ultimosCookies.set(contaId, chave)
    const s = session.fromPartition(`persist:live-${contaId}`)
    const sameSite = (v: string) =>
      v === 'Strict' ? 'strict' : v === 'Lax' ? 'lax' : v === 'None' ? 'no_restriction' : 'unspecified'
    void Promise.all(
      lista.map((c) =>
        s.cookies
          .set({
            url: `https://${c.dominio.replace(/^\./, '')}${c.caminho || '/'}`,
            name: c.nome,
            value: c.valor,
            domain: c.dominio,
            path: c.caminho || '/',
            secure: c.seguro,
            httpOnly: c.httpOnly,
            sameSite: sameSite(c.sameSite) as 'lax',
            ...(c.expira ? { expirationDate: c.expira } : {}),
          })
          .catch(() => {}),
      ),
    ).then(() => {
      log.info('login das lives copiado', { conta: motor?.conta(contaId)?.nome, cookies: lista.length })
      motor?.recarregarLivesDaConta(contaId)
    })
  })
  const sistema = new SistemaElectron()
  // RN-130/RN-191: o ping de um jogo sai pela rede do grupo das contas dele (nunca direto se o grupo tem proxy).
  const http = new ClienteHttpFetch((url, init, rota) =>
    rota
      ? sessaoDaRede({ porta: redes.porta(rota) ?? 0 }).then((s) => s.fetch(url, init))
      : net.fetch(url, init),
  )
  const locais = new CanaisLocaisElectron({
    janela: () => janelas.principal,
    aoClicar: (aviso) => {
      janelas.mostrarPrincipal()
      if (aviso.contaId && motor?.conta(aviso.contaId)) {
        motor.selecionarGrupo(motor.conta(aviso.contaId)!.grupoId)
        motor.ativar(aviso.contaId)
        emitir('comando', { cmd: 'focar', contaId: aviso.contaId })
      }
    },
    tocarSom: () => emitir('comando', { cmd: 'tocarSom', ...somDeArquivo() }),
    aoSelo: (n) => bandeja.atualizar(n),
  })
  const somDeArquivo = () => {
    const c = motor?.obterConfig().avisos
    if (c?.somEscolhido !== 'arquivo' || !c.somArquivo || !existsSync(c.somArquivo)) return {}
    try {
      const b = readFileSync(c.somArquivo)
      if (b.length > 2 * 1024 * 1024) return {}
      const tipo =
        extname(c.somArquivo).toLowerCase() === '.wav'
          ? 'audio/wav'
          : extname(c.somArquivo) === '.ogg'
            ? 'audio/ogg'
            : 'audio/mpeg'
      return { arquivo: `data:${tipo};base64,${b.toString('base64')}` }
    } catch {
      return {}
    }
  }

  const livesFab = new FabricaLivesElectron(
    log,
    modoTeste ? (process.env.HDECK_TESTE_LIVE_URL ?? null) : null,
    (contaId, plataforma, url) => abrirLoginNoMotor(contaId, plataforma, url),
  )
  const liveNaJanela = new LiveNaJanela()
  livesFab.naJanela = liveNaJanela
  liveNaJanela.aoAbrir = (liveId, wc) => livesFab.vistaAberta(liveId, wc)
  motor = new Motor({
    relogio: relogioReal,
    armazem,
    configArquivo: arquivoConfig,
    paginas: fabrica,
    lives: livesFab,
    http,
    rede: redeElectron,
    locais,
    sistema,
    log,
    cofre: Object.assign(cofre, {}),
    segredos: {
      discord: () => cofre.segredo('discord'),
      telegram: () => cofre.segredo('telegram'),
      existe: (c) => cofre.segredo(c) !== null,
    },
    gerarId: () => randomUUID(),
    versao: { app: app.getVersion(), electron: process.versions.electron, dados: pastaDados },
    emitir: (e, d) => {
      emitir(e as Evento, d)
      if (e === 'estado') aoMudarEstado(d as ReturnType<Motor['snapshot']>)
    },
    janelas: {
      soltar: (id, nome) => janelas.soltar(id, nome),
      devolver: (id) => janelas.devolver(id),
      mostrar: (id) => janelas.mostrar(id),
    },
    redes: { aplicar: (g) => redes.aplicar(g), remover: (id) => redes.remover(id) },
    ...(modoTeste && process.env.HDECK_TESTE_TELEGRAM_URL
      ? {
          endpoints: {
            telegram: (tk: string) => `${process.env.HDECK_TESTE_TELEGRAM_URL}/bot${tk}/sendMessage`,
          },
        }
      : {}),
  })
  const m = motor

  const atualizador = new Atualizador(log, (e) => emitir('atualizacao.estado', e))
  let configAnterior: Config = configPadrao()
  const aoMudarEstado = (s: ReturnType<Motor['snapshot']>) => {
    const c = s.config
    if (c !== configAnterior) {
      if (c.geral.atalhos !== configAnterior.geral.atalhos) {
        mapa = mapaDeAtalhos(c.geral.atalhos)
        fabrica.definirAtalhos([...mapa.keys()])
      }
      if (c.geral.tema !== configAnterior.geral.tema)
        nativeTheme.themeSource =
          c.geral.tema === 'sistema' ? 'system' : c.geral.tema === 'claro' ? 'light' : 'dark'
      if (
        c.geral.iniciarComWindows !== configAnterior.geral.iniciarComWindows &&
        app.isPackaged &&
        !modoTeste
      )
        app.setLoginItemSettings(opcoesDeInicio(c)) // RN-170
      if (c.atualizacao.canal !== configAnterior.atualizacao.canal)
        atualizador.definirCanal(c.atualizacao.canal)
      configAnterior = c
    }
    bandeja.atualizar(s.naoLidos)
  }

  const bandeja = new Bandeja({
    mostrar: () => janelas.mostrarPrincipal(),
    economia: () => m.obterConfig().economia.modoEconomico,
    alternarEconomia: () => m.alternarEconomia(),
    silenciado: () => m.snapshot().silenciarTudo,
    alternarSilencio: () => m.silenciar(!m.snapshot().silenciarTudo),
    pausarAvisos: () => m.pausarAvisos(3_600_000),
    sair: () => void sair(),
    contasLigadas: () => m.contasLigadas(),
  })

  // RN-171: sair de verdade, com confirmação se houver contas ligadas.
  async function sair(): Promise<void> {
    if (saindo) return
    if (precisaConfirmarSaida(m.obterConfig(), m.contasLigadas())) {
      const r = await perguntador.perguntar({
        mensagem: t('dialogo.sairTitulo'),
        detalhe: t('dialogo.sairTexto', { n: m.contasLigadas() }),
        botoes: [t('dialogo.sair'), t('comum.cancelar')],
        janela: janelas.principal,
      })
      if (r !== 0) return
    }
    saindo = true
    m.encerrar()
    await cliente.encerrar()
    vigiaWifi.parar()
    clearInterval(relogioWifi)
    await redes.pararTodas()
    // RN-194: o Wi-Fi dos grupos é só do HDeck: fechado o HDeck, a placa desconecta.
    const placasWifi = new Set(
      armazem
        .listarGrupos()
        .filter((g) => g.rede.placa && g.rede.wifi)
        .map((g) => g.rede.placa as string),
    )
    await Promise.all([...placasWifi].map((p) => conexaoWifi.desconectar(p)))
    bandeja.destruir()
    armazem.fechar()
    app.quit()
  }
  app.on('before-quit', () => {
    saindo = true
    janelas.encerrando = true
  })
  app.on('window-all-closed', () => {
    // Fica na bandeja.
  })
  app.on('second-instance', () => janelas.mostrarPrincipal()) // RN-172

  // ---------- Atalhos (RN-176) ----------
  const contasDoGrupoAtual = (): Conta[] => {
    const s = m.snapshot()
    return s.contas.filter((c) => c.grupoId === s.grupoAtualId).sort((a, b) => a.ordem - b.ordem)
  }
  // Trocar de conta pelo teclado já deixa a conta pronta: o teclado vai para a página (sem precisar clicar).
  // Sem espera: o motor já recebeu o "mostrar" da conta antes (os pedidos andam em ordem).
  const focarConta = (id: string) => {
    tecladoNoJogo = true
    void fabrica
      .pagina(id)
      ?.focarTeclado()
      .catch(() => {})
  }
  const executarComando = (cmd: Comando): void => {
    const s = m.snapshot()
    const ativa = s.ativaId
    const lista = contasDoGrupoAtual()
    if (cmd.startsWith('conta.') && /\d$/.test(cmd)) {
      const c = lista[Number(cmd.slice(-1)) - 1]
      if (c) {
        m.ativar(c.id)
        emitir('comando', { cmd: 'focar', contaId: c.id })
        focarConta(c.id)
      }
      return
    }
    if (cmd.startsWith('grupo.') && /\d$/.test(cmd)) {
      const g = [...s.grupos].sort((a, b) => a.ordem - b.ordem)[Number(cmd.slice(-1)) - 1]
      if (g) m.selecionarGrupo(g.id)
      return
    }
    switch (cmd) {
      case 'conta.proxima':
      case 'conta.anterior': {
        if (lista.length === 0) return
        const i = lista.findIndex((c) => c.id === ativa)
        const prox = lista[(i + (cmd === 'conta.proxima' ? 1 : -1) + lista.length) % lista.length]!
        m.ativar(prox.id)
        emitir('comando', { cmd: 'focar', contaId: prox.id })
        focarConta(prox.id)
        return
      }
      case 'conta.recarregar':
        if (ativa) m.recarregar(ativa, false)
        return
      case 'grupo.recarregar':
        void m.lote(
          lista.map((c) => c.id).filter((id) => m.idsLigadas().includes(id)),
          'recarregar',
        )
        return
      case 'conta.som':
        if (ativa) m.editarConta(ativa, { som: !m.conta(ativa)?.som })
        return
      case 'economia.alternar':
        m.alternarEconomia()
        return
      case 'conta.telaCheia':
        m.telaCheia()
        return
      case 'conta.preencherLogin':
        if (ativa) void m.preencherLogin([ativa])
        return
      default:
        emitir('comando', { cmd })
    }
  }
  const tratarTecla = (input: Input): boolean => {
    const cmd = comandoDaTecla(mapa, input)
    if (!cmd) return false
    executarComando(cmd)
    return true
  }

  // ---------- IPC ----------
  const validarWebhook = (url: string) =>
    url === '' ||
    /^https:\/\/((canary|ptb)\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url) ||
    (modoTeste && /^http:\/\/localhost:\d+\//.test(url))
  const validarToken = (tk: string) =>
    tk === '' || /^\d{5,}:[\w-]{20,}$/.test(tk) || (modoTeste && /^teste:/.test(tk))

  const caminhoDeTeste = () =>
    (globalThis as { hdeckTeste?: { proximoArquivo?: string } }).hdeckTeste?.proximoArquivo
  async function escolherArquivo(
    salvar: boolean,
    nome: string,
    filtros: Electron.FileFilter[],
  ): Promise<string | null> {
    const teste = caminhoDeTeste()
    if (modoTeste && teste) return teste
    const w = janelas.principal
    if (!w) return null
    if (salvar) {
      const r = await dialog.showSaveDialog(w, { defaultPath: nome, filters: filtros })
      return r.canceled ? null : (r.filePath ?? null)
    }
    const r = await dialog.showOpenDialog(w, { properties: ['openFile'], filters: filtros })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  }

  const comDialogo = async <T>(fn: () => Promise<T>): Promise<T> => {
    m.definirDialogo(true)
    try {
      return await fn()
    } finally {
      m.definirDialogo(false)
    }
  }

  const desligarTudoDurante = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    // Volta exatamente como estava: só as contas que estavam ligadas (RN-033), não os grupos inteiros.
    const contas = [...m.idsLigadas(), ...m.pendentesDeLigar()]
    const ligados = m
      .listarGrupos()
      .filter((g) => g.ligado)
      .map((g) => g.id)
    for (const g of ligados) m.ligarGrupo(g, false)
    await new Promise((r) => setTimeout(r, 1500)) // o Chromium solta os arquivos das sessões
    try {
      return await fn()
    } finally {
      for (const g of ligados) m.ligarGrupo(g, true, true, false)
      void m.lote(contas, 'ligar', { confirmado: true })
    }
  }

  const manipuladores: Manipuladores = {
    'estado.obter': (_e, ctx) => ({ ...m.snapshot(), janela: ctx.janela }),
    'config.alterar': (e) => {
      const r = m.alterarConfig(e.caminho, e.valor)
      return r.ok ? { ok: true } : { ok: false }
    },
    'config.redefinir': () => m.redefinirConfig(),
    'grupos.criar': async (e) => {
      const g = m.criarGrupo(e.nome, e.cor)
      // RN-191: a ponte do grupo já está aberta quando a primeira conta dele for adicionada.
      await redes.garantir(g).catch(() => {})
      return g
    },
    'grupos.editar': (e) => m.editarGrupo(e.id, { nome: e.nome, cor: e.cor }),
    'grupos.apagar': async (e) => {
      const contas = m.snapshot().contas.filter((c) => c.grupoId === e.id)
      const ok = await m.apagarGrupo(e.id)
      if (ok) {
        for (const c of contas) restos.conta(c.id)
        restos.grupo(e.id)
      }
      return ok
    },
    'grupos.ligar': (e) => {
      const r = m.ligarGrupo(e.id, e.ligado, e.confirmado)
      return r.ok ? { ok: true } : { ok: false, excessos: r.erro.excessos }
    },
    'grupos.trocar': (e, ctx) => {
      const r = m.trocarGrupo(e.id, e.confirmado)
      if (r.ok) focarJogoDepoisDeTrocar(ctx.janela) // RN-178
      return r.ok ? { ok: true } : { ok: false, excessos: r.erro.excessos }
    },
    'grupos.selecionar': (e, ctx) => {
      m.selecionarGrupo(e.id)
      focarJogoDepoisDeTrocar(ctx.janela) // RN-178
    },
    'grupos.layout': (e) => m.definirLayout(e.id, e.visao, e.layout as Partial<Grupo['layout']> | undefined),
    'grupos.reordenar': (e) => m.reordenarGrupos(e.ids),
    'grupos.politica': (e) => m.definirPolitica(e.grupoId, e.jogoId, e.politica),
    'grupos.proxyTestar': async (e) => {
      const p = proxyDaEntrada(e.id, e.proxy)
      if (!p.ok) return { ok: false, erro: p.erro }
      try {
        return { ok: true, saida: await redes.testar(e.id, p.valor) }
      } catch (err) {
        return { ok: false, erro: 'teste', detalhe: String((err as Error).message ?? err) }
      }
    },
    'grupos.proxySalvar': async (e) => {
      const p = proxyDaEntrada(e.id, e.proxy)
      if (!p.ok) return { ok: false, erro: p.erro }
      // Testa antes: o fuso da saída vai para o dispositivo do grupo (RN-192). Salva mesmo se o teste falhar
      // (o proxy pode estar fora do ar agora); as contas ficam sem rede até ele responder (RN-191).
      let saida = null
      let detalhe = ''
      try {
        saida = { ...(await redes.testar(e.id, p.valor)), em: Date.now() }
      } catch (err) {
        detalhe = String((err as Error).message ?? err)
      }
      cofre.definirSegredo(`proxy:${e.id}`, p.valor.senha)
      if (!m.definirRedeGrupo(e.id, proxySemSenha(p.valor), saida)) return { ok: false, erro: 'grupo' }
      return { ok: true, saida, detalhe }
    },
    'grupos.proxyRemover': (e) => {
      cofre.definirSegredo(`proxy:${e.id}`, '')
      return m.definirRedeGrupo(e.id, null, null)
    },
    'grupos.placas': async () => {
      await lerWifiAgora()
      const ends = networkInterfaces()
      // O Windows não lista para os programas a placa sem conexão: o Wi-Fi desligado de rede vem do netsh.
      const nomes = new Set([...Object.keys(ends), ...vigiaWifi.placas.keys()])
      return [...nomes]
        .map((nome) => {
          const v4 = ends[nome]?.find((x) => x.family === 'IPv4' && !x.internal)
          const ssid = vigiaWifi.ssidDe(nome)
          return {
            nome,
            ip: v4 && !v4.address.startsWith('169.254.') ? v4.address : null,
            wifi: ssid !== undefined || /wi-?fi|wireless|wlan/i.test(nome),
            ssid: ssid || null,
          }
        })
        .filter((p) => !/loopback|vethernet|virtualbox|vmware|hyper-v|bluetooth/i.test(p.nome))
    },
    'grupos.redeFalhas': (e) => redes.falhas(e.id),
    'grupos.wifiRedes': async (e) => {
      try {
        return { ok: true, redes: await conexaoWifi.redes(e.placa) }
      } catch (err) {
        return { ok: false, erro: err instanceof ErroWifi ? err.codigo : 'naoConectou', redes: [] }
      }
    },
    'grupos.placaDefinir': async (e) => {
      await lerWifiAgora()
      let ssid = e.placa ? vigiaWifi.ssidDe(e.placa) : undefined
      if (e.placa && e.wifi) {
        // RN-194: uma placa Wi-Fi só entra numa rede por vez: outro grupo na mesma placa noutra rede, não.
        const outro = m
          .listarGrupos()
          .find(
            (x) => x.id !== e.id && x.rede.placa === e.placa && x.rede.wifi && x.rede.wifi !== e.wifi?.ssid,
          )
        if (outro) return { ok: false, erro: 'wifiOcupada', detalhe: outro.nome }
        try {
          // Primeiro isola (o PC nunca passa a sair pelo Wi-Fi); só depois conecta.
          await conexaoWifi.isolar(e.placa)
          if (vigiaWifi.ssidDe(e.placa) !== e.wifi.ssid || e.wifi.senha !== null)
            await conexaoWifi.conectar(e.placa, e.wifi.ssid, e.wifi.senha, e.wifi.seguranca)
        } catch (err) {
          log.aviso('o Wi-Fi do grupo não conectou', { grupo: e.id, erro: String(err) })
          return {
            ok: false,
            erro: err instanceof ErroWifi ? err.codigo : 'naoConectou',
            detalhe: String((err as Error).message ?? err),
            itens: err instanceof ErroWifi ? err.itens : [],
          }
        }
        tentativasWifi.delete(e.placa)
        ssid = e.wifi.ssid
      } else {
        // Sem rede escolhida: placa Wi-Fi fica presa à rede em que está agora (RN-193).
        if (e.placa && ssid === '') return { ok: false, erro: 'wifiDesconectado' }
        if (e.placa && ssid === undefined && PARECE_WIFI.test(e.placa))
          return { ok: false, erro: 'wifiDesconhecido' }
        if (e.placa && ssid) {
          try {
            await conexaoWifi.isolar(e.placa)
          } catch (err) {
            return {
              ok: false,
              erro: err instanceof ErroWifi ? err.codigo : 'isolar',
              itens: err instanceof ErroWifi ? err.itens : [],
            }
          }
        }
      }
      if (!m.definirPlacaGrupo(e.id, e.placa, ssid ?? null)) return { ok: false, erro: 'grupo' }
      const g = m.grupo(e.id)
      if (g) await redes.garantir(g).catch(() => {})
      // Lê o IP, o lugar e o fuso de saída pela placa (RN-192: o relógio acompanha a rede).
      try {
        const saida = {
          ...(await redes.testar(e.id, null, g?.rede.proxy ? undefined : e.placa)),
          em: Date.now(),
        }
        if (g?.rede.proxy || e.placa) m.definirSaidaGrupo(e.id, saida)
        return { ok: true, saida }
      } catch (err) {
        return { ok: true, saida: null, detalhe: String((err as Error).message ?? err) }
      }
    },
    'grupos.dispositivo': (e) => {
      const g = m.grupo(e.id)
      return g?.dispositivo ? descreverDispositivo(perfilDispositivo(g.dispositivo)) : null
    },
    'grupos.janela': (e) => {
      const g = m.listarGrupos().find((x) => x.id === e.id)
      if (g) janelas.abrirGrupo(g.id, g.nome)
    },
    'contas.adicionar': (e) => {
      const r = m.adicionarConta(e)
      return r.ok ? { ok: true, conta: r.valor } : { ok: false, erro: r.erro }
    },
    'contas.editar': (e) => {
      const { id, ...patch } = e
      return m.editarConta(id, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)))
    },
    'contas.apagar': async (e) => {
      const ok = await m.apagarConta(e.id, e.apagarLogin)
      if (ok) restos.conta(e.id)
      return ok
    },
    'contas.mover': (e) => m.moverConta(e.id, e.grupoId, e.posicao),
    'contas.ativar': (e, ctx) => {
      m.ativar(e.id)
      focarJogoDepoisDeTrocar(ctx.janela) // RN-178
    },
    'contas.duplicar': (e) => m.duplicar(e.id),
    'contas.soltar': (e) => m.soltar(e.id),
    'contas.inicio': (e) => m.irParaInicio(e.id),
    'contas.detalhe': (e) => m.detalheConta(e.id),
    'contas.lote': async (e) => {
      if (e.acao === 'fotos') {
        const fotos = await m.fotosDe(e.ids)
        const pasta = modoTeste && caminhoDeTeste() ? caminhoDeTeste()! : await escolherPasta()
        if (!pasta) return { ok: false }
        mkdirSync(pasta, { recursive: true })
        const data = new Date().toISOString().replace(/[:.]/g, '-')
        for (const f of fotos)
          writeFileSync(join(pasta, `${f.nome.replace(/[^\w\s-]/g, '_')}-${data}.png`), f.dados)
        emitir('mensagem', { tipo: 'ok', texto: t('lote.fotosSalvas', { n: fotos.length, pasta }) })
        return { ok: true, feitas: fotos.length }
      }
      const r = await m.lote(e.ids, e.acao, { zoom: e.zoom, grupoId: e.grupoId, confirmado: e.confirmado })
      if (r.ok) return { ok: true, ...r.valor }
      return typeof r.erro === 'string'
        ? { ok: false, erro: r.erro }
        : { ok: false, excessos: r.erro.excessos }
    },
    'contas.espacos': (e, ctx) => m.definirEspacos(ctx.janela, e.espacos),
    'contas.sugerirJogo': (e) => sugerirJogo(e.url, m.listarJogos())?.id ?? null,
    'contas.devtools': (e) => m.abrirDevtools(e.id),
    'automacoes.ler': (e) => ({ pokeafk: m.automacaoDe(e.id), rodando: m.estadoAutomacoes()[e.id] ?? null }),
    'automacoes.definir': (e) => {
      const r = m.definirAutomacao(e.id, {
        ...(e.ligada === undefined ? {} : { ligada: e.ligada }),
        ...(e.horario === undefined ? {} : { horario: e.horario }),
        ...(e.principal === undefined ? {} : { principal: e.principal }),
      })
      return r.ok ? { ok: true, pokeafk: r.valor } : { ok: false }
    },
    'automacoes.executar': (e) => {
      if (m.estadoAutomacoes()[e.id]) return { ok: false }
      void m.executarAutomacao(e.id)
      return { ok: true }
    },
    'automacoes.parar': (e) => m.pararAutomacao(e.id),
    'contas.limparDados': (e) => m.limparDados(e.id),
    'dialogo.estado': (e) => m.definirDialogo(e.aberto),
    'jogos.salvar': (e) => m.salvarJogo({ ...e, origem: e.origem === 'catalogo' ? 'catalogo' : 'usuario' }),
    'jogos.apagar': (e) => m.apagarJogo(e.id),
    'lives.adicionar': (e) => {
      const r = m.adicionarLive(e.contaId, e.plataforma, e.canal)
      return r.ok ? { ok: true } : { ok: false, erro: r.erro }
    },
    'lives.remover': (e) => m.removerLive(e.id),
    'lives.ligar': (e) => {
      const r = m.ligarLive(e.id, e.ligada)
      return r.ok ? { ok: true } : { ok: false, erro: r.erro }
    },
    'lives.mostrar': (e) => m.mostrarLive(e.id, e.som),
    'lives.entrar': (e) => m.entrarNaLive(e.id),
    'lives.entrarPlataforma': (e) => m.entrarNaPlataforma(e.contaId, e.plataforma),
    'lives.abrirLink': (e) => {
      const r = m.abrirLinkDeLive(e.contaId, e.texto, e.plataforma)
      return r.ok ? { ok: true, id: r.valor.id } : { ok: false, erro: r.erro }
    },
    'lives.ligarTodas': (e) => m.ligarLivesDaConta(e.contaId, e.plataforma, e.ligada),
    'lives.janela': (e) => janelas.abrirLives(e.contaId ?? m.snapshot().ativaId ?? undefined, e.liveId),
    // A live selecionada na janela de lives aparece nela, com o chat (null = esconder).
    'lives.exibir': (e) => {
      const live = e.id ? m.snapshot().lives.find((l) => l.id === e.id) : undefined
      const w = janelas.lives
      if (!live || !e.retangulo || !w || w.isDestroyed()) return liveNaJanela.fechar()
      liveNaJanela.mostrar(
        w,
        live.id,
        live.contaId,
        livesFab.urlDoCanal(live.plataforma, live.canal),
        e.retangulo,
      )
      liveNaJanela.som(e.som)
    },
    // A conta já entrou na Twitch/Kick? (cookie de login na sessão das lives dela): o "Conectar" some.
    'lives.conexoes': async (e) => {
      const s = session.fromPartition(`persist:live-${e.contaId}`)
      const tem = async (dominios: string[], nomes: string[]) => {
        for (const domain of dominios) {
          const cs = await s.cookies.get({ domain }).catch(() => [])
          if (cs.some((c) => nomes.includes(c.name) && c.value !== '')) return true
        }
        return false
      }
      const teste = modoTeste ? ['localhost'] : []
      return {
        twitch: await tem(['twitch.tv', ...teste], ['auth-token', 'twitch_auth']),
        kick: await tem(['kick.com', ...teste], ['session_token', 'kick_auth']),
      }
    },
    'textos.salvar': (e) => m.salvarTexto(e),
    'textos.apagar': (e) => m.apagarTexto(e.id),
    'avisos.listar': (e) => m.listarAvisos(e.limite),
    'avisos.marcarLidos': () => m.marcarAvisosLidos(),
    'avisos.testar': async (e) => {
      if (e.canal === 'windows') {
        locais.notificar(
          {
            id: 'teste',
            contaId: null,
            tipo: 'caiu',
            mensagem: t('avisos.teste'),
            criadoEm: Date.now(),
            lido: true,
          },
          t('app.nome'),
        )
        return { ok: true }
      }
      if (e.canal === 'som') {
        locais.tocarSom()
        return { ok: true }
      }
      return m.testarCanal(e.canal)
    },
    'avisos.segredo': (e) => {
      const valido = e.canal === 'discord' ? validarWebhook(e.valor.trim()) : validarToken(e.valor.trim())
      if (!valido) return { ok: false }
      cofre.definirSegredo(e.canal, e.valor.trim())
      m.alterarConfig(`avisos.${e.canal}`, e.valor.trim() !== '')
      return { ok: true }
    },
    'avisos.somArquivo': async () => {
      const arq = await escolherArquivo(false, '', [{ name: 'Som', extensions: ['wav', 'mp3', 'ogg'] }])
      if (!arq) return { ok: false }
      m.alterarConfig('avisos.somArquivo', arq)
      m.alterarConfig('avisos.somEscolhido', 'arquivo')
      return { ok: true }
    },
    'cofre.criarSenha': (e) => {
      const erro = cofre.criarSenhaMestra(e.senha)
      if (!erro) {
        m.alterarConfig('cofre.senhaMestra', true)
        m.cofreDestrancado()
      }
      return { ok: !erro, erro }
    },
    'cofre.removerSenha': (e) => {
      const erro = cofre.removerSenhaMestra(e.senha)
      if (!erro) m.alterarConfig('cofre.senhaMestra', false)
      return { ok: !erro, erro }
    },
    'cofre.destrancar': (e) => {
      const erro = cofre.destrancar(e.senha)
      if (!erro) m.cofreDestrancado()
      return { ok: !erro, erro }
    },
    'cofre.trancar': () => m.trancarCofre(),
    'cofre.salvar': (e) => {
      m.usarCofre()
      const erro = cofre.salvar(
        e.contaId,
        e.usuario,
        e.senha,
        e.seletores ?? cofre.dados(e.contaId)?.seletores ?? null,
      )
      return { ok: !erro, erro }
    },
    'cofre.obter': (e) => {
      m.usarCofre()
      const d = cofre.dados(e.contaId)
      return {
        aberto: cofre.aberto(),
        usuario: d?.usuario ?? null,
        temLogin: cofre.contasComLogin().includes(e.contaId),
        seletores: d?.seletores ?? null,
      }
    },
    'cofre.mostrarSenha': (e) => ({
      senha: m.mostrarSenha(e.contaId, () =>
        emitir('mensagem', { tipo: 'esconderSenha', contaId: e.contaId }),
      ),
    }),
    'cofre.apagar': (e) => cofre.apagar(e.contaId),
    'cofre.preencher': (e) => m.preencherLogin(e.ids),
    'cofre.ensinar': async (e) => {
      const pagina = fabrica.pagina(e.contaId)
      if (!pagina) return { ok: false }
      m.ativar(e.contaId)
      const r = (await pagina.rodarIsolado(scriptEnsinar(), 125_000).catch(() => null)) as {
        usuario: string
        senha: string
      } | null
      if (!r || typeof r.usuario !== 'string' || typeof r.senha !== 'string') return { ok: false }
      const seletores = { usuario: r.usuario.slice(0, 200), senha: r.senha.slice(0, 200) }
      const d = cofre.dados(e.contaId)
      if (d) cofre.salvar(e.contaId, d.usuario, d.senha, seletores)
      return { ok: true, seletores }
    },
    'painel.dados': () => m.dadosDoPainel(),
    'painel.aberto': (e) => m.definirPainelAberto(e.aberto),
    'backup.exportar': async (e) =>
      comDialogo(async () => {
        const arq = await escolherArquivo(true, `hdeck-${new Date().toISOString().slice(0, 10)}.hdeck`, [
          { name: 'Backup do HDeck', extensions: ['hdeck'] },
        ])
        if (!arq) return { ok: false }
        const gerar = () =>
          exportarBackup(
            { armazem, config: arquivoConfig, cofre, agora: Date.now() },
            {
              incluirCofre: e.incluirCofre,
              senhaBackup: e.senhaBackup,
              pastasSessoes: e.incluirSessoes ? pastasSessoes() : undefined,
            },
          )
        const r = e.incluirSessoes ? await desligarTudoDurante(gerar) : gerar() // RN-161
        if (typeof r === 'string') return { ok: false, erro: r }
        writeFileSync(arq, r)
        return { ok: true, arquivo: arq }
      }),
    'backup.importar': async (e) =>
      comDialogo(async () => {
        const arq = await escolherArquivo(false, '', [{ name: 'Backup do HDeck', extensions: ['hdeck'] }])
        if (!arq) return { ok: false }
        const r = await desligarTudoDurante(() =>
          importarBackup(
            readFileSync(arq),
            {
              armazem,
              config: arquivoConfig,
              cofre,
              pastaSessoes: join(pastaDados, 'WebView2', 'EBWebView'),
            },
            e.senhaBackup,
          ),
        )
        if (typeof r === 'string') return { ok: false, erro: r }
        if (!modoTeste) {
          setTimeout(() => {
            saindo = true
            m.encerrar()
            app.relaunch()
            app.exit(0)
          }, 1500)
        }
        return { ok: true, resumo: r }
      }),
    'app.verificarAtualizacao': () => atualizador.procurar(),
    'app.reiniciarAtualizar': () => {
      saindo = true
      m.encerrar()
      return atualizador.reiniciarAgora()
    },
    'app.abrirPasta': (e) => shell.openPath(e.qual === 'logs' ? join(pastaDados, 'logs') : pastaDados),
    'app.limparCacheTodas': () => m.limparCacheTodas(),
    'app.sair': () => sair(),
    // O teclado pode ter ficado na página de uma conta (outra janela nativa): volta para a interface.
    'app.focarInterface': (_e, ctx) => {
      const w = janelas.obter(ctx.janela) as BrowserWindow | null
      if (!w || w.isDestroyed()) return
      tecladoNoJogo = false
      trocaSeq++
      fabrica.devolverTeclado(w)
      w.webContents.focus()
    },
    'app.focarJogo': (_e, ctx) => focarJogoDaJanela(ctx.janela),
    'app.silenciarTudo': (e) => m.silenciar(e.ligado),
    'app.telaCheia': (_e, ctx) => {
      const w = BrowserWindow.fromWebContents(ctx.wc)
      w?.setFullScreen(!w.isFullScreen())
    },
  }
  /** RN-190: o proxy digitado, validado como os colados; senha null = a guardada do grupo. */
  function proxyDaEntrada(grupoId: string, e: ProxyEntrada) {
    const senha = e.senha ?? cofre.segredo(`proxy:${grupoId}`) ?? ''
    const cred = e.usuario || senha ? `${encodeURIComponent(e.usuario)}:${encodeURIComponent(senha)}@` : ''
    return lerTextoProxy(`${e.tipo}://${cred}${e.host.trim()}:${e.porta}`)
  }

  async function escolherPasta(): Promise<string | null> {
    const w = janelas.principal
    if (!w) return null
    const r = await dialog.showOpenDialog(w, { properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  }

  registrarIpc(manipuladores, {
    log,
    janelaDe: (wc) => janelas.idDaInterface(wc),
    origemValida: (url) => url.startsWith(`${origemInterface}/`),
  })

  // ---------- Janela, bandeja, energia ----------
  const principal = janelas.criarPrincipal()
  principal.webContents.on('did-finish-load', () => log.info('interface carregada'))
  principal.webContents.on('before-input-event', (ev, input: Input) => {
    if (input.type === 'keyDown' && tratarTecla(input)) ev.preventDefault()
  })
  // RN-070: a interface caiu → volta sozinha, sem recarregar as contas.
  principal.webContents.on('render-process-gone', (_e, d) => {
    log.erro('a interface caiu', { motivo: d.reason })
    if (!saindo) setTimeout(() => !principal.isDestroyed() && principal.webContents.reload(), 500)
  })
  bandeja.criar()
  ouvirEnergia(() => m.aoAcordar())
  principal.on('move', () => fabrica.janelaMoveu())
  // RN-191: a ponte de cada grupo abre antes de qualquer conta: nenhuma conta abre sem a rede do grupo.
  // RN-193: as redes Wi-Fi são lidas antes, para um grupo preso a um Wi-Fi não começar sem saber onde está.
  await vigiaWifi.iniciar(() => {
    redes.redeWifiMudou()
    void manterWifi()
  })
  void manterWifi()
  await Promise.all(
    armazem
      .listarGrupos()
      .map((g) =>
        redes
          .garantir(g)
          .catch((e: unknown) =>
            log.erro('a ponte de rede do grupo não abriu', { grupo: g.id, erro: String(e) }),
          ),
      ),
  )
  try {
    await cliente.iniciar()
  } catch (e) {
    log.erro('o motor das páginas não abriu', { erro: String(e) })
    void perguntador.informar(t('dialogo.motorFaltando'))
  }
  fabrica.definirAtalhos([...mapa.keys()])
  // Regra (RN-092): nenhuma janela fica aberta escondida. A cada 30 s o zelador fecha toda janela do
  // Electron que não está à vista e não é da interface nem de uma live ligada (ex.: pop-up de uma página
  // oculta, player de uma live que já desligou). Devolve quantas fechou.
  function zelarJanelas(): number {
    const snap = m.snapshot()
    const interfaces = new Set([
      janelas.principal,
      janelas.lives,
      ...janelas.grupos.values(),
      ...janelas.soltas.values(),
    ])
    let fechadas = 0
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed() || interfaces.has(w)) continue
      const liveId = janelasDasLives.get(w)
      // Quem decide se a live fica aberta é o controle das lives (RN-082/RN-102: inclusive a de conta
      // desligada com "Lives continuam com o jogo desligado"). Fechar por aqui uma que ele mantém derrubava o app.
      const daLiveLigada = !!liveId && (snap.livesEstado[liveId] ?? 'desligada') !== 'desligada'
      if (daLiveLigada || (w.isVisible() && !liveId)) continue
      log.aviso('janela escondida fechada', { url: urlSemParametros(w.webContents.getURL()) })
      w.destroy()
      fechadas++
    }
    return fechadas
  }
  setInterval(() => !saindo && zelarJanelas(), 30_000)

  // RAM e CPU (Painel, barra de título e grupos): o motor mede tudo quando o núcleo pede (a cada 2 s com o
  // Painel aberto, 5 s com ele fechado). Antes media a cada 2 s sempre, e 3 de cada 5 medições iam fora.
  let medindo = false
  sistema.aoPedirMedicao = () => {
    if (medindo || saindo) return
    medindo = true
    void fabrica
      .medir(app.getAppMetrics().map((x) => x.pid))
      .then((ms) => {
        // Processo novo ou que saiu: lê de novo já, sem esperar o próximo ciclo (ainda medindo: não pede outra).
        if (sistema.definirMedicao(ms) && !saindo) m.coletarMetricas()
      })
      .catch((e: unknown) => {
        // Sem a medição do motor, só o Electron (interface e lives) aparece: fica no registro.
        fabrica.avisarMedicao('a medição de RAM e CPU falhou', String(e))
        sistema.definirMedicao(null)
      })
      .finally(() => {
        medindo = false
      })
  }
  sistema.aoPedirMedicao() // a primeira já fica pronta para a primeira leitura do núcleo
  m.iniciar({ reaberto })
  if (app.isPackaged && !modoTeste) setTimeout(() => void atualizador.procurar(), 30_000)

  if (modoTeste) {
    Object.assign(globalThis, {
      hdeckTeste: {
        motor: m,
        fabrica,
        janelas,
        perguntador,
        cofre,
        armazem,
        sistema,
        executarComando,
        zelarJanelas,
        proximoArquivo: undefined,
        async encerrar() {
          saindo = true
          m.encerrar()
          await cliente.encerrar()
        },
      },
    })
  }
  log.info('HDeck aberto', { versao: app.getVersion(), reaberto })

  // Diagnóstico sem automação (modo de teste): abre uma URL numa conta, espera e grava foto + sinais
  // que sites antirrobô olham. Serve para conferir o Cloudflare sem o Playwright ligado.
  if (modoTeste && process.env.HDECK_TESTE_DIAG_URL) {
    const url = process.env.HDECK_TESTE_DIAG_URL
    const saida = process.env.HDECK_TESTE_DIAG_SAIDA ?? join(pastaDados, 'diag')
    if (process.env.HDECK_TESTE_DIAG_SEM_VIGIA) m.alterarConfig('queda.recarregarQuandoCair', false)
    const g = m.listarGrupos()[0]!
    const r = m.adicionarConta({ grupoId: g.id, url, nome: 'Diag' })
    m.ligarGrupo(g.id, true, true)
    if (r.ok && process.env.HDECK_TESTE_DIAG_ATIVA) setTimeout(() => m.ativar(r.valor.id), 500)
    setTimeout(
      async () => {
        const pg = r.ok ? fabrica.pagina(r.valor.id) : undefined
        if (pg) {
          const img = await pg.capturar(0, 0)
          if (img) writeFileSync(`${saida}.png`, img)
          const sinais = await pg
            .lerPagina(
              'JSON.stringify({ ua: navigator.userAgent, webdriver: navigator.webdriver, brands: navigator.userAgentData?.brands, plugins: navigator.plugins.length, langs: navigator.languages })',
            )
            .catch((e: unknown) => String(e))
          writeFileSync(`${saida}.json`, JSON.stringify({ url: pg.urlAtual(), sinais }, null, 2))
        }
        app.exit(0)
      },
      Number(process.env.HDECK_TESTE_DIAG_SEG ?? 25) * 1000,
    )
  }
}

/** RN-070: erro não tratado → registra e reabre (no máximo 3 vezes em 10 min). */
function instalarReabertura(log: ReturnType<typeof criarLog>): void {
  const arquivo = join(pastaDados, 'reaberturas.json')
  // Promessa rejeitada sem tratamento não derruba o app: só vai para o log.
  process.on('unhandledRejection', (e) =>
    log.aviso('promessa rejeitada sem tratamento', { erro: String((e as Error)?.stack ?? e) }),
  )
  process.on('uncaughtException', (e) => {
    log.erro('erro não tratado', { erro: String(e?.stack ?? e) })
    let lista: number[] = []
    try {
      lista = JSON.parse(readFileSync(arquivo, 'utf8')) as number[]
    } catch {
      lista = []
    }
    const agora = Date.now()
    if (!podeReabrir(lista, agora) || modoTeste) {
      app.exit(1)
      return
    }
    writeFileSync(arquivo, JSON.stringify([...lista.filter((x) => agora - x < 10 * 60_000), agora]))
    app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== '--reaberto'), '--reaberto'] })
    app.exit(1)
  })
}
