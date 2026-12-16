import { z } from 'zod'
import type { Config } from '../config/esquema.ts'
import {
  type Conta,
  corSchema,
  type EstadoConta,
  type EstadoLive,
  type EventoConta,
  escopoTextoSchema,
  type Grupo,
  idSchema,
  type Jogo,
  jogoSchema,
  type Live,
  layoutGrupoSchema,
  otimizarAutoSchema,
  plataformaLiveSchema,
  politicaForaTelaSchema,
  type TextoVigiado,
  tipoProxySchema,
  visaoSchema,
} from '../tipos/dominio.ts'

/**
 * Contrato único do IPC (Seção 4.4). Cada canal tem esquema de entrada; o preload expõe
 * só funções geradas a partir daqui e o main valida tudo com estes esquemas.
 */

export type EstadoDaConta = {
  estado: EstadoConta
  motivo: string | null
  falhas: number
  vigiaPausado: boolean
  googleRecusou: boolean
  ultimoDado: number | null
  onlineDesde: number | null
  solta: boolean
  /** RN-020/RN-021: a aceleração mudou depois que a conta abriu nesta execução; vale ao reiniciar. */
  aceleracaoPendente: boolean
}

export type Snapshot = {
  config: Config
  jogos: Jogo[]
  grupos: Grupo[]
  contas: Conta[]
  lives: Live[]
  textos: TextoVigiado[]
  estados: Record<string, EstadoDaConta>
  livesEstado: Record<string, EstadoLive>
  /** RN-093: qualidade em uso de cada live aberta (ex.: "160p30"), quando já confirmada pela transmissão. */
  livesQualidade: Record<string, string>
  ativaId: string | null
  grupoAtualId: string | null
  silenciarTudo: boolean
  avisosPausados: boolean
  naoLidos: number
  cofre: { senhaMestra: boolean; aberto: boolean; comLogin: string[] }
  segredos: { discord: boolean; telegram: boolean }
  versao: { app: string; electron: string; dados: string }
  dialogoAberto: boolean
}

export type MetricasEvento = {
  porConta: Record<string, { ramMb: number; cpuPct: number }>
  total: { ramMb: number; cpuPct: number }
  /** RAM e CPU de cada live (o player escondido e a live aberta na janela de lives). */
  porLive?: Record<string, { ramMb: number; cpuPct: number }>
  /** Detalhamento do consumo (clique em RAM/CPU na barra de título): cada grupo, a interface, a GPU e a base. */
  partes?: { chave: string; nome: string; detalhe: string; ramMb: number; cpuPct: number }[]
}

export type PainelDados = {
  serie24h: { em: number; ramMb: number; cpuPct: number }[]
  serie30d: { em: number; ramMb: number; cpuPct: number }[]
  contas: Record<
    string,
    { quedasHoje: number; recargasHoje: number; onlineDesde: number | null; ultimoDado: number | null }
  >
  ping: Record<
    string,
    { atual: number | null; media1h: number | null; serie24h: { em: number; ms: number | null }[] }
  >
  eventos: EventoConta[]
}

/** Painel direito (configurações da conta selecionada): consumo da última hora e histórico. */
export type DetalheConta = {
  serieHora: { em: number; ramMb: number; cpuPct: number }[]
  historico: EventoConta[]
  proximaOtimizacao: number | null
}

export const espacoSchema = z.object({
  contaId: idSchema,
  /** null = espaço fora da área visível (rolagem, aba escondida). */
  retangulo: z
    .object({
      x: z.number().int().min(-100000).max(100000),
      y: z.number().int().min(-100000).max(100000),
      largura: z.number().int().min(0).max(20000),
      altura: z.number().int().min(0).max(20000),
    })
    .nullable(),
  /** "miniatura" = só foto (faixa da visão Principal e cartões do Painel). */
  tipo: z.enum(['conta', 'miniatura']),
})
export type EspacoTela = z.infer<typeof espacoSchema>

export const acoesLote = [
  'recarregar',
  'recarregarSemCache',
  'otimizar',
  'ligar',
  'desligar',
  'silenciar',
  'ativarSom',
  'economiaLigar',
  'economiaDesligar',
  'manter',
  'economizar',
  'zoom',
  'preencher',
  'livesLigar',
  'livesDesligar',
  'limparCache',
  'fotos',
  'mover',
] as const
export type AcaoLote = (typeof acoesLote)[number]

const vazio = z.object({}).strict()

/** RN-190: proxy digitado na tela do grupo. */
const proxyEntradaSchema = z
  .object({
    tipo: tipoProxySchema,
    host: z.string().min(1).max(253),
    porta: z.number().int().min(1).max(65535),
    usuario: z.string().max(255),
    senha: z.string().max(255).nullable(),
  })
  .strict()
export type ProxyEntrada = z.infer<typeof proxyEntradaSchema>
const comId = z.object({ id: idSchema }).strict()

export const canais = {
  'estado.obter': vazio,
  'config.alterar': z.object({ caminho: z.string().max(100), valor: z.unknown() }).strict(),
  'config.redefinir': vazio,

  'grupos.criar': z.object({ nome: z.string().min(1).max(60), cor: corSchema.optional() }).strict(),
  'grupos.editar': z
    .object({ id: idSchema, nome: z.string().min(1).max(60).optional(), cor: corSchema.optional() })
    .strict(),
  'grupos.apagar': comId,
  'grupos.ligar': z
    .object({ id: idSchema, ligado: z.boolean(), confirmado: z.boolean().optional() })
    .strict(),
  'grupos.trocar': z.object({ id: idSchema, confirmado: z.boolean().optional() }).strict(),
  'grupos.selecionar': comId,
  'grupos.layout': z
    .object({ id: idSchema, visao: visaoSchema.optional(), layout: layoutGrupoSchema.partial().optional() })
    .strict(),
  'grupos.reordenar': z.object({ ids: z.array(idSchema).max(200) }).strict(),
  'grupos.politica': z
    .object({ grupoId: idSchema, jogoId: idSchema, politica: politicaForaTelaSchema })
    .strict(),
  'grupos.janela': comId,
  /** RN-190: testa um proxy (antes de salvar). Senha null = a que já está guardada para o grupo. */
  'grupos.proxyTestar': z.object({ id: idSchema, proxy: proxyEntradaSchema }).strict(),
  /** RN-190: salva o proxy do grupo (testa antes, para saber o fuso da saída). */
  'grupos.proxySalvar': z.object({ id: idSchema, proxy: proxyEntradaSchema }).strict(),
  /** RN-190: tira o proxy (o grupo volta a sair pela internet do PC). */
  'grupos.proxyRemover': comId,
  /** RN-193: placas de rede do Windows (nome, IPv4 atual, se parece Wi-Fi). */
  'grupos.placas': vazio,
  /** RN-191: as últimas conexões do grupo que não abriram (diagnóstico). */
  'grupos.redeFalhas': comId,
  /** RN-193: por qual placa o grupo sai (null = a rota padrão do PC); testa e guarda o IP de saída. */
  'grupos.placaDefinir': z
    .object({
      id: idSchema,
      placa: z.string().min(1).max(120).nullable(),
      /** RN-194: placa Wi-Fi: a rede em que o HDeck conecta (senha null = a do perfil do HDeck já gravado). */
      wifi: z
        .object({
          ssid: z.string().min(1).max(32),
          senha: z.string().max(63).nullable(),
          seguranca: z.enum(['aberta', 'wpa', 'wpa2', 'wpa3']).optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  /** RN-194: redes Wi-Fi ao alcance da placa. */
  'grupos.wifiRedes': z.object({ placa: z.string().min(1).max(120) }).strict(),
  /** RN-192: o "computador" que o grupo mostra aos sites (texto curto). */
  'grupos.dispositivo': comId,

  'contas.adicionar': z
    .object({
      grupoId: idSchema,
      jogoId: idSchema.optional(),
      url: z.url().max(2000).optional(),
      nome: z.string().max(60).optional(),
      cor: corSchema.optional(),
      icone: z.string().max(8).optional(),
      notas: z.string().max(2000).optional(),
      som: z.boolean().optional(),
      notificacoesDaPagina: z.boolean().optional(),
      aceleracaoHardware: z.boolean().optional(),
    })
    .strict(),
  'contas.editar': z
    .object({
      id: idSchema,
      nome: z.string().min(1).max(60).optional(),
      cor: corSchema.optional(),
      icone: z.string().max(8).optional(),
      url: z.url().max(2000).optional(),
      zoom: z.number().min(0.25).max(3).optional(),
      som: z.boolean().optional(),
      politicaForaTela: z.enum(['padrao_do_jogo', 'manter', 'economizar']).optional(),
      notificacoesDaPagina: z.boolean().optional(),
      notas: z.string().max(2000).optional(),
      jogoId: idSchema.optional(),
      otimizarAuto: otimizarAutoSchema.optional(),
      aceleracaoHardware: z.boolean().optional(),
      livesSemJogo: z.boolean().optional(),
      sorteioAutomatico: z.boolean().optional(),
    })
    .strict(),
  'contas.apagar': z.object({ id: idSchema, apagarLogin: z.boolean() }).strict(),
  'contas.mover': z
    .object({ id: idSchema, grupoId: idSchema, posicao: z.number().int().min(0).max(1000) })
    .strict(),
  'contas.ativar': comId,
  'contas.duplicar': comId,
  'contas.soltar': comId,
  'contas.inicio': comId,
  'contas.detalhe': comId,
  'contas.lote': z
    .object({
      ids: z.array(idSchema).min(1).max(500),
      acao: z.enum(acoesLote),
      zoom: z.number().min(0.25).max(3).optional(),
      grupoId: idSchema.optional(),
      confirmado: z.boolean().optional(),
    })
    .strict(),
  'contas.espacos': z.object({ espacos: z.array(espacoSchema).max(200) }).strict(),
  'contas.sugerirJogo': z.object({ url: z.string().max(2000) }).strict(),
  'contas.devtools': comId,
  // RN-195: automações da conta.
  'automacoes.ler': comId,
  'automacoes.definir': z
    .object({
      id: idSchema,
      ligada: z.boolean().optional(),
      horario: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
      principal: z.string().max(40).optional(),
    })
    .strict(),
  'automacoes.executar': comId,
  'automacoes.parar': comId,
  'contas.limparDados': comId,

  'dialogo.estado': z.object({ aberto: z.boolean() }).strict(),

  'jogos.salvar': jogoSchema,
  'jogos.apagar': comId,

  'lives.adicionar': z
    .object({ contaId: idSchema, plataforma: plataformaLiveSchema, canal: z.string().min(1).max(60) })
    .strict(),
  'lives.remover': comId,
  'lives.ligar': z.object({ id: idSchema, ligada: z.boolean() }).strict(),
  'lives.mostrar': z.object({ id: idSchema, som: z.boolean() }).strict(),
  'lives.entrar': comId,
  'lives.entrarPlataforma': z.object({ contaId: idSchema, plataforma: plataformaLiveSchema }).strict(),
  'lives.abrirLink': z
    .object({
      contaId: idSchema,
      texto: z.string().min(1).max(300),
      plataforma: plataformaLiveSchema.optional(),
    })
    .strict(),
  'lives.ligarTodas': z
    .object({ contaId: idSchema, plataforma: plataformaLiveSchema, ligada: z.boolean() })
    .strict(),
  'lives.janela': z.object({ contaId: idSchema.optional(), liveId: idSchema.optional() }).strict(),
  'lives.conexoes': z.object({ contaId: idSchema }).strict(),
  'lives.exibir': z
    .object({
      id: idSchema.nullable(),
      retangulo: z
        .object({ x: z.number(), y: z.number(), largura: z.number(), altura: z.number() })
        .nullable(),
      som: z.boolean(),
    })
    .strict(),

  'textos.salvar': z
    .object({
      id: idSchema.optional(),
      texto: z.string().min(1).max(200),
      escopo: escopoTextoSchema,
      alvoId: idSchema.nullable(),
      ativo: z.boolean(),
    })
    .strict(),
  'textos.apagar': comId,

  'avisos.listar': z.object({ limite: z.number().int().min(1).max(1000) }).strict(),
  'avisos.marcarLidos': vazio,
  'avisos.testar': z.object({ canal: z.enum(['discord', 'telegram', 'windows', 'som']) }).strict(),
  'avisos.segredo': z.object({ canal: z.enum(['discord', 'telegram']), valor: z.string().max(500) }).strict(),
  'avisos.somArquivo': vazio,

  'cofre.criarSenha': z.object({ senha: z.string().min(4).max(200) }).strict(),
  'cofre.removerSenha': z.object({ senha: z.string().max(200) }).strict(),
  'cofre.destrancar': z.object({ senha: z.string().max(200) }).strict(),
  'cofre.trancar': vazio,
  'cofre.salvar': z
    .object({
      contaId: idSchema,
      usuario: z.string().max(200),
      senha: z.string().max(500),
      seletores: z
        .object({ usuario: z.string().max(200), senha: z.string().max(200) })
        .nullable()
        .optional(),
    })
    .strict(),
  'cofre.obter': z.object({ contaId: idSchema }).strict(),
  'cofre.mostrarSenha': z.object({ contaId: idSchema }).strict(),
  'cofre.apagar': z.object({ contaId: idSchema }).strict(),
  'cofre.preencher': z.object({ ids: z.array(idSchema).min(1).max(500) }).strict(),
  'cofre.ensinar': z.object({ contaId: idSchema }).strict(),

  'painel.dados': vazio,
  'painel.aberto': z.object({ aberto: z.boolean() }).strict(),

  'backup.exportar': z
    .object({
      incluirCofre: z.boolean(),
      senhaBackup: z.string().max(200).optional(),
      incluirSessoes: z.boolean(),
    })
    .strict(),
  'backup.importar': z.object({ senhaBackup: z.string().max(200).optional() }).strict(),

  'app.verificarAtualizacao': vazio,
  'app.reiniciarAtualizar': vazio,
  'app.abrirPasta': z.object({ qual: z.enum(['logs', 'dados']) }).strict(),
  'app.limparCacheTodas': vazio,
  'app.sair': vazio,
  'app.focarInterface': vazio,
  'app.focarJogo': vazio,
  'app.silenciarTudo': z.object({ ligado: z.boolean() }).strict(),
  'app.telaCheia': vazio,
} as const

export type Canal = keyof typeof canais
export type Entrada<C extends Canal> = z.infer<(typeof canais)[C]>

export { canalIpc, type Evento, eventoIpc } from './nomes.ts'

export const nomesDosCanais = Object.keys(canais) as Canal[]

export type RespostaIpc<T = unknown> = { ok: true; valor: T } | { ok: false; erro: string }
