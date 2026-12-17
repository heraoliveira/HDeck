import type { DadosLogin } from '../portas.ts'
import {
  type EstadoPokeAfk,
  normalizarEstado,
  SEL,
  scriptAtivo,
  scriptEsc,
  scriptLer,
  scriptLerGuia,
  scriptPonto,
  scriptPontoGuiaSeguro,
  scriptPontoResumo,
  scriptPontoTexto,
  scriptPreencher,
} from './pagina-pokeafk.ts'

/**
 * RN-195: a rotina diária da PokeAFK. Na conta principal e em cada conta vinculada a ela, nesta ordem: faz a
 * rota automática de Kanto (a pé, tudo o que estiver liberado) até o fim, depois liga a caça "Mais segura"
 * das Mecânicas; no fim volta para a conta principal. Cada conta tem 2 tentativas; se ainda falhar, a rotina
 * pula para a próxima e conta no resumo.
 */

export type PaginaAuto = {
  executar<T>(codigo: string, timeoutMs?: number): Promise<T>
  /** Leva o mouse real do Windows até o ponto do script e clica; false = o alvo não está na tela. */
  clicarFisico(codigo: string): Promise<boolean>
}

export type DepsRotina = {
  /** Liga a conta do HDeck se preciso e devolve a página (null = não abriu). */
  pagina(): Promise<PaginaAuto | null>
  recarregar(): Promise<void>
  /** Login salvo da conta do HDeck (a senha vale para a principal e as vinculadas). */
  login(): DadosLogin | null
  esperar(ms: number): Promise<void>
  agora(): number
  etapa(texto: string): void
  /** A pessoa mandou parar. */
  parar(): boolean
  log(msg: string, extra?: Record<string, unknown>): void
}

export type ResultadoConta = {
  conta: string
  /** 'feita' = rota até o fim; 'nada' = nenhum treinador para hoje; 'falhou'. */
  rota: 'feita' | 'nada' | 'falhou' | 'pulada'
  /** Treinadores da rota (o N de "N de N"), quando houve rota. */
  treinadores?: number
  caca: 'ok' | 'falhou' | 'pulada'
  erro?: string
}

export type ResultadoRotina = { ok: boolean; contas: ResultadoConta[]; erro?: string }

export type Tempos = {
  /** Intervalo entre leituras da tela. */
  passo: number
  /** Espera curta depois de um clique (a janela abrir). */
  clique: number
  /** Até o jogo entrar (tela inicial, login, troca de conta). */
  entrar: number
  /** Até uma janela ou botão aparecer. */
  janela: number
  /** A rota sem avançar um treinador por este tempo = travada. */
  semAvanco: number
}

export const TEMPOS_PADRAO: Tempos = {
  passo: 1000,
  clique: 800,
  entrar: 120_000,
  janela: 15_000,
  semAvanco: 10 * 60_000,
}

export class ErroRotina extends Error {}
class Parada extends Error {}

export class RotinaPokeAfk {
  private p: PaginaAuto | null = null

  constructor(
    private readonly d: DepsRotina,
    private readonly principal: string,
    private readonly t: Tempos = TEMPOS_PADRAO,
    private readonly tentativas = 2,
  ) {}

  async rodar(): Promise<ResultadoRotina> {
    const contas: ResultadoConta[] = []
    try {
      this.d.etapa(`Abrindo ${this.principal}`)
      await this.abrir()
      await this.entrar(this.principal)
      await this.garantirConta(this.principal)
      const ordem = [this.principal, ...(await this.vinculadas())]
      for (const nome of ordem) contas.push(await this.fazerConta(nome))
      this.d.etapa(`Voltando para ${this.principal}`)
      await this.comTentativas(async () => {
        await this.garantirConta(this.principal)
        if (!(await this.ler()).cacando) await this.caca()
      }).catch((e: unknown) => {
        if (e instanceof Parada) throw e
        this.d.log('não voltou para a conta principal', { erro: String(e) })
        contas.push({ conta: this.principal, rota: 'pulada', caca: 'falhou', erro: `não voltou: ${msg(e)}` })
      })
      const ok = contas.every((c) => c.rota !== 'falhou' && c.caca !== 'falhou')
      this.d.etapa(ok ? 'Concluída' : 'Concluída com falhas')
      return { ok, contas }
    } catch (e) {
      const erro = e instanceof Parada ? 'parada' : msg(e)
      this.d.etapa(e instanceof Parada ? 'Parada' : `Falhou: ${erro}`)
      return { ok: false, contas, erro }
    }
  }

  // ---------------------------------------------------------------- contas

  private async fazerConta(nome: string): Promise<ResultadoConta> {
    const r: ResultadoConta = { conta: nome, rota: 'falhou', caca: 'falhou' }
    try {
      await this.comTentativas(async () => {
        this.d.etapa(`${nome}: entrando`)
        await this.garantirConta(nome)
        if (r.rota !== 'feita' && r.rota !== 'nada') {
          const rota = await this.rota(nome)
          r.rota = rota.feita ? 'feita' : 'nada'
          if (rota.total) r.treinadores = rota.total
        }
        this.d.etapa(`${nome}: caça mais segura`)
        await this.caca()
        r.caca = 'ok'
      })
    } catch (e) {
      if (e instanceof Parada) throw e
      r.erro = msg(e)
      this.d.log('conta da automação falhou', { conta: nome, erro: r.erro })
    }
    return r
  }

  /** Roda; se falhar, recarrega o jogo e tenta de novo (até `tentativas` vezes). */
  private async comTentativas(fazer: () => Promise<void>): Promise<void> {
    for (let i = 1; ; i++) {
      try {
        await fazer()
        return
      } catch (e) {
        if (e instanceof Parada || i >= this.tentativas) throw e
        this.d.log('tentando de novo', { erro: msg(e), tentativa: i })
        await this.d.recarregar()
        await this.abrir()
      }
    }
  }

  /** As contas vinculadas à principal, na ordem do jogo (sem a atual). */
  private async vinculadas(): Promise<string[]> {
    const lista = await this.abrirContas()
    await this.fecharJanelas()
    return lista.filter((c) => !c.atual).map((c) => c.nome)
  }

  /** Entra no jogo como `nome` (tela inicial do site, "Continuar como", login ou "Jogar aqui"). */
  private async entrar(nome: string): Promise<void> {
    const ate = this.d.agora() + this.t.entrar
    while (this.d.agora() < ate) {
      const e = await this.ler()
      if (e.tela === 'jogo') return
      if (e.tela === 'site') await this.clicar(SEL.jogarSite)
      else if (e.tela === 'outraSessao') await this.clicarTexto('JOGAR AQUI')
      else if (e.tela === 'continuar') {
        await this.clicar(e.nomeContinuar === nome ? SEL.continuar : SEL.outraConta)
      } else if (e.tela === 'login') {
        if (e.captcha) throw new ErroRotina('o jogo pediu verificação humana (captcha): entre uma vez à mão')
        const dados = this.d.login()
        if (!dados) throw new ErroRotina('sem login salvo no HDeck para esta conta (Salvar e-mail e senha)')
        // O login do jogo é o usuário salvo (e-mail); sem ele, o nome do treinador.
        await this.exec(scriptPreencher(SEL.usuario, dados.usuario.trim() || nome))
        await this.exec(scriptPreencher(SEL.senha, dados.senha))
        await this.clicar(SEL.entrar)
        await this.d.esperar(this.t.clique * 3)
      }
      await this.passo()
    }
    throw new ErroRotina('o jogo não entrou')
  }

  /** Deixa o jogo na conta `nome`, trocando pelas contas vinculadas se preciso. */
  private async garantirConta(nome: string): Promise<void> {
    await this.entrar(nome)
    if ((await this.ler()).conta === nome) return
    const lista = await this.abrirContas()
    const alvo = lista.find((c) => c.nome === nome)
    if (!alvo) throw new ErroRotina(`a conta ${nome} não está nas contas vinculadas`)
    if (!alvo.jogavel) throw new ErroRotina(`a conta ${nome} está aberta em outro lugar`)
    this.d.etapa(`Trocando para ${nome}`)
    // O primeiro clique pergunta "Trocar?"; o segundo confirma.
    await this.clicar(SEL.trocar(nome))
    await this.d.esperar(this.t.clique)
    await this.clicar(SEL.trocar(nome), false)
    const ate = this.d.agora() + this.t.entrar
    let senhaDada = false
    while (this.d.agora() < ate) {
      const e = await this.ler()
      if (e.tela === 'jogo' && e.conta === nome) {
        await this.fecharJanelas()
        return
      }
      if (e.senhaPedida === nome && !senhaDada) {
        const dados = this.d.login()
        if (!dados) throw new ErroRotina(`a conta ${nome} pediu senha e não há login salvo no HDeck`)
        await this.exec(scriptPreencher(SEL.senhaConta, dados.senha))
        await this.clicar(SEL.entrarConta)
        senhaDada = true
      } else if (e.tela !== 'jogo') {
        await this.entrar(nome)
      }
      await this.passo()
    }
    throw new ErroRotina(`não trocou para ${nome}`)
  }

  private async abrirContas() {
    const ja = (await this.ler()).contas
    if (ja) return ja
    await this.fecharJanelas()
    await this.clicar(SEL.menuTreinador)
    await this.d.esperar(this.t.clique)
    await this.clicar(SEL.contasVinculadas)
    const e = await this.esperarEstado((x) => !!x.contas?.length, 'as contas vinculadas não abriram')
    return e.contas!
  }

  // ---------------------------------------------------------------- rota

  /** Rota automática de Kanto até o fim. `feita` = houve rota; false = nada para hoje. */
  private async rota(nome: string): Promise<{ feita: boolean; total?: number }> {
    let e = await this.ler()
    if (!e.placar || e.placar.acabou) {
      this.d.etapa(`${nome}: abrindo a rota de Kanto`)
      if (e.placar?.acabou) await this.clicar(SEL.placarFechar, false)
      await this.fecharJanelas()
      await this.clicar(SEL.mapa)
      await this.esperarEstado((x) => x.mapaAberto, 'o mapa não abriu')
      await this.clicar(SEL.kanto, false)
      await this.d.esperar(this.t.clique)
      await this.clicar(SEL.npcs)
      await this.d.esperar(this.t.clique)
      const botao = await this.esperar(
        async () => (await this.existe(SEL.rotaMapa)) || null,
        'o botão de rota automática não apareceu',
      )
      void botao
      // Botão desabilitado = todos os treinadores de hoje já foram vencidos.
      if (!(await this.exec<boolean>(scriptAtivo(SEL.rotaMapa)))) {
        await this.fecharJanelas()
        return { feita: false }
      }
      await this.clicar(SEL.rotaMapa)
      await this.esperarEstado((x) => x.janelaRota, 'a janela da rota não abriu')
      await this.clicar(SEL.marcarTudo, false)
      await this.clicar(SEL.aPe, false)
      if (!(await this.clicar(SEL.comecar, false))) {
        await this.fecharJanelas()
        return { feita: false }
      }
      await this.d.esperar(this.t.clique)
      // Aviso (treinadores na água sem Pokémon de Água): "Começar mesmo assim".
      if ((await this.ler()).janelaRota) await this.clicar(SEL.comecar, false)
      // Basta o placar aparecer: uma rota curta pode acabar antes da próxima leitura.
      e = await this.esperarEstado((x) => !!x.placar, 'a rota não começou')
    }
    // Acompanha o placar "X de N" até "Rota concluída".
    let ultimo = -1
    let desde = this.d.agora()
    for (;;) {
      e = await this.ler()
      const pl = e.placar
      if (!pl) throw new ErroRotina('o placar da rota sumiu')
      if (pl.acabou) {
        if (/conclu/i.test(pl.status)) {
          this.d.log('rota concluída', { conta: nome, status: pl.status })
          await this.clicar(SEL.placarFechar, false)
          return { feita: true, total: pl.total }
        }
        throw new ErroRotina(`a rota parou: ${pl.status}`)
      }
      if (pl.atual !== ultimo) {
        ultimo = pl.atual
        desde = this.d.agora()
        this.d.etapa(`${nome}: rota ${pl.atual} de ${pl.total}`)
      } else if (this.d.agora() - desde > this.t.semAvanco) {
        throw new ErroRotina(`a rota não sai do treinador ${pl.atual} de ${pl.total}`)
      }
      await this.passo()
    }
  }

  // ---------------------------------------------------------------- caça

  /** Mecânicas → Caças → card "Mais segura" → Usar este guia → Aplicar e caçar. */
  private async caca(): Promise<void> {
    await this.fecharJanelas()
    await this.clicar(SEL.mecanicas)
    await this.esperar(
      async () => (await this.exec<boolean>(scriptAtivo(SEL.secaoCacas))) || null,
      'as Mecânicas não abriram',
    )
    await this.clicar(SEL.secaoCacas)
    await this.clicarPonto(scriptPontoGuiaSeguro(), 'o card "Mais segura" não apareceu')
    const guia = await this.esperar(async () => {
      const g = await this.exec<{ botao: string; ativo: boolean; motivo: string }>(scriptLerGuia())
      return g.botao || g.motivo ? g : null
    }, 'o guia não abriu')
    if (!guia.ativo) throw new ErroRotina(guia.motivo || 'o jogo não deixou aplicar o guia')
    this.d.log('caça escolhida', { guia: guia.botao })
    await this.clicar(SEL.aplicarGuia)
    await this.esperarEstado((x) => x.cacando, 'a caça não ligou')
    await this.fecharJanelas()
  }

  // ---------------------------------------------------------------- base

  private async abrir(): Promise<void> {
    const p = await this.d.pagina()
    if (!p) throw new ErroRotina('a conta não abriu')
    this.p = p
  }

  private async exec<T>(codigo: string): Promise<T> {
    if (this.d.parar()) throw new Parada()
    if (!this.p) await this.abrir()
    return this.p!.executar<T>(codigo, 15_000)
  }

  private async ler(): Promise<EstadoPokeAfk> {
    const e = normalizarEstado(await this.exec<unknown>(scriptLer()).catch(() => null))
    return (
      e ?? {
        tela: 'carregando',
        nomeContinuar: null,
        captcha: false,
        conta: null,
        placar: null,
        mapaAberto: false,
        janelaRota: false,
        contas: null,
        senhaPedida: null,
        cacando: false,
      }
    )
  }

  /** Clica com o mouse real do Windows; o cursor percorre a tela até o elemento. */
  private async clicarFisico(codigo: string): Promise<boolean> {
    if (this.d.parar()) throw new Parada()
    if (!this.p) await this.abrir()
    const ok = await this.p!.clicarFisico(codigo)
    if (this.d.parar()) throw new Parada()
    return ok
  }

  /** Clica no ponto do script, esperando o alvo aparecer. */
  private async clicarPonto(codigo: string, erro: string): Promise<void> {
    await this.esperar(async () => (await this.clicarFisico(codigo)) || null, erro)
    await this.d.esperar(this.t.clique)
  }

  /** Clica; com `obrigatorio`, falta do botão vira erro. */
  private async clicar(seletor: string, obrigatorio = true): Promise<boolean> {
    const codigo = scriptPonto(seletor)
    if (obrigatorio) {
      await this.clicarPonto(codigo, `não achou ou não conseguiu clicar em ${seletor}`)
      return true
    }
    const ok = await this.clicarFisico(codigo)
    if (ok) await this.d.esperar(this.t.clique)
    return ok
  }

  private async clicarTexto(texto: string): Promise<void> {
    await this.clicarPonto(scriptPontoTexto(texto), `não achou o botão "${texto}"`)
  }

  private async existe(seletor: string): Promise<boolean> {
    return this.exec<boolean>(`!!document.querySelector(${JSON.stringify(seletor)})`)
  }

  /** Fecha mapa, rota, contas e mecânicas (Esc, até 4 vezes). */
  private async fecharJanelas(): Promise<void> {
    // O mouse real não atravessa o que está por cima: o resumo de quem estava fora sai primeiro.
    if (await this.clicarFisico(scriptPontoResumo())) await this.d.esperar(this.t.clique)
    for (let i = 0; i < 4; i++) {
      const e = await this.ler()
      const aberta =
        e.mapaAberto ||
        e.janelaRota ||
        !!e.contas ||
        (await this.exec<boolean>('!!document.querySelector(".modal.open, .modal.mapa-open")'))
      if (!aberta) return
      // O "✕" da faixa da janela; sem ele, Esc.
      if (!(await this.clicar(SEL.fecharJanela, false))) await this.exec(scriptEsc())
      await this.d.esperar(this.t.clique)
    }
  }

  private async esperarEstado(cond: (e: EstadoPokeAfk) => boolean, erro: string): Promise<EstadoPokeAfk> {
    return this.esperar(async () => {
      const e = await this.ler()
      return cond(e) ? e : null
    }, erro)
  }

  private async esperar<T>(f: () => Promise<T | null>, erro: string, ms = this.t.janela): Promise<T> {
    const ate = this.d.agora() + ms
    for (;;) {
      const r = await f()
      if (r !== null && r !== false) return r
      if (this.d.agora() >= ate) throw new ErroRotina(erro)
      await this.passo()
    }
  }

  private async passo(): Promise<void> {
    if (this.d.parar()) throw new Parada()
    await this.d.esperar(this.t.passo)
  }
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Resumo de uma linha para o aviso e o histórico. */
export function resumir(r: ResultadoRotina): string {
  if (r.erro && !r.contas.length) return `Automação da PokeAFK não rodou: ${r.erro}`
  const partes = r.contas.map((c) => {
    const rota =
      c.rota === 'feita'
        ? `rota ${c.treinadores ?? ''}`.trim()
        : c.rota === 'nada'
          ? 'sem rota hoje'
          : c.rota === 'pulada'
            ? ''
            : 'rota falhou'
    const caca = c.caca === 'ok' ? 'caçando' : c.caca === 'falhou' ? 'caça falhou' : ''
    return `${c.conta}: ${[rota, caca].filter(Boolean).join(', ')}${c.erro ? ` (${c.erro})` : ''}`
  })
  return `${r.ok ? 'Automação da PokeAFK concluída' : 'Automação da PokeAFK com falhas'}. ${partes.join(' · ')}${r.erro ? ` · ${r.erro}` : ''}`
}
