import { fireEvent, render, screen, within } from '@testing-library/svelte'
import { tick } from 'svelte'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LINHAS } from '../../src/shared/configuracoes/catalogo.ts'
import { estadosConta } from '../../src/shared/tipos/dominio.ts'
import { jogoFalso, montarMotor } from '../falsos/montar-motor.ts'

// Ponte falsa do preload: registra as chamadas e devolve { ok: true }.
const chamadas: { canal: string; dados: unknown }[] = []
const ponte = new Proxy(
  {},
  {
    get(_a, grupo: string) {
      if (grupo === 'ouvir') return () => () => {}
      return new Proxy(
        {},
        {
          get(_b, nome: string) {
            return async (dados: unknown) => {
              chamadas.push({ canal: `${grupo}.${nome}`, dados })
              return { ok: true, valor: { ok: true } }
            }
          },
        },
      )
    },
  },
)
;(globalThis as unknown as { hdeck: unknown }).hdeck = ponte
window.hdeck = ponte as never

const { loja } = await import('../../src/renderer/estado/loja.svelte.ts')
const LinhaConfig = (await import('../../src/renderer/configuracoes/LinhaConfig.svelte')).default
const Configuracoes = (await import('../../src/renderer/configuracoes/Configuracoes.svelte')).default
const Especial = (await import('../../src/renderer/configuracoes/Especial.svelte')).default
const SeloEstado = (await import('../../src/renderer/componentes/SeloEstado.svelte')).default
const SeletorDivisao = (await import('../../src/renderer/componentes/SeletorDivisao.svelte')).default
const VisaoFoco = (await import('../../src/renderer/visoes/foco/VisaoFoco.svelte')).default
const MolduraConta = (await import('../../src/renderer/componentes/MolduraConta.svelte')).default

function preparar(mexer?: (m: ReturnType<typeof montarMotor>) => void) {
  const m = montarMotor({
    jogos: [jogoFalso, { ...jogoFalso, id: 'tela', nome: 'Jogo de Canvas', canvas: true }],
  })
  mexer?.(m)
  m.relogio.avancar(50)
  loja.snap = m.motor.snapshot()
  return m
}

beforeEach(() => {
  chamadas.length = 0
  loja.dialogos = []
})

const linha = (id: string) => LINHAS.find((l) => l.id === id)!

describe('linhas de configuração', () => {
  it('RN-174 interruptor muda o valor na hora (chama o main)', async () => {
    preparar()
    render(LinhaConfig, { linha: linha('recarregarQuandoCair') })
    expect(screen.getByText('Recarregar sozinho quando a conexão cair')).toBeTruthy()
    expect(screen.getByText('Espera 45 s o jogo reconectar antes')).toBeTruthy()
    const sw = screen.getByRole('switch', { name: 'Recarregar sozinho quando a conexão cair' })
    expect(sw.getAttribute('aria-checked')).toBe('true')
    await fireEvent.click(sw)
    expect(chamadas).toContainEqual({
      canal: 'config.alterar',
      dados: { caminho: 'queda.recarregarQuandoCair', valor: false },
    })
  })

  it('RN-089 linha dependente fica esmaecida com a principal desligada', () => {
    preparar()
    const { container } = render(LinhaConfig, { linha: linha('livesReligarACada') })
    expect(container.querySelector('.linha-config')!.classList.contains('esmaecida')).toBe(true)
    expect((container.querySelector('select') as HTMLSelectElement).disabled).toBe(true)
  })

  it('RN-174 select manda o valor escolhido; "vale ao reiniciar" aparece', async () => {
    preparar()
    const { container } = render(LinhaConfig, { linha: linha('fotoACadaSeg') })
    const sel = container.querySelector('select') as HTMLSelectElement
    sel.value = '5'
    await fireEvent.change(sel)
    expect(chamadas).toContainEqual({
      canal: 'config.alterar',
      dados: { caminho: 'economia.fotoACadaSeg', valor: 5 },
    })
    render(LinhaConfig, { linha: linha('aceleracao') })
    expect(screen.getByText('vale ao reiniciar')).toBeTruthy()
  })

  it('RN-175 a busca das Configurações acha as opções de live', async () => {
    preparar()
    render(Configuracoes, { aoFechar: () => {} })
    const busca = screen.getByRole('searchbox', { name: 'Buscar configuração' })
    await fireEvent.input(busca, { target: { value: 'live' } })
    expect(screen.getByText('Qualidade das lives')).toBeTruthy()
    expect(screen.getByText('Lives por conta')).toBeTruthy()
    expect(screen.queryByText('Tema')).toBeNull()
    await fireEvent.input(busca, { target: { value: 'nada-disso' } })
    expect(screen.getByText('Nenhuma configuração encontrada.')).toBeTruthy()
  })

  it('RN-124 avisa que jogos desenhados só em canvas não têm texto para ler', () => {
    preparar((m) => m.novaConta({ jogoId: 'tela' }))
    render(Especial, { qual: 'textos' })
    expect(screen.getByText('Jogo de Canvas é desenhado em canvas: o texto não pode ser lido.')).toBeTruthy()
  })
})

describe('contas e visões', () => {
  it('RN-017 o selo mostra cada estado da conta', () => {
    const textos = {
      desligada: 'Desligada',
      ativa: 'Ao vivo',
      economica: 'Foto',
      caida: 'Caiu',
      travada: 'Travada',
      com_aviso: 'Com aviso',
    }
    for (const estado of estadosConta) {
      const { container, unmount } = render(SeloEstado, { estado })
      expect(container.querySelector(`[data-estado="${estado}"]`)).toBeTruthy()
      if (estado in textos) expect(container.textContent).toContain(textos[estado as keyof typeof textos])
      unmount()
    }
  })

  it('RN-043 RN-053 a moldura mostra o nome, o estado e "Clique para jogar" na foto', async () => {
    const m = preparar()
    const c = m.novaConta({ nome: 'Minha conta' })
    m.motor.ligarGrupo(m.grupoId, true)
    m.relogio.avancar(100)
    m.paginas.de(c.id).ev.carregou(c.url)
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    render(MolduraConta, { conta: loja.snap.contas[0]! })
    expect(screen.getByText('Minha conta')).toBeTruthy()
    const foto = screen.getByRole('button', { name: 'Clique para jogar' })
    await fireEvent.click(foto)
    expect(chamadas).toContainEqual({ canal: 'contas.ativar', dados: { id: c.id } })
  })

  it('RN-041 o seletor de divisão tem todas as divisões e grava a escolhida', async () => {
    preparar()
    render(SeletorDivisao, { grupo: loja.snap!.grupos[0]!, aoFechar: vi.fn() })
    const opcoes = screen.getAllByRole('radio')
    expect(opcoes).toHaveLength(11)
    await fireEvent.click(screen.getByRole('radio', { name: /1 grande \+ 3/ }))
    expect(chamadas.at(-1)).toEqual({
      canal: 'grupos.layout',
      dados: { id: loja.snap!.grupos[0]!.id, visao: 'grade', layout: { divisao: '1+3' } },
    })
  })

  it('RN-176 visão Foco: abas sem o texto dos atalhos (Ctrl+N continua valendo) e navegação pelo teclado', async () => {
    const m = preparar()
    const a = m.novaConta({ nome: 'Aba A' })
    const b = m.novaConta({ nome: 'Aba B' })
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    render(VisaoFoco, { grupo: loja.snap.grupos[0]! })
    const abas = screen.getAllByRole('tab')
    expect(abas).toHaveLength(2)
    expect(abas[0]!.textContent).not.toContain('Ctrl+1')
    await fireEvent.keyDown(abas[0]!, { key: 'ArrowRight' })
    expect(chamadas).toContainEqual({ canal: 'contas.ativar', dados: { id: b.id } })
    expect(loja.focoContaId).toBe(b.id)
    void a
  })
})

const PainelConta = (await import('../../src/renderer/dialogos/PainelConta.svelte')).default
const PainelGrupo = (await import('../../src/renderer/dialogos/PainelGrupo.svelte')).default
const BarraLateral = (await import('../../src/renderer/app/BarraLateral.svelte')).default

describe('painéis no estilo do app', () => {
  it('RN-007 RN-038 painel da conta: mover para outro grupo pede confirmação', async () => {
    const m = preparar()
    const c = m.novaConta({ nome: 'Minha conta' })
    const b = m.motor.criarGrupo('Outro')
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    render(PainelConta, { id: c.id, x: 10, y: 10 })
    expect(screen.getByRole('menu', { name: 'Minha conta' })).toBeTruthy()
    const sel = screen.getByRole('combobox', { name: 'Mover para' }) as HTMLSelectElement
    sel.value = b.id
    await fireEvent.change(sel)
    expect(loja.dialogos.at(-1)).toMatchObject({ qual: 'confirmar', titulo: 'Mover conta' })
    expect(chamadas.some((x) => x.canal === 'contas.mover')).toBe(false)
    ;(loja.dialogos.at(-1) as { aoConfirmar: () => void }).aoConfirmar()
    expect(chamadas.at(-1)).toEqual({
      canal: 'contas.mover',
      dados: { id: c.id, grupoId: b.id, posicao: 1000 },
    })
  })

  it('RN-021 RN-007 botão direito na conta (lateral aberta e recolhida) abre o painel dela, sem abrir a conta', async () => {
    const m = preparar()
    const a = m.novaConta({ nome: 'Alfa' })
    m.novaConta({ nome: 'Beta' })
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    for (const recolhida of [false, true]) {
      loja.lateralRecolhida = recolhida
      loja.dialogos = []
      chamadas.length = 0
      const r = render(BarraLateral)
      const alvo = within(r.container).getByTitle('Alfa')
      await fireEvent.contextMenu(alvo, { clientX: 30, clientY: 40 })
      expect(loja.dialogos.at(-1)).toMatchObject({ qual: 'painelConta', id: a.id })
      // Nada de ativar ou selecionar a conta por causa do botão direito.
      expect(chamadas.filter((x) => /ativar|selecionar|ligar/.test(x.canal))).toEqual([])
      r.unmount()
    }
    loja.lateralRecolhida = false
  })

  it('RN-021 RN-020 painel da conta: aceleração por hardware liga e desliga só nesta conta', async () => {
    const m = preparar()
    const a = m.novaConta({ nome: 'Alfa' })
    const b = m.novaConta({ nome: 'Beta' })
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    const r = render(PainelConta, { id: a.id, x: 10, y: 10 })
    const tela = within(r.container)
    expect(tela.getByText(/Usa a placa de vídeo para desenhar o jogo/)).toBeTruthy()
    const sw = tela.getByRole('switch', { name: 'Aceleração por hardware' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    await fireEvent.click(sw)
    expect(chamadas.at(-1)).toEqual({ canal: 'contas.editar', dados: { id: a.id, aceleracaoHardware: true } })
    // O main aplica na mesma fonte de verdade da edição da conta (RN-020).
    m.motor.editarConta(a.id, { aceleracaoHardware: true })
    loja.snap = m.motor.snapshot()
    await tick()
    expect(tela.getByRole('switch', { name: 'Aceleração por hardware' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(loja.snap.contas.find((x) => x.id === b.id)?.aceleracaoHardware).toBe(false)
    // O aviso de reiniciar segue o estado da conta que o main informa.
    expect(Boolean(tela.queryByText(/Vale quando o HDeck reiniciar/))).toBe(
      loja.snap.estados[a.id]!.aceleracaoPendente,
    )
    await fireEvent.click(tela.getByRole('switch', { name: 'Aceleração por hardware' }))
    expect(chamadas.at(-1)).toEqual({
      canal: 'contas.editar',
      dados: { id: a.id, aceleracaoHardware: false },
    })
    r.unmount()
  })

  it('RN-021 conta já aberta mostra que a troca vale ao reiniciar o HDeck, sem perder o login', async () => {
    const m = preparar()
    const a = m.novaConta({ nome: 'Alfa' })
    m.motor.ligarConta(a.id)
    m.relogio.avancar(3000)
    m.motor.editarConta(a.id, { aceleracaoHardware: true })
    loja.snap = m.motor.snapshot()
    const tela = within(render(PainelConta, { id: a.id, x: 10, y: 10 }).container)
    expect(tela.getByText(/Vale quando o HDeck reiniciar/).textContent).toBe(
      'Vale quando o HDeck reiniciar: esta conta já abriu agora. O login continua.',
    )
  })

  it('RN-007 RN-037 RN-058 painel do grupo: endereço das contas novas, otimizar e fora da tela', async () => {
    const m = preparar()
    m.novaConta()
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    render(PainelGrupo, { id: m.grupoId, x: 0, y: 0 })
    await fireEvent.click(screen.getByText('Endereço das contas novas'))
    const campo = screen.getByRole('textbox', { name: 'Endereço das contas novas' })
    await fireEvent.input(campo, { target: { value: 'https://jogo.test/novo' } })
    await fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(chamadas).toContainEqual({
      canal: 'grupos.layout',
      dados: { id: m.grupoId, layout: { urlPadrao: 'https://jogo.test/novo' } },
    })
    await fireEvent.click(screen.getAllByRole('radio', { name: 'Economizar' }).at(-1)!)
    expect(chamadas.at(-1)).toMatchObject({ canal: 'grupos.politica', dados: { politica: 'economizar' } })
  })

  it('RN-036 a lateral mostra cada grupo com as contas dele embaixo', () => {
    const m = preparar()
    m.novaConta({ nome: 'Alfa' })
    m.novaConta({ nome: 'Beta' })
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    render(BarraLateral)
    const grupo = screen.getByRole('region', { name: loja.snap.grupos[0]!.nome })
    expect(grupo.textContent).toContain('Alfa')
    expect(grupo.textContent).toContain('Beta')
    expect(grupo.textContent).toContain('Nova conta')
  })

  it('RN-036 arrastar com o mouse muda a ordem no grupo sem confirmação; Alt+↓ também', async () => {
    const m = preparar()
    const a = m.novaConta({ nome: 'Alfa' })
    const b = m.novaConta({ nome: 'Beta' })
    const c = m.novaConta({ nome: 'Gama' })
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    const tela = within(render(BarraLateral).container)
    const linha = (nome: string) => tela.getByTitle(nome).closest('li')!
    // happy-dom não calcula layout: o mouse "está" sobre a linha da Alfa, na metade de cima.
    const sob = vi.spyOn(document, 'elementFromPoint').mockReturnValue(linha('Alfa'))
    await fireEvent.pointerDown(linha('Gama'), { button: 0, clientX: 10, clientY: 100, pointerType: 'mouse' })
    // Um tremido de 2 px é clique, não arrasto.
    await fireEvent.pointerMove(window, { clientX: 11, clientY: 101, buttons: 1, pointerType: 'mouse' })
    expect(linha('Gama').classList.contains('arrastada')).toBe(false)
    await fireEvent.pointerMove(window, { clientX: 10, clientY: -5, buttons: 1, pointerType: 'mouse' })
    expect(linha('Gama').classList.contains('arrastada')).toBe(true)
    expect(linha('Alfa').classList.contains('linha-antes')).toBe(true)
    await fireEvent.pointerUp(window, { clientX: 10, clientY: -5, pointerType: 'mouse' })
    expect(loja.dialogos).toHaveLength(0)
    expect(chamadas.at(-1)).toEqual({
      canal: 'contas.mover',
      dados: { id: c.id, grupoId: m.grupoId, posicao: 0 },
    })
    // O botão solto não abre a conta arrastada.
    await fireEvent.click(tela.getByTitle('Gama'))
    expect(chamadas.some((x) => x.canal === 'contas.ativar')).toBe(false)
    // Esc cancela no meio.
    chamadas.length = 0
    await fireEvent.pointerDown(linha('Alfa'), { button: 0, clientX: 10, clientY: 0, pointerType: 'mouse' })
    await fireEvent.pointerMove(window, { clientX: 10, clientY: 40, buttons: 1, pointerType: 'mouse' })
    await fireEvent.keyDown(window, { key: 'Escape' })
    await fireEvent.pointerUp(window, { clientX: 10, clientY: 40, pointerType: 'mouse' })
    expect(chamadas).toEqual([])
    sob.mockRestore()
    // Teclado: Alt+↓ na Alfa a põe depois da Beta.
    await fireEvent.keyDown(tela.getByTitle('Alfa'), { key: 'ArrowDown', altKey: true })
    expect(chamadas.at(-1)).toEqual({
      canal: 'contas.mover',
      dados: { id: a.id, grupoId: m.grupoId, posicao: 1 },
    })
    void b
  })

  it('RN-038 arrastar para outro grupo pede confirmação', async () => {
    const m = preparar()
    const a = m.novaConta({ nome: 'Alfa' })
    const g = m.motor.criarGrupo('Outro')
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    const tela = within(render(BarraLateral).container)
    const outro = tela.getByRole('region', { name: g.nome })
    const sob = vi.spyOn(document, 'elementFromPoint').mockReturnValue(outro)
    await fireEvent.pointerDown(tela.getByTitle('Alfa').closest('li')!, {
      button: 0,
      clientX: 0,
      clientY: 0,
      pointerType: 'mouse',
    })
    await fireEvent.pointerMove(window, { clientX: 0, clientY: 80, buttons: 1, pointerType: 'mouse' })
    await fireEvent.pointerUp(window, { clientX: 0, clientY: 80, pointerType: 'mouse' })
    sob.mockRestore()
    expect(chamadas.some((x) => x.canal === 'contas.mover')).toBe(false)
    expect(loja.dialogos.at(-1)).toMatchObject({ qual: 'confirmar', titulo: 'Mover conta' })
    ;(loja.dialogos.at(-1) as { aoConfirmar: () => void }).aoConfirmar()
    expect(chamadas.at(-1)).toEqual({ canal: 'contas.mover', dados: { id: a.id, grupoId: g.id, posicao: 0 } })
    // O clique engolido depois de soltar só vale para aquele instante.
    await new Promise((r) => setTimeout(r, 0))
  })
})

const AdicionarConta = (await import('../../src/renderer/dialogos/AdicionarConta.svelte')).default

describe('configuração da conta', () => {
  it('RN-020 aceleração por hardware: desligada por padrão e editável por conta', async () => {
    const m = preparar()
    const c = m.novaConta({ nome: 'Alfa' })
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    const tela = within(
      render(AdicionarConta, { aoFechar: () => {}, editar: loja.snap.contas.find((x) => x.id === c.id) })
        .container,
    )
    const caixa = tela.getByRole('checkbox', { name: /Aceleração por hardware/ }) as HTMLInputElement
    expect(caixa.checked).toBe(false)
    caixa.checked = true
    await fireEvent.change(caixa)
    await fireEvent.click(tela.getByRole('button', { name: 'Salvar' }))
    expect(chamadas.find((x) => x.canal === 'contas.editar')?.dados).toMatchObject({
      id: c.id,
      aceleracaoHardware: true,
    })
  })
})

const Lives = (await import('../../src/renderer/dialogos/Lives.svelte')).default

describe('lives da conta', () => {
  it('RN-102 painel de lives: "Lives continuam com o jogo desligado" vem desligada e liga só nesta conta', async () => {
    const m = preparar()
    const a = m.novaConta({ nome: 'Alfa' })
    const b = m.novaConta({ nome: 'Beta' })
    m.relogio.avancar(50)
    loja.snap = m.motor.snapshot()
    const r = render(Lives, { contaId: a.id, aoFechar: () => {} })
    const tela = within(r.container)
    const sw = tela.getByRole('switch', { name: 'Lives continuam com o jogo desligado' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    await fireEvent.click(sw)
    expect(chamadas.at(-1)).toEqual({ canal: 'contas.editar', dados: { id: a.id, livesSemJogo: true } })
    m.motor.editarConta(a.id, { livesSemJogo: true })
    loja.snap = m.motor.snapshot()
    await tick()
    expect(
      tela.getByRole('switch', { name: 'Lives continuam com o jogo desligado' }).getAttribute('aria-checked'),
    ).toBe('true')
    expect(loja.snap.contas.find((x) => x.id === b.id)?.livesSemJogo).toBe(false)
    r.unmount()
  })
})

const { scriptEstadoLive } = await import('../../src/main/adaptadores/electron/scripts-pagina.ts')
const { scriptResgatarBonus } = await import('../../src/main/adaptadores/electron/scripts-bonus-live.ts')
const { seletoresDasLives } = await import('../../src/shared/dados/catalogo.ts')

/** Monta uma página como a da Twitch/Kick (estrutura lida em 2026-12-03) e lê com o script do HDeck. */
function lerPagina(
  html: string,
  plataforma: 'twitch' | 'kick',
  videos: { tocando: boolean; duracao: number }[],
) {
  document.body.innerHTML = html
  for (const v of videos) {
    const el = document.createElement('video')
    Object.defineProperty(el, 'paused', { value: !v.tocando })
    Object.defineProperty(el, 'readyState', { value: 4 })
    Object.defineProperty(el, 'duration', { value: v.duracao })
    ;(document.querySelector('main') ?? document.body).append(el)
  }
  // O script é o mesmo que o HDeck roda no mundo isolado da live.
  const r = new Function(`return ${scriptEstadoLive(seletoresDasLives()[plataforma])}`)()
  document.body.innerHTML = ''
  return r as { aoVivo: boolean; offline: boolean; pedeLogin: boolean; tocando: boolean; gravado: boolean }
}

describe('lives: leitura da página (RN-096)', () => {
  it('RN-096 Twitch: ao vivo; encerrada na página do canal tocando um vídeo gravado; ao vivo de outro canal não conta', async () => {
    const { classificarLeitura } = await import('../../src/main/nucleo/lives/lives.ts')
    const vivo = lerPagina(
      `<main><p class="tw-channel-status-text-indicator">AO VIVO</p><p data-a-target="animated-channel-viewers-count">2.808</p></main>`,
      'twitch',
      [{ tocando: true, duracao: Number.POSITIVE_INFINITY }],
    )
    expect(classificarLeitura(vivo)).toBe('ao_vivo')
    // Live que acabou: a Twitch vai para a página do canal e toca o último vídeo (com duração).
    const encerrada = lerPagina(
      `<main><div class="channel-root__player channel-root__player--offline"></div>
       <div data-a-target="home-offline-carousel"><p class="tw-channel-status-text-indicator">AO VIVO</p></div></main>
       <nav><p class="tw-channel-status-text-indicator">AO VIVO</p></nav>`,
      'twitch',
      [{ tocando: true, duracao: 8609.9 }],
    )
    expect(encerrada).toMatchObject({ aoVivo: false, offline: true, gravado: true })
    expect(classificarLeitura(encerrada)).toBe('offline_confirmado')
    // Canal offline cuja página inicial mostra a vitrine de outros canais ao vivo ("AO VIVO") e toca um trailer curto.
    const vitrine = lerPagina(
      `<main><div class="channel-root__player channel-root__player--offline"></div>
       <div data-a-target="home-shelf-title-users"><div class="tw-tower"><a class="tw-halo">
         <div class="live-indicator-container"><p class="tw-channel-status-text-indicator">AO VIVO</p></div></a></div></div>
       <div class="tw-tower"><p class="tw-channel-status-text-indicator">AO VIVO</p></div></main>`,
      'twitch',
      [{ tocando: true, duracao: 58.988 }],
    )
    expect(vitrine).toMatchObject({ aoVivo: false, offline: true })
    expect(classificarLeitura(vitrine)).toBe('offline_confirmado')
    // Mesmo que um selo de ao vivo escape do filtro, marca de offline sem vídeo ao vivo tocando é offline.
    expect(classificarLeitura({ ...vitrine, aoVivo: true })).toBe('offline_confirmado')
    // Mesmo sem marca de offline ainda desenhada, o vídeo gravado tocando basta.
    expect(classificarLeitura(lerPagina('<main></main>', 'twitch', [{ tocando: true, duracao: 3600 }]))).toBe(
      'offline_confirmado',
    )
  })

  it('RN-096 Kick: ao vivo com anúncio na página; encerrada pelo selo "Offline" do player', async () => {
    const { classificarLeitura } = await import('../../src/main/nucleo/lives/lives.ts')
    const vivo = lerPagina(
      `<main><div class="group/frame"></div><span data-testid="livestream-title">t</span><span data-testid="viewer-count">10</span></main>`,
      'kick',
      [
        { tocando: true, duracao: Number.POSITIVE_INFINITY },
        { tocando: false, duracao: 2 },
      ],
    )
    expect(classificarLeitura(vivo)).toBe('ao_vivo')
    const encerrada = lerPagina(
      `<main><div class="group/frame"><div class="z-player"><div>Offline</div></div></div>
       <div data-testid="recently-streamed-categories"></div></main>
       <aside data-testid="sidebar-recommended-channel-1"><span data-testid="viewer-count">5</span></aside>`,
      'kick',
      [{ tocando: false, duracao: 2 }],
    )
    expect(encerrada).toMatchObject({ aoVivo: false, offline: true, tocando: false })
    expect(classificarLeitura(encerrada)).toBe('offline_confirmado')
  })
})

describe('lives: bônus da Twitch (RN-090)', () => {
  const clicar = (html: string) => {
    document.body.innerHTML = html
    const cliques: string[] = []
    for (const b of document.querySelectorAll('button')) {
      b.addEventListener('click', () => cliques.push(b.id))
      // O jsdom não desenha: o botão "visível" ganha tamanho.
      if (!b.hasAttribute('data-oculto'))
        b.getBoundingClientRect = () => ({ width: 30, height: 30 }) as DOMRect
    }
    const seletor = seletoresDasLives().twitch.bonus ?? ''
    const r = new Function(`return ${scriptResgatarBonus(seletor)}`)()
    document.body.innerHTML = ''
    return { r, cliques }
  }

  it('RN-090 clica no botão de resgatar bônus do chat (pelo ícone ou pelo nome) e em nada mais', () => {
    expect(
      clicar(`<div class="community-points-summary"><button id="pontos">pts</button>
        <button id="bonus" aria-label="Resgatar Bônus"><div class="claimable-bonus__icon"></div></button></div>`),
    ).toEqual({ r: true, cliques: ['bonus'] })
    expect(clicar(`<button id="b" aria-label="Claim Bonus"></button>`)).toEqual({ r: true, cliques: ['b'] })
    // Sem botão, desabilitado ou não desenhado: não clica.
    expect(clicar(`<div class="community-points-summary"><button id="p">pts</button></div>`)).toEqual({
      r: false,
      cliques: [],
    })
    expect(
      clicar(
        `<button id="d" disabled aria-label="Claim Bonus"><div class="claimable-bonus__icon"></div></button>`,
      ),
    ).toEqual({ r: false, cliques: [] })
    expect(clicar(`<button id="o" data-oculto aria-label="Claim Bonus"></button>`)).toEqual({
      r: false,
      cliques: [],
    })
    expect(seletoresDasLives().kick.bonus).toBeUndefined()
  })
})

const { scriptSeguirCanal } = await import('../../src/main/adaptadores/electron/scripts-sorteio.ts')

describe('lives: seguir o canal antes do sorteio (RN-103)', () => {
  const seguir = async (html: string, plataforma: 'twitch' | 'kick' = 'twitch', aoClicar?: () => void) => {
    document.body.innerHTML = html
    const cliques: string[] = []
    for (const b of document.querySelectorAll('button')) {
      b.getClientRects = () => [{}] as unknown as DOMRectList
      b.addEventListener('click', () => {
        cliques.push(b.id)
        aoClicar?.()
      })
    }
    const s = seletoresDasLives()[plataforma].seguir!
    const pronto: Promise<string> = new Function(`return ${scriptSeguirCanal(s)}`)()
    const r = await pronto
    document.body.innerHTML = ''
    return { r, cliques }
  }

  it('RN-103 já segue: não clica', async () => {
    expect(await seguir(`<button id="u" data-a-target="unfollow-button">x</button>`)).toEqual({
      r: 'ja_segue',
      cliques: [],
    })
    expect(await seguir(`<main><button id="u">Seguindo</button></main>`, 'kick')).toEqual({
      r: 'ja_segue',
      cliques: [],
    })
  })

  it('RN-103 não segue: clica em seguir (pelo seletor ou pelo texto) e confere que passou a seguir', async () => {
    const virar = () => {
      const b = document.querySelector('#s')!
      b.setAttribute('data-a-target', 'unfollow-button')
      b.textContent = 'Seguindo'
    }
    expect(
      await seguir(
        `<nav><button id="lat">Seguir</button></nav><button id="s" data-a-target="follow-button">Seguir</button>`,
        'twitch',
        virar,
      ),
    ).toEqual({ r: 'seguiu', cliques: ['s'] })
    expect(await seguir(`<main><button id="s">Seguir</button></main>`, 'kick', virar)).toEqual({
      r: 'seguiu',
      cliques: ['s'],
    })
    // Clicou e não mudou (ex.: pediu login).
    expect(await seguir(`<button id="s" data-a-target="follow-button">Follow</button>`)).toEqual({
      r: 'nao_seguiu',
      cliques: ['s'],
    })
    // Só o botão de seguir da barra lateral (outro canal): não clica.
    expect(await seguir(`<nav><button id="lat">Seguir</button></nav>`)).toEqual({
      r: 'sem_botao',
      cliques: [],
    })
  }, 15_000)
})

const { scriptEnviarChat } = await import('../../src/main/adaptadores/electron/scripts-sorteio.ts')

describe('lives: "!sorteio" no chat (RN-103)', () => {
  const chat = seletoresDasLives().kick.chat!
  /** Editor da Kick: a colagem só aparece no campo um instante depois; o botão envia e esvazia o campo. */
  const enviar = async (aoColar: (campo: HTMLElement, texto: string) => void) => {
    document.body.innerHTML = `<div data-testid="chat-input" contenteditable="true"></div><button id="send-message-button">Chat</button>`
    const campo = document.querySelector<HTMLElement>('[data-testid="chat-input"]')!
    const enviados: string[] = []
    campo.addEventListener('paste', (e) => {
      const texto = (e as ClipboardEvent).clipboardData?.getData('text/plain') ?? ''
      aoColar(campo, texto)
    })
    document.querySelector('#send-message-button')!.addEventListener('click', () => {
      enviados.push(campo.textContent ?? '')
      campo.textContent = ''
    })
    const r = await (new Function(`return ${scriptEnviarChat(chat, '!sorteio')}`)() as Promise<string>)
    document.body.innerHTML = ''
    return { r, enviados }
  }

  it('RN-103 colagem que aparece com atraso: envia "!sorteio" uma vez só (antes saía "!sorteio!sorteio")', async () => {
    expect(
      await enviar((campo, texto) => {
        setTimeout(() => {
          campo.textContent = texto
        }, 150)
      }),
    ).toEqual({ r: 'enviado', enviados: ['!sorteio'] })
  }, 10_000)

  it('RN-103 campo com outra coisa que não "!sorteio" exato: não envia', async () => {
    expect(
      await enviar((campo, texto) => {
        campo.textContent = texto + texto
      }),
    ).toEqual({ r: 'nao_enviou', enviados: [] })
  }, 10_000)
})
