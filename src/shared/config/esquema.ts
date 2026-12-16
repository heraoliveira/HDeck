import { z } from 'zod'
import { tiposAviso } from '../tipos/dominio.ts'

/**
 * Configuração do HDeck. Todos os padrões são os das capturas e do REGRAS.md.
 * `prefault` faz o Zod preencher os padrões aninhados a partir de `{}`.
 */

const umDe = <T extends readonly [number, ...number[]]>(valores: T, padrao: T[number]) =>
  z
    .number()
    .refine((v) => (valores as readonly number[]).includes(v), { message: 'valor fora das opções' })
    .default(padrao)

export const OPCOES = {
  restaurar: ['ligados', 'todos', 'nenhum'] as const,
  tema: ['escuro', 'claro', 'sistema'] as const,
  semDadosMin: [0, 1, 2, 5, 10, 30] as const,
  fotoSeg: [1, 2, 5, 10, 30] as const,
  voltarFotoSeg: [0, 30, 60, 300] as const,
  recarregarH: [0, 2, 4, 6, 12, 24] as const,
  memoriaMB: [0, 1024, 1536, 2048, 3072] as const,
  cacheDias: [0, 1, 7] as const,
  // RN-093: 'minima' = a menor qualidade que a transmissão oferece (padrão de instalações novas).
  qualidade: ['minima', '160p', '360p', '480p', '720p', 'auto'] as const,
  livesPorConta: [0, 1, 2, 3, 5] as const,
  religarMin: [30, 60, 120, 240, 360] as const,
  som: ['todas', 'ativa', 'nenhuma'] as const,
  somAviso: ['sino', 'bip', 'gota', 'arquivo'] as const,
  canalAtualizacao: ['estavel', 'teste'] as const,
} as const

/** RN-008: blocos e botões que podem ir para o painel direito. */
export const SECOES_PAINEL = [
  'acoes',
  'lives',
  'consumo',
  'otimizar',
  'historico',
  'endereco',
  'zoom',
  'foraDaTela',
  'notas',
] as const
export const BOTOES_PAINEL = [
  'inicio',
  'recarregar',
  'som',
  'destacar',
  'otimizar',
  'renomear',
  'endereco',
  'login',
  'preencher',
  'lives',
  'mover',
  'duplicar',
  'devtools',
  'limpar',
  'excluir',
  'foco',
  'ligar',
  'mais',
] as const

const canaisDoTipo = (ligado: boolean) =>
  z
    .object({
      windows: z.boolean().default(ligado),
      som: z.boolean().default(ligado),
      selo: z.boolean().default(ligado),
      discord: z.boolean().default(ligado),
      telegram: z.boolean().default(ligado),
    })
    .prefault({})

/**
 * RN-111 (alterada a pedido da dona): por padrão só avisa o que acontece no jogo ou é importante (conta
 * caiu, travou, texto vigiado, login pedido, sem internet…). Estes ficam só no histórico até ela ligar.
 */
export const AVISOS_DISCRETOS = ['ping', 'memoria', 'live', 'limite_contas'] as const

const tiposAvisoConfig = z
  .object(
    Object.fromEntries(
      tiposAviso.map((t) => [t, canaisDoTipo(!(AVISOS_DISCRETOS as readonly string[]).includes(t))]),
    ) as Record<(typeof tiposAviso)[number], ReturnType<typeof canaisDoTipo>>,
  )
  .prefault({})

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

/** RN-195: a rotina diária da PokeAFK de uma conta (rota de Kanto e caça mais segura, nas contas vinculadas). */
export const automacaoPokeAfkSchema = z
  .object({
    /** Agendada: roda sozinha todo dia no horário. */
    ligada: z.boolean().default(false),
    horario: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default('00:10'),
    /** Nome do treinador da conta principal (as outras são as vinculadas a ela no jogo). */
    principal: z.string().max(40).default(''),
    /** Dia (AAAA-MM-DD, hora local) da última vez que rodou pela agenda: roda uma vez por dia. */
    ultimoDia: z.string().max(10).default(''),
    ultimo: z
      .object({ em: z.number(), ok: z.boolean(), resumo: z.string().max(2000) })
      .nullable()
      .default(null),
  })
  .prefault({})

export const configSchema = z.object({
  versao: z.literal(6).default(6),
  geral: z
    .object({
      iniciarComWindows: z.boolean().default(false),
      abrirNaBandeja: z.boolean().default(false),
      fecharVaiParaBandeja: z.boolean().default(true),
      restaurarAoAbrir: z.enum(OPCOES.restaurar).default('ligados'),
      abrirAosPoucosSeg: z.number().int().min(0).max(60).default(3),
      impedirDormir: z.boolean().default(true),
      tema: z.enum(OPCOES.tema).default('escuro'),
      confirmarAoSair: z.boolean().default(true),
      atalhos: z.record(z.string(), z.string().max(40)).default({}),
    })
    .prefault({}),
  queda: z
    .object({
      recarregarQuandoCair: z.boolean().default(true),
      esperaQuedaSeg: z.number().int().min(15).max(300).default(45),
      recarregarAoAcordar: z.boolean().default(true),
      avisarSemDadosMin: umDe(OPCOES.semDadosMin, 0),
      recarregarSeTravar: z.boolean().default(true),
      travadaSeg: z.number().int().min(5).max(300).default(30),
      recarregarSeFechar: z.boolean().default(true),
    })
    .prefault({}),
  economia: z
    .object({
      modoEconomico: z.boolean().default(true),
      // RN-052 (alterada): 5 s. Cada foto acorda a conta oculta; a 1 s isso custava ~3x a CPU (MEDICOES).
      fotoACadaSeg: umDe(OPCOES.fotoSeg, 5),
      voltarAFotoSeg: umDe(OPCOES.voltarFotoSeg, 0),
    })
    .prefault({}),
  otimizacao: z
    .object({
      recarregarACadaH: umDe(OPCOES.recarregarH, 0),
      limiteMemoriaMB: umDe(OPCOES.memoriaMB, 0),
      limparCacheDias: umDe(OPCOES.cacheDias, 0),
    })
    .prefault({}),
  lives: z
    .object({
      ligadas: z.boolean().default(true),
      economico: z.boolean().default(true),
      qualidade: z.enum(OPCOES.qualidade).default('minima'),
      porConta: umDe(OPCOES.livesPorConta, 0),
      voltarAoCanal: z.boolean().default(true),
      desligarEncerrada: z.boolean().default(true),
      religar: z.boolean().default(false),
      religarACadaMin: umDe(OPCOES.religarMin, 120),
      mostrarEmTodas: z.boolean().default(false),
    })
    .prefault({}),
  som: z.object({ modo: z.enum(OPCOES.som).default('todas') }).prefault({}),
  avisos: z
    .object({
      windows: z.boolean().default(true),
      som: z.boolean().default(true),
      selo: z.boolean().default(true),
      piscar: z.boolean().default(false),
      discord: z.boolean().default(false),
      telegram: z.boolean().default(false),
      telegramChatId: z.string().max(40).default(''),
      somEscolhido: z.enum(OPCOES.somAviso).default('sino'),
      somArquivo: z.string().max(500).default(''),
      volume: z.number().min(0).max(1).default(0.7),
      tipos: tiposAvisoConfig,
      semInternetMin: z.number().int().min(1).max(120).default(5),
      silencio: z
        .object({
          ligado: z.boolean().default(false),
          inicio: hora.default('23:00'),
          fim: hora.default('07:00'),
        })
        .prefault({}),
      varreduraSeg: z.number().int().min(2).max(60).default(5),
    })
    .prefault({}),
  cofre: z
    .object({
      senhaMestra: z.boolean().default(false),
      trancarAposMin: z.number().int().min(1).max(240).default(15),
    })
    .prefault({}),
  ping: z
    .object({
      intervaloMin: z.number().int().min(1).max(30).default(5),
      limiteMs: z.number().int().min(100).max(10000).default(1000),
    })
    .prefault({}),
  atualizacao: z.object({ canal: z.enum(OPCOES.canalAtualizacao).default('estavel') }).prefault({}),
  avancado: z.object({ aceleracaoHardware: z.boolean().default(true) }).prefault({}),
  // RN-195: automações por conta (id da conta do HDeck → automação).
  automacoes: z
    .record(z.string().max(64), z.object({ pokeafk: automacaoPokeAfkSchema }).prefault({}))
    .default({}),
  // RN-008: o que aparece no painel direito, e em que ordem (personalizável).
  painelDireito: z
    .object({
      secoes: z
        .array(z.enum(SECOES_PAINEL))
        .max(20)
        .default(['acoes', 'lives', 'consumo', 'otimizar', 'historico']),
      botoes: z.array(z.enum(BOTOES_PAINEL)).max(30).default(['inicio', 'recarregar', 'som', 'destacar']),
      rodape: z.array(z.enum(BOTOES_PAINEL)).max(6).default(['foco', 'ligar', 'mais']),
    })
    .prefault({}),
})

export type Config = z.infer<typeof configSchema>
export type AutomacaoPokeAfk = z.infer<typeof automacaoPokeAfkSchema>

export const configPadrao = (): Config => configSchema.parse({})

/**
 * Migração por versão. v1 (pré-lançamento) guardava `economia.fotoMs` em milissegundos.
 * Qualquer versão desconhecida volta aos padrões preservando o que ainda for válido.
 */
export function migrarConfig(bruto: unknown): Config {
  const obj = (typeof bruto === 'object' && bruto !== null ? { ...bruto } : {}) as Record<string, unknown>
  if (obj.versao === 1) {
    const eco = (obj.economia ?? {}) as Record<string, unknown>
    if (typeof eco.fotoMs === 'number') {
      eco.fotoACadaSeg = Math.round(eco.fotoMs / 1000)
      delete eco.fotoMs
    }
    obj.economia = eco
    obj.versao = 2
  }
  if (obj.versao === 2) {
    // v2 ligava "Otimizar sozinho a cada 1 h" por padrão; a dona pediu que só recarregue se ela configurar.
    const ot = (obj.otimizacao ?? {}) as Record<string, unknown>
    if (ot.otimizarACadaMin === 60) ot.otimizarACadaMin = 0
    obj.otimizacao = ot
    obj.versao = 3
  }
  if (obj.versao === 3) {
    // v3 avisava tudo em todos os canais; agora ping, memória, lives e limite de contas só vão ao histórico.
    const av = (obj.avisos ?? {}) as Record<string, unknown>
    const tipos = (av.tipos ?? {}) as Record<string, Record<string, unknown>>
    for (const t of AVISOS_DISCRETOS) {
      const c = tipos[t]
      if (!c || Object.values(c).every((v) => v === true))
        tipos[t] = { windows: false, som: false, selo: false, discord: false, telegram: false }
    }
    av.tipos = tipos
    obj.avisos = av
    obj.versao = 4
  }
  if (obj.versao === 4) {
    // v4 tirava foto a cada 1 s (o padrão de antes); agora 5 s, que gasta bem menos CPU.
    const eco = (obj.economia ?? {}) as Record<string, unknown>
    if (eco.fotoACadaSeg === 1 || eco.fotoACadaSeg === undefined) eco.fotoACadaSeg = 5
    obj.economia = eco
    obj.versao = 5
  }
  if (obj.versao === 5) {
    // v6 criou a "Menor disponível" (RN-093) como padrão das instalações novas. Quem já usava o HDeck
    // fica com a qualidade que tinha: sem valor gravado, era o padrão antigo (160p).
    const lv = (obj.lives ?? {}) as Record<string, unknown>
    if (lv.qualidade === undefined) lv.qualidade = '160p'
    obj.lives = lv
    obj.versao = 6
  }
  const r = configSchema.safeParse(obj)
  if (r.success) return r.data
  // Campo inválido: descarta só as seções com problema.
  const limpo: Record<string, unknown> = { versao: 6 }
  for (const [chave, valor] of Object.entries(obj)) {
    if (chave === 'versao') continue
    const parcial = configSchema.safeParse({ versao: 6, [chave]: valor })
    if (parcial.success) limpo[chave] = valor
  }
  return configSchema.parse(limpo)
}

/** Lê e grava um caminho "a.b.c" na config, validando o resultado inteiro. */
export function lerCaminho(config: Config, caminho: string): unknown {
  return caminho.split('.').reduce<unknown>((acc, parte) => {
    if (acc && typeof acc === 'object') return (acc as Record<string, unknown>)[parte]
    return undefined
  }, config)
}

export function alterarCaminho(config: Config, caminho: string, valor: unknown): Config | null {
  const partes = caminho.split('.')
  if (
    partes.length === 0 ||
    partes.some((p) => p === '__proto__' || p === 'constructor' || p === 'prototype')
  )
    return null
  const copia = structuredClone(config) as Record<string, unknown>
  let alvo: Record<string, unknown> = copia
  for (const parte of partes.slice(0, -1)) {
    const prox = alvo[parte]
    if (!prox || typeof prox !== 'object') return null
    alvo = prox as Record<string, unknown>
  }
  const ultima = partes.at(-1)!
  if (!(ultima in alvo) && !caminho.startsWith('geral.atalhos.')) return null
  alvo[ultima] = valor
  const r = configSchema.safeParse(copia)
  return r.success ? r.data : null
}
