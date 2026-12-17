/**
 * RN-195: o que a automação da PokeAFK lê e faz dentro da página do jogo. Tudo por marcadores do próprio jogo
 * (`data-*` e classes): a janela pode ter qualquer tamanho. O clique em si é do mouse real do Windows; os
 * scripts daqui só dizem em que ponto da página clicar.
 * Cada chamada é um script curto e completo (roda num mundo isolado novo a cada vez).
 */

export const SEL = {
  // Tela inicial do site, antes do jogo.
  jogarSite: '[data-play]',
  // Tela de entrada do jogo.
  continuar: '[data-cont]',
  outraConta: '[data-other]',
  formLogin: 'form.login',
  usuario: 'form.login input[name="name"]',
  senha: 'form.login input[name="pass"]',
  entrar: 'form.login [data-login]',
  // HUD do jogo.
  hud: '.hud.world-hud',
  nome: '.hud.world-hud .hud-trainer-name',
  mapa: '.hud.world-hud > nav.hud-topbar > [data-act="map"]',
  mecanicas: '.hud.world-hud [data-act="mechanics"]',
  menuTreinador: '.hud.world-hud .hud-pmenu-btn',
  contasVinculadas: '#hud-pmenu [data-act="accountGroup"]',
  caca: '.hud.world-hud .hud-act.hunt[data-act="hunt"]',
  // Mapa: região, NPCs e o botão da rota automática.
  janelaMapa: '[data-win="map"]',
  kanto: '[data-win="map"] .mx-tab[data-region="kanto"]',
  npcs: '[data-win="map"] [data-show="npcs"]',
  rotaMapa: '[data-win="map"] .mx-routego[data-act="route"][data-route-region="kanto"]',
  // Janela da rota automática.
  janelaRota: '.arp:not(.rla)',
  marcarTudo: '.arp [data-arp="all"]',
  aPe: '.arp [data-arp="mode"][data-mode="foot"]',
  comecar: '.arp [data-arp="go"]',
  // Placar da rota (fica no topo; muda de lugar na batalha, mas é o mesmo elemento).
  placar: '.arc',
  placarN: '.arc .arc-n',
  placarStatus: '.arc .arc-s',
  placarFechar: '.arc [data-arc="close"]',
  // Mecânicas → Caças → card "Mais segura".
  secaoCacas: '[data-mc-go="hunts"]',
  cardSeguro: 'article.mc-pick',
  tagSegura: '.mc-pick-tag.is-safe',
  usarGuia: '[data-mc-guide]',
  aplicarGuia: '[data-mc-confirm]',
  // "✕" da janela aberta do jogo (mapa, mecânicas, contas).
  fecharJanela: '.modal.open .band .close, .modal.mapa-open .band .close',
  // Contas vinculadas.
  contaAtual: '.ah-acct.me',
  trocar: (nome: string) => `[data-ah-switch="${cssTexto(nome)}"]`,
  senhaConta: '[data-agv-upass]',
  entrarConta: '.agv-login .lb-go',
} as const

/** Aspas e barras dentro de um seletor de atributo. */
function cssTexto(s: string): string {
  return s.replace(/["\\]/g, (c) => `\\${c}`)
}

export type Tela = 'site' | 'continuar' | 'login' | 'outraSessao' | 'jogo' | 'carregando'

export type Placar = {
  /** Treinador atual da rota (o "X" de "X de N"). */
  atual: number
  /** Total de treinadores da rota (o "N"). */
  total: number
  /** A rota acabou (concluída ou parada). */
  acabou: boolean
  /** Texto do placar ("Em batalha", "Rota concluída: 18 de 18 vencidos."). */
  status: string
}

export type ContaVinculada = { nome: string; atual: boolean; jogavel: boolean }

export type EstadoPokeAfk = {
  tela: Tela
  /** Nome em "Continuar como …" (tela de entrada). */
  nomeContinuar: string | null
  /** A tela de login pede verificação humana (captcha): a automação não passa daqui. */
  captcha: boolean
  /** Treinador logado (nome no HUD). */
  conta: string | null
  placar: Placar | null
  mapaAberto: boolean
  janelaRota: boolean
  /** Janela de contas vinculadas aberta: as contas, na ordem do jogo. */
  contas: ContaVinculada[] | null
  /** Pedido de senha ao trocar de conta: o nome da conta. */
  senhaPedida: string | null
  /** Caça ligada (o botão diz "Parar caça"). */
  cacando: boolean
}

/** Lê o placar "X de N" (com ou sem o texto do fim). */
export function lerPlacar(n: string, status: string, terminado: boolean): Placar | null {
  const m = /(\d[\d.]*)\s*de\s*(\d[\d.]*)/i.exec(n)
  if (!m) return null
  const num = (s: string) => Number(s.replace(/\./g, ''))
  const fim = /rota conclu[ií]da|rota autom[aá]tica parada/i.test(status)
  return { atual: num(m[1]!), total: num(m[2]!), acabou: terminado || fim, status: status.trim() }
}

const BIBLIOTECA = `
const q = (s) => document.querySelector(s);
const visivel = (el) => !!el && el.isConnected && !el.closest('[hidden],[inert]') && el.getClientRects().length > 0;
const texto = (el) => (el && el.textContent || '').replace(/\\s+/g, ' ').trim();
const ativo = (el) => visivel(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
// Um ponto do elemento que o mouse alcança de verdade (nada por cima), e o tamanho da página para a conversão.
function ponto(el) {
  if (!el) return null;
  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.5, 0.25], [0.5, 0.75]]) {
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    const topo = document.elementFromPoint(x, y);
    if (topo && el.contains(topo)) return { x, y, largura: innerWidth, altura: innerHeight };
  }
  return null;
}
function preencher(el, valor) {
  if (!el) return false;
  const proto = Object.getPrototypeOf(el);
  const d = Object.getOwnPropertyDescriptor(proto, 'value');
  el.focus();
  if (d && d.set) d.set.call(el, valor); else el.value = valor;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value === valor;
}
`

/** Script que lê a tela do jogo e devolve um EstadoPokeAfk. */
export function scriptLer(): string {
  return `(() => {${BIBLIOTECA}
    const S = ${JSON.stringify(SEL, (_k, v) => (typeof v === 'function' ? undefined : v))};
    const painel = q('[data-state="continue"], [data-state="login"]');
    const estadoPainel = painel && visivel(painel) ? painel.dataset.state : '';
    const hud = q(S.hud);
    const outra = [...document.querySelectorAll('button')].find((b) => visivel(b) && /^JOGAR AQUI$/i.test(texto(b)));
    let tela = 'carregando';
    if (outra) tela = 'outraSessao';
    else if (estadoPainel === 'continue') tela = 'continuar';
    else if (estadoPainel === 'login') tela = 'login';
    else if (visivel(q(S.jogarSite))) tela = 'site';
    else if (hud && visivel(q(S.nome))) tela = 'jogo';
    const placar = q(S.placar);
    let contas = null;
    const me = q(S.contaAtual);
    if (me && visivel(me)) {
      contas = [...document.querySelectorAll('.ah-accts .ah-acct')].map((a) => {
        const b = a.querySelector('.ah-acct-t b');
        const sw = a.querySelector('[data-ah-switch]');
        return { nome: (b && (b.getAttribute('title') || texto(b))) || '', atual: a.classList.contains('me'), jogavel: !!sw && !sw.disabled };
      }).filter((c) => c.nome);
    }
    const pedido = q('[data-agv-unlock]');
    const cacaBtn = q(S.caca);
    const nomeCont = painel && estadoPainel === 'continue' ? texto(painel.querySelector('.who .name')) : null;
    return {
      tela,
      nomeContinuar: nomeCont || null,
      captcha: !!document.querySelector('.cf-turnstile, iframe[src*="challenges.cloudflare.com"], iframe[src*="hcaptcha"], iframe[src*="recaptcha"], [data-captcha]'),
      conta: texto(q(S.nome)) || null,
      placar: placar && placar.isConnected ? { n: texto(placar.querySelector('.arc-n')), status: texto(placar.querySelector('.arc-s')), done: placar.classList.contains('done') } : null,
      mapaAberto: visivel(q(S.janelaMapa)),
      janelaRota: visivel(q(S.janelaRota)),
      contas,
      senhaPedida: pedido && visivel(pedido) ? pedido.getAttribute('data-agv-unlock') : null,
      cacando: !!cacaBtn && /parar/i.test(texto(cacaBtn)),
    };
  })()`
}

/** Placar bruto do script → Placar. */
export function normalizarEstado(bruto: unknown): EstadoPokeAfk | null {
  if (!bruto || typeof bruto !== 'object') return null
  const b = bruto as Record<string, unknown> & { placar: { n: string; status: string; done: boolean } | null }
  const telas: Tela[] = ['site', 'continuar', 'login', 'outraSessao', 'jogo', 'carregando']
  if (!telas.includes(b.tela as Tela)) return null
  const contas = Array.isArray(b.contas)
    ? (b.contas as ContaVinculada[]).filter((c) => c && typeof c.nome === 'string' && c.nome)
    : null
  return {
    tela: b.tela as Tela,
    nomeContinuar: typeof b.nomeContinuar === 'string' ? b.nomeContinuar : null,
    captcha: b.captcha === true,
    conta: typeof b.conta === 'string' ? b.conta : null,
    placar: b.placar
      ? lerPlacar(String(b.placar.n ?? ''), String(b.placar.status ?? ''), !!b.placar.done)
      : null,
    mapaAberto: b.mapaAberto === true,
    janelaRota: b.janelaRota === true,
    contas,
    senhaPedida: typeof b.senhaPedida === 'string' ? b.senhaPedida : null,
    cacando: b.cacando === true,
  }
}

/** Onde clicar no primeiro elemento do seletor que estiver visível e habilitado (null = não dá para clicar). */
export function scriptPonto(seletor: string): string {
  return `(() => {${BIBLIOTECA}
    return ponto([...document.querySelectorAll(${JSON.stringify(seletor)})].find(ativo));
  })()`
}

/** Onde clicar no botão visível cujo texto é exatamente este (sem diferença de maiúsculas). */
export function scriptPontoTexto(textoAlvo: string): string {
  return `(() => {${BIBLIOTECA}
    const alvo = ${JSON.stringify(textoAlvo.toUpperCase())};
    return ponto([...document.querySelectorAll('button')].find((b) => ativo(b) && texto(b).toUpperCase() === alvo));
  })()`
}

/** Onde clicar no "OK" do resumo "Enquanto você estava fora", que o jogo abre por cima dos botões ao entrar. */
export function scriptPontoResumo(): string {
  return `(() => {${BIBLIOTECA}
    const doResumo = (b) => {
      for (let p = b.parentElement, i = 0; p && p !== document.body && i < 6; p = p.parentElement, i++)
        if (/enquanto voc[eê] estava fora/i.test(texto(p))) return true;
      return false;
    };
    return ponto([...document.querySelectorAll('button')].find((b) => ativo(b) && /^ok$/i.test(texto(b)) && doResumo(b)));
  })()`
}

/** O elemento existe, está visível e habilitado? */
export function scriptAtivo(seletor: string): string {
  return `(() => {${BIBLIOTECA}
    return [...document.querySelectorAll(${JSON.stringify(seletor)})].some(ativo);
  })()`
}

/** Preenche um campo (como se fosse digitado); true se o valor ficou. */
export function scriptPreencher(seletor: string, valor: string): string {
  return `(() => {${BIBLIOTECA}
    return preencher(q(${JSON.stringify(seletor)}), ${JSON.stringify(valor)});
  })()`
}

/** Fecha a janela aberta do jogo (Esc). */
export function scriptEsc(): string {
  return `(() => {
    for (const alvo of [document.activeElement || document.body, document, window])
      alvo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    return true;
  })()`
}

/** Mecânicas → Caças: onde clicar em "Usar este guia" do card "Mais segura" (mesmo com outra etiqueta junto). */
export function scriptPontoGuiaSeguro(): string {
  return `(() => {${BIBLIOTECA}
    const S = ${JSON.stringify({ card: SEL.cardSeguro, tag: SEL.tagSegura, usar: SEL.usarGuia })};
    const card = [...document.querySelectorAll(S.card)].find((c) => visivel(c) && c.querySelector(S.tag));
    const usar = card && card.querySelector(S.usar);
    return ativo(usar) ? ponto(usar) : null;
  })()`
}

/** Texto do botão de aplicar o guia ("Aplicar e caçar em Rota 29"), ou o motivo do jogo para não deixar. */
export function scriptLerGuia(): string {
  return `(() => {${BIBLIOTECA}
    const b = q(${JSON.stringify(SEL.aplicarGuia)});
    const porque = q('.mc-guide-why');
    return { botao: b && visivel(b) ? texto(b) : '', ativo: ativo(b), motivo: porque && visivel(porque) ? texto(porque) : '' };
  })()`
}
