import { z } from 'zod'

export const idSchema = z.string().min(1).max(64)
export const corSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const politicaForaTelaSchema = z.enum(['manter', 'economizar'])
export type PoliticaForaTela = z.infer<typeof politicaForaTelaSchema>

export const plataformaLiveSchema = z.enum(['twitch', 'kick'])
export type PlataformaLive = z.infer<typeof plataformaLiveSchema>

export const jogoSchema = z.object({
  id: idSchema,
  nome: z.string().min(1).max(80),
  dominios: z.array(z.string().min(1).max(253)).min(1).max(20),
  urlInicial: z.url(),
  icone: z.string().max(8).default('🎮'),
  farmaEscondido: z.boolean().default(true),
  dadosContinuos: z.boolean().default(false),
  semDadosMinPadrao: z.number().int().min(0).max(30).default(0),
  limiteContas: z.number().int().positive().nullable().default(null),
  bonusLive: z.boolean().default(false),
  plataformasLive: z.array(plataformaLiveSchema).default([]),
  wsPrincipal: z.string().max(200).nullable().default(null),
  seletoresLogin: z
    .object({ usuario: z.string().max(200), senha: z.string().max(200) })
    .nullable()
    .default(null),
  seletorPedeLogin: z.string().max(200).nullable().default(null),
  canvas: z.boolean().default(false),
  origem: z.enum(['catalogo', 'usuario']).default('usuario'),
})
export type Jogo = z.infer<typeof jogoSchema>

export const visaoSchema = z.enum(['grade', 'principal', 'foco', 'painel'])
export type Visao = z.infer<typeof visaoSchema>

export const divisaoSchema = z.enum([
  'auto',
  '1',
  '2h',
  '2v',
  '1+2',
  '1+3',
  '2x2',
  '3x2',
  '3x3',
  '4x4',
  'personalizada',
])
export type Divisao = z.infer<typeof divisaoSchema>

/** Retângulo normalizado (0..1) de uma divisão personalizada. */
export const retanguloNormSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  l: z.number().min(0.02).max(1),
  a: z.number().min(0.02).max(1),
})
export type RetanguloNorm = z.infer<typeof retanguloNormSchema>

export const layoutGrupoSchema = z.object({
  divisao: divisaoSchema.default('auto'),
  personalizada: z.array(retanguloNormSchema).max(16).default([]),
  /** Conta escolhida para cada espaço; null = Automático (ordem do grupo). */
  espacos: z.array(idSchema.nullable()).max(16).default([]),
  proporcao169: z.boolean().default(false),
  faixaMiniaturas: z.enum(['direita', 'embaixo']).default('direita'),
  /** RN-037: endereço em que as contas novas do grupo começam. */
  urlPadrao: z.string().max(2000).default(''),
  /** Política fora da tela por jogo dentro deste grupo (RN-051). */
  politicas: z.record(idSchema, politicaForaTelaSchema).default({}),
})
export type LayoutGrupo = z.infer<typeof layoutGrupoSchema>

/** RN-190: tipo do proxy do grupo (SOCKS5 resolve os nomes do lado do proxy, como o socks5h). */
export const tipoProxySchema = z.enum(['http', 'socks5'])
export type TipoProxy = z.infer<typeof tipoProxySchema>

/** RN-190: proxy do grupo. A senha não fica aqui: mora protegida pelo Windows (DPAPI), à parte. */
export const proxyGrupoSchema = z.object({
  tipo: tipoProxySchema,
  host: z
    .string()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9.\-:[\]_]+$/),
  porta: z.number().int().min(1).max(65535),
  usuario: z.string().max(255).default(''),
  /** Existe senha guardada para este proxy. */
  temSenha: z.boolean().default(false),
})
export type ProxyGrupo = z.infer<typeof proxyGrupoSchema>

/** RN-190: por onde o grupo sai para a internet, lido no último teste (IP, lugar e fuso). */
export const saidaRedeSchema = z.object({
  ip: z.string().max(64),
  pais: z.string().max(80).default(''),
  cidade: z.string().max(120).default(''),
  fuso: z.string().max(64).default(''),
  /** Dona do IP de saída (ex.: "AS28573 Claro S.A."). */
  operadora: z.string().max(120).default(''),
  /** O proxy trocou de IP entre duas conexões do teste (rotativo): o jogo vê a conta pulando de lugar. */
  rotativo: z.boolean().default(false),
  em: z.number().int(),
})
export type SaidaRede = z.infer<typeof saidaRedeSchema>

export const redeGrupoSchema = z.object({
  proxy: proxyGrupoSchema.nullable().default(null),
  saida: saidaRedeSchema.nullable().default(null),
  /**
   * RN-193: placa de rede do Windows por onde o grupo sai (nome dela, ex.: "Wi-Fi"); null = a rota padrão
   * do PC (hoje, o cabo). Os grupos que já existiam ficam em null.
   */
  placa: z.string().min(1).max(120).nullable().default(null),
  /** RN-193: quando a placa é Wi-Fi, a rede (SSID) em que ela tem de estar; noutra, o grupo fica sem internet. */
  wifi: z.string().min(1).max(64).nullable().default(null),
})

export const grupoSchema = z.object({
  id: idSchema,
  nome: z.string().min(1).max(60),
  cor: corSchema,
  ordem: z.number().int().min(0),
  ligado: z.boolean(),
  visao: visaoSchema,
  layout: layoutGrupoSchema,
  /** RN-190/RN-191: rede do grupo (proxy ou direta). */
  rede: redeGrupoSchema.prefault({}),
  /** RN-192: semente do dispositivo do grupo (32 hex); vazia = ainda não gerada. */
  dispositivo: z
    .string()
    .regex(/^([0-9a-f]{32})?$/)
    .default(''),
})
export type Grupo = z.infer<typeof grupoSchema>

/** RN-058: Otimizar sozinho, por conta: desligado, a cada X min ou quando a página passa de X MB de RAM. */
export const OPCOES_OTIMIZAR = { min: [30, 60, 120, 240] as const, mb: [300, 500, 800, 1200, 2000] as const }
export const otimizarAutoSchema = z
  .object({
    modo: z.enum(['desligado', 'tempo', 'memoria']).default('desligado'),
    aCadaMin: z.number().int().min(10).max(1440).default(60),
    limiteMb: z.number().int().min(100).max(16000).default(800),
  })
  .prefault({})
export type OtimizarAuto = z.infer<typeof otimizarAutoSchema>

export const contaSchema = z.object({
  id: idSchema,
  grupoId: idSchema,
  jogoId: idSchema,
  nome: z.string().min(1).max(60),
  cor: corSchema,
  icone: z.string().max(8),
  ordem: z.number().int().min(0),
  url: z.url(),
  zoom: z.number().min(0.25).max(3),
  som: z.boolean(),
  politicaForaTela: z.enum(['padrao_do_jogo', 'manter', 'economizar']),
  notificacoesDaPagina: z.boolean(),
  notas: z.string().max(2000),
  criadaEm: z.number().int(),
  otimizarAuto: otimizarAutoSchema,
  /** RN-020: a página desenha com a placa de vídeo (mais fluida). Desligada por padrão; vale ao reiniciar. */
  aceleracaoHardware: z.boolean().default(false),
  /** RN-102: as lives desta conta continuam abertas com o jogo desligado. Desligada por padrão. */
  livesSemJogo: z.boolean().default(false),
  /** RN-103: entra sozinha nos sorteios das lives anunciados no jogo. Desligada por padrão. */
  sorteioAutomatico: z.boolean().default(false),
})
export type Conta = z.infer<typeof contaSchema>

export const liveSchema = z.object({
  id: idSchema,
  contaId: idSchema,
  plataforma: plataformaLiveSchema,
  canal: z
    .string()
    .min(1)
    .max(60)
    .regex(/^[A-Za-z0-9_-]+$/),
  ligada: z.boolean(),
  ordem: z.number().int().min(0),
})
export type Live = z.infer<typeof liveSchema>

export const escopoTextoSchema = z.enum(['todas', 'grupo', 'conta'])
export const textoVigiadoSchema = z.object({
  id: idSchema,
  texto: z.string().min(1).max(200),
  escopo: escopoTextoSchema,
  alvoId: idSchema.nullable(),
  ativo: z.boolean(),
})
export type TextoVigiado = z.infer<typeof textoVigiadoSchema>

export const estadosConta = [
  'desligada',
  'carregando',
  'ativa',
  'economica',
  'escondida',
  'caida',
  'recarregando',
  'travada',
  'com_aviso',
  'erro',
] as const
export type EstadoConta = (typeof estadosConta)[number]

export const tiposAviso = [
  'caiu',
  'sem_dados',
  'texto_vigiado',
  'travou',
  'site_fora',
  'sem_internet',
  'memoria',
  'live',
  'login_pedido',
  'limite_contas',
  // Ping lento ou com erro (antes saía como "site fora").
  'ping',
  // RN-191: o proxy de um grupo não responde (as contas dele ficam sem internet, nunca saem por fora).
  'proxy',
  // RN-195: resultado de uma automação (concluída ou com falhas).
  'automacao',
] as const
export type TipoAviso = (typeof tiposAviso)[number]

export type Aviso = {
  id: string
  contaId: string | null
  tipo: TipoAviso
  mensagem: string
  criadoEm: number
  lido: boolean
}

export const tiposEventoConta = [
  'queda',
  'recarga',
  'travou',
  'sem_dados',
  'voltou',
  'fechou',
  'limpou_cache',
] as const
export type TipoEventoConta = (typeof tiposEventoConta)[number]

export type EventoConta = { contaId: string; tipo: TipoEventoConta; motivo: string; em: number }

export type EstadoLive = 'desligada' | 'abrindo' | 'tocando' | 'encerrada' | 'pede_login' | 'conferindo'
