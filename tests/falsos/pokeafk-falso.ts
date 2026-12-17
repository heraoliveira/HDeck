/**
 * Uma PokeAFK de mentira, com os mesmos marcadores do jogo de verdade (data-*, classes), para testar a
 * automação da RN-195 sem o jogo. Roda no `document` do happy-dom.
 */

import type { ResultadoClique } from '../../src/main/nucleo/portas.ts'

/** Roda um script da automação no documento global (como o mundo isolado faz na página de verdade). */
export function rodarNoDocumento<T = unknown>(codigo: string): T {
  return new Function(`return (${codigo})`)() as T
}

/**
 * O happy-dom não calcula layout. Aqui cada elemento visível ocupa um quadrado só dele (a posição é a ordem no
 * documento), e o resumo de quem estava fora cobre o HUD, como no jogo.
 */
export function layoutFalso(): void {
  const visivel = (el: Element) => el.isConnected && !el.closest('[hidden],[inert]')
  const todos = () => [...document.querySelectorAll('*')]
  Element.prototype.getClientRects = function (this: Element) {
    return (visivel(this) ? [{}] : []) as unknown as DOMRectList
  }
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return { left: todos().indexOf(this) * 10, top: 0, width: 10, height: 10 } as DOMRect
  }
  Element.prototype.scrollIntoView = () => {}
  document.elementFromPoint = (x: number) => {
    const el = todos()[Math.floor(x / 10)] ?? null
    if (!el || !visivel(el)) return null
    return (el.closest('.hud') && document.querySelector('.resumo')) || el
  }
}

/** O mouse do Windows nos testes: acha o ponto pelo script e clica no que está ali. */
export function clicarNoPonto(codigo: string): ResultadoClique {
  const p = rodarNoDocumento<{ x: number; y: number } | null>(codigo)
  const el = p && document.elementFromPoint(p.x, p.y)
  if (!el) return 'semAlvo'
  ;(el as HTMLElement).click()
  return 'ok'
}

export type OpcoesFalso = {
  contas: string[]
  /** Senha das contas (a mesma para todas, como na conta da dona). */
  senha: string
  /** Treinadores da rota de cada conta hoje (0 = já fez tudo hoje). */
  rota: Record<string, number>
  /** Contas que pedem senha na troca. */
  pedemSenha?: string[]
  /** E-mail de login de cada conta (o jogo aceita o e-mail no campo de login). */
  emails?: Record<string, string>
  /** Começa na tela inicial do site, em "Continuar como <nome>" ou já no jogo. */
  inicio?: { tela: 'site' | 'continuar' | 'jogo'; conta: string }
  /** A rota dessa conta para sozinha no treinador N, nas primeiras X vezes. */
  rotaPara?: { conta: string; noTreinador: number; vezes: number }
  /** Card seguro também marcado como "Mais XP" (dois rótulos). */
  seguroComXp?: boolean
  captcha?: boolean
  /** Ao entrar em cada conta, o jogo mostra "Enquanto você estava fora" por cima do HUD. */
  resumoOffline?: boolean
  /** Milissegundos por treinador. */
  passoRota?: number
}

export class PokeAfkFalso {
  tela: 'site' | 'continuar' | 'login' | 'jogo'
  conta: string
  cacando = new Map<string, string>()
  feitos = new Map<string, number>()
  modal: '' | 'mapa' | 'rota' | 'mecanicas' | 'contas' = ''
  npcs = false
  menu = false
  cacas = false
  guia = ''
  perguntaTroca = ''
  pedidoSenha = ''
  rotaAtiva: { conta: string; atual: number; total: number; status: string; acabou: boolean } | null = null
  paradas = 0
  liberadas = new Set<string>()
  log: string[] = []
  resumo: boolean
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly fim = new AbortController()

  constructor(
    private readonly doc: Document,
    readonly o: OpcoesFalso,
  ) {
    this.tela = o.inicio?.tela ?? 'site'
    this.conta = o.inicio?.conta ?? o.contas[0]!
    this.resumo = !!o.resumoOffline
    for (const c of o.contas) if (!o.pedemSenha?.includes(c)) this.liberadas.add(c)
    const op = { signal: this.fim.signal }
    doc.addEventListener('click', (ev) => this.clique(ev.target as Element), op)
    doc.addEventListener(
      'keydown',
      (ev) => {
        if ((ev as KeyboardEvent).key === 'Escape') this.fecharModal()
      },
      op,
    )
    this.desenhar()
  }

  parar(): void {
    if (this.timer) clearInterval(this.timer)
    this.fim.abort()
  }

  private fecharModal(): void {
    this.modal = ''
    this.npcs = false
    this.cacas = false
    this.guia = ''
    this.menu = false
    this.perguntaTroca = ''
    this.pedidoSenha = ''
    this.desenhar()
  }

  private clique(el: Element): void {
    const at = (s: string) => el.closest(s)
    if (at('.resumo button')) {
      this.resumo = false
      this.log.push(`resumo ${this.conta}`)
    } else if (at('[data-play]')) this.tela = 'continuar'
    else if (at('[data-cont]')) this.tela = 'jogo'
    else if (at('[data-other]')) this.tela = 'login'
    else if (at('[data-login]')) {
      const f = this.doc.querySelector('form.login')!
      const nome = (f.querySelector('input[name="name"]') as HTMLInputElement).value
      const senha = (f.querySelector('input[name="pass"]') as HTMLInputElement).value
      const porEmail = Object.entries(this.o.emails ?? {}).find(([, e]) => e === nome)?.[0]
      // Conta com e-mail só entra pelo e-mail (o nome do treinador é só apelido).
      const quem = porEmail ?? (this.o.emails?.[nome] ? null : nome)
      if (quem && senha === this.o.senha && this.o.contas.includes(quem)) {
        this.conta = quem
        this.tela = 'jogo'
      }
    } else if (at('[data-act="map"]')) this.modal = 'mapa'
    else if (at('[data-show="npcs"]')) this.npcs = true
    else if (at('.mx-routego')) this.modal = 'rota'
    else if (at('[data-arp="go"]')) this.comecarRota()
    else if (at('[data-arc="close"]')) this.rotaAtiva = null
    else if (at('[data-act="mechanics"]')) this.modal = 'mecanicas'
    else if (at('[data-mc-go="hunts"]')) this.cacas = true
    else if (at('[data-mc-guide]')) this.guia = at('[data-mc-guide]')!.getAttribute('data-mc-guide')!
    else if (at('[data-mc-confirm]')) {
      this.cacando.set(this.conta, this.guia)
      this.log.push(`caça ${this.conta} ${this.guia}`)
      this.modal = ''
      this.cacas = false
      this.guia = ''
    } else if (at('.hud-pmenu-btn')) this.menu = !this.menu
    else if (at('[data-act="accountGroup"]')) {
      this.menu = false
      this.modal = 'contas'
    } else if (at('[data-ah-switch]')) {
      const nome = at('[data-ah-switch]')!.getAttribute('data-ah-switch')!
      if (this.perguntaTroca !== nome) this.perguntaTroca = nome
      else if (this.liberadas.has(nome)) this.trocar(nome)
      else this.pedidoSenha = nome
    } else if (at('.agv-login .lb-go')) {
      const v = (this.doc.querySelector('[data-agv-upass]') as HTMLInputElement).value
      if (v === this.o.senha) {
        this.liberadas.add(this.pedidoSenha)
        this.trocar(this.pedidoSenha)
      }
    } else return
    this.desenhar()
  }

  private trocar(nome: string): void {
    // Troca de conta: o jogo some um instante e volta já na conta nova.
    this.log.push(`troca ${nome}`)
    this.modal = ''
    this.perguntaTroca = ''
    this.pedidoSenha = ''
    this.rotaAtiva = null
    this.tela = 'site'
    this.desenhar()
    setTimeout(() => {
      this.conta = nome
      this.tela = 'jogo'
      this.resumo = !!this.o.resumoOffline
      this.desenhar()
    }, 15)
  }

  private comecarRota(): void {
    const total = (this.o.rota[this.conta] ?? 0) - (this.feitos.get(this.conta) ?? 0)
    this.modal = ''
    this.npcs = false
    if (total <= 0) return
    const conta = this.conta
    this.rotaAtiva = { conta, atual: 1, total, status: 'Em batalha', acabou: false }
    this.log.push(`rota ${conta} ${total}`)
    if (this.o.passoRota === 0) {
      // Rota que acaba no mesmo instante em que começa (antes de a automação ler o placar).
      this.rotaAtiva = {
        conta,
        atual: total,
        total,
        status: `Rota concluída: ${total} de ${total} vencidos.`,
        acabou: true,
      }
      this.feitos.set(conta, this.o.rota[conta] ?? 0)
      return
    }
    this.timer = setInterval(() => {
      const r = this.rotaAtiva
      if (!r || r.acabou || this.conta !== conta) return
      const p = this.o.rotaPara
      if (p && p.conta === conta && r.atual === p.noTreinador && this.paradas < p.vezes) {
        this.paradas++
        r.acabou = true
        r.status = 'Rota automática parada.'
      } else if (r.atual >= r.total) {
        r.acabou = true
        r.status = `Rota concluída: ${r.total} de ${r.total} vencidos.`
        this.feitos.set(conta, this.o.rota[conta] ?? 0)
      } else r.atual++
      this.desenhar()
      if (r.acabou && this.timer) clearInterval(this.timer)
    }, this.o.passoRota ?? 5)
  }

  desenhar(): void {
    const b = this.doc.body
    if (this.tela === 'site') {
      b.innerHTML = '<main class="site"><button class="site-btn play" data-play>JOGAR</button></main>'
      return
    }
    if (this.tela === 'continuar') {
      b.innerHTML = `<div class="tm-panel" data-state="continue"><div class="who"><div class="name">${this.conta}</div></div>
        <button class="gba-btn primary" data-cont><span>Continuar como ${this.conta}</span></button>
        <div class="links"><button class="link" data-other>Entrar com outra conta</button></div></div>`
      return
    }
    if (this.tela === 'login') {
      b.innerHTML = `<div class="tm-panel" data-state="login"><form class="login"><input name="name" value=""><input name="pass" type="password">
        <button class="gba-btn primary" type="button" data-login>Entrar no jogo</button></form>
        ${this.o.captcha ? '<div class="cf-turnstile"></div>' : ''}</div>`
      return
    }
    const r = this.rotaAtiva
    const placar = r
      ? `<div class="arc${r.acabou ? ' done' : ''}" role="status"><span class="arc-main"><span class="arc-h"><span>ROTA AUTOMÁTICA</span><span class="arc-n">${r.atual} de ${r.total}</span></span><span class="arc-s">${r.status}</span></span>${r.acabou ? '<button data-arc="close">×</button>' : '<button data-arc="stop">PARAR</button>'}</div>`
      : ''
    const restante = (this.o.rota[this.conta] ?? 0) - (this.feitos.get(this.conta) ?? 0)
    const mapa =
      this.modal === 'mapa'
        ? `<div class="modal mapa-open"><div data-win="map"><nav class="mx-tabs"><button class="mx-tab on" data-region="kanto">Kanto</button></nav>
          <button data-show="npcs">NPCs</button>
          <span class="mx-routeslot">${this.npcs ? `<button class="mx-routego" data-act="route" data-route-region="kanto"${restante > 0 ? '' : ' disabled'}>Rota automática</button>` : ''}</span></div></div>`
        : ''
    const rota =
      this.modal === 'rota'
        ? `<div class="arp-back"><div class="arp" role="dialog"><button class="arp-mode-b on" data-arp="mode" data-mode="foot">A pé</button>
          <button class="arp-pick" data-arp="all" disabled>Marcar tudo</button><button class="arp-go" data-arp="go">Começar a rota</button></div></div>`
        : ''
    const tags = (kinds: string[]) =>
      `<span class="mc-pick-tags">${kinds.map((k) => `<span class="mc-pick-tag is-${k}">x</span>`).join('')}</span>`
    const card = (id: string, kinds: string[]) =>
      `<article class="mc-pick">${tags(kinds)}<h4>${id}</h4><div class="mc-pick-go"><button class="mc-btn is-main" data-mc-guide="${id}">Usar este guia</button></div></article>`
    const mec =
      this.modal === 'mecanicas'
        ? `<div class="modal open"><div class="mc"><button class="mc-rail-i" data-mc-go="hunts">Caças</button>
          ${this.cacas ? card('ruin-valley', this.o.seguroComXp ? ['loot'] : ['xp']) + card('safari', ['loot']) + card('rota-29', this.o.seguroComXp ? ['xp', 'safe'] : ['safe']) : ''}
          ${this.guia ? `<section class="mc-guide"><button class="mc-btn is-main" data-mc-confirm="${this.guia}">Aplicar e caçar em ${this.guia}</button></section>` : ''}</div></div>`
        : ''
    const contas =
      this.modal === 'contas'
        ? `<div class="modal open"><div class="ah-accts">${this.o.contas
            .map((c) =>
              c === this.conta
                ? `<div class="ah-acct me"><span class="ah-acct-t"><b title="${c}">${c}</b><small>esta conta</small></span></div>`
                : `<div class="ah-acct"><span class="ah-acct-t"><b title="${c}">${c}</b></span><button class="ah-switch" data-ah-switch="${c}">${this.perguntaTroca === c ? 'Trocar?' : 'Jogar'}</button></div>`,
            )
            .join('')}</div>
          ${this.pedidoSenha ? `<div class="agv"><form class="agv-pane agv-login" data-agv-unlock="${this.pedidoSenha}"><input type="password" data-agv-upass><button type="button" class="lb-btn lb-go">Entrar</button></form></div>` : ''}</div>`
        : ''
    b.innerHTML = `<div class="hud world-hud"><nav class="hud-topbar"><button data-act="map">Mapa</button></nav>
      <div class="hud-player"><button class="hud-trainer-name">${this.conta}</button><button class="hud-pmenu-btn">☰</button>
      <div class="hud-pmenu" id="hud-pmenu"${this.menu ? '' : ' inert'}><button data-act="accountGroup">Contas vinculadas</button></div></div>
      <div class="scene"><div class="hud-quick"><button class="hud-act hunt" data-act="hunt">${this.cacando.has(this.conta) ? 'PARAR CAÇA' : 'CAÇAR'}</button></div></div>
      <button class="hud-act" data-act="mechanics">MECÂNICAS</button></div>${this.resumo ? '<aside class="resumo"><h2>Enquanto você estava fora</h2><footer><button>OK</button></footer></aside>' : ''}${placar}${mapa}${rota}${mec}${contas}`
  }
}
