import { z } from 'zod'
import { type Jogo, jogoSchema } from '../tipos/dominio.ts'
import bruto from './jogos.json' with { type: 'json' }
import seletoresBrutos from './lives-seletores.json' with { type: 'json' }
import sorteiosBrutos from './sorteios-jogos.json' with { type: 'json' }

export function catalogoDeJogos(): Jogo[] {
  return z.object({ versao: z.number(), jogos: z.array(jogoSchema) }).parse(bruto).jogos
}

const seletoresPlataforma = z.object({
  urlCanal: z.string(),
  dominios: z.array(z.string()),
  video: z.string(),
  aoVivo: z.string(),
  offline: z.string(),
  pedeLogin: z.string(),
  /** RN-103: o campo de mensagem do chat e o botão de enviar. */
  chat: z.object({ campo: z.string().min(1), enviar: z.string().min(1) }).optional(),
  /**
   * RN-103: o botão de seguir o canal (o chat só aceita mensagem de quem segue). `botao`/`seguindo` são
   * seletores; `texto`/`textoSeguindo` acham o botão pelo texto quando o seletor muda (minúsculas).
   */
  seguir: z
    .object({
      botao: z.string().min(1),
      seguindo: z.string().min(1),
      texto: z.string().min(1),
      textoSeguindo: z.string().min(1),
    })
    .optional(),
  /** RN-090: botão de resgatar o bônus do chat. Só a Twitch tem; a Kick não tem esse botão. */
  bonus: z.string().optional(),
  /** RN-096: sinais de ao vivo aqui dentro (barra lateral, recomendados da tela offline) são de outros canais. */
  ignorarDentro: z.string().optional(),
  /** RN-096: texto de offline no player (a Kick não marca o selo com atributo). `texto` é uma expressão regular. */
  offlineTexto: z.object({ area: z.string().min(1), texto: z.string().min(1) }).optional(),
  /** RN-104: partes da página oculta que ficam no DOM, mas não são desenhadas (chat, barra lateral). */
  semDesenho: z.string().min(1).optional(),
  /** RN-104: imagens da própria plataforma que a página oculta não baixa (nunca endereços de anúncio). */
  imagensDispensaveis: z.array(z.string().startsWith('https://')).min(1),
  /**
   * RN-085/RN-093: onde o player guarda a qualidade preferida. As opções reais vêm da playlist
   * HLS mestre que o próprio player baixa; `modelo` monta o valor da variante escolhida
   * ({grupo} = nome da variante, ex. "160p30"; {altura} = 160) e `auto` é o valor da Automática.
   */
  qualidade: z.object({
    tipo: z.literal('localStorage'),
    chave: z.string().min(1),
    modelo: z.string().refine((m) => m.includes('{grupo}') || m.includes('{altura}'), {
      message: 'o modelo precisa de {grupo} ou {altura}',
    }),
    auto: z.string().min(1),
  }),
})
export type SeletoresPlataforma = z.infer<typeof seletoresPlataforma>

export function seletoresDasLives(): { twitch: SeletoresPlataforma; kick: SeletoresPlataforma } {
  return z
    .object({ versao: z.number(), twitch: seletoresPlataforma, kick: seletoresPlataforma })
    .parse(seletoresBrutos)
}

/**
 * RN-103: onde cada jogo mostra os sorteios das lives (painel de eventos). `participando` e `meu` são
 * classes do cartão; `kick` acha o selo da Kick dentro do cartão (sem ele, a live é da Twitch).
 */
const seletoresSorteio = z.object({
  dominios: z.array(z.string().min(1)).min(1),
  painel: z.string().min(1),
  cartao: z.string().min(1),
  nome: z.string().min(1),
  /** Contagem regressiva do cartão ("m:ss"): separa um sorteio novo do mesmo canal do que já acabou. */
  tempo: z.string().min(1).optional(),
  kick: z.string().min(1),
  participando: z.string().min(1),
  meu: z.string().min(1),
})
export type SeletoresSorteio = z.infer<typeof seletoresSorteio>

export function seletoresDosSorteios(): SeletoresSorteio[] {
  return z.object({ versao: z.number(), jogos: z.array(seletoresSorteio) }).parse(sorteiosBrutos).jogos
}
