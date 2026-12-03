import { z } from 'zod'
import { type Jogo, jogoSchema } from '../tipos/dominio.ts'
import bruto from './jogos.json' with { type: 'json' }
import seletoresBrutos from './lives-seletores.json' with { type: 'json' }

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
  /** RN-090: botão de resgatar o bônus do chat. Só a Twitch tem; a Kick não tem esse botão. */
  bonus: z.string().optional(),
  /** RN-096: sinais de ao vivo aqui dentro (barra lateral, recomendados da tela offline) são de outros canais. */
  ignorarDentro: z.string().optional(),
  /** RN-096: texto de offline no player (a Kick não marca o selo com atributo). `texto` é uma expressão regular. */
  offlineTexto: z.object({ area: z.string().min(1), texto: z.string().min(1) }).optional(),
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
