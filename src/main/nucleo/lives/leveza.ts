/**
 * RN-104: o que a página oculta de uma live não precisa fazer, já que ninguém a vê. Só o que está em volta
 * do vídeo: o player, os pedidos dele, os timers e a visibilidade da página ficam como são (RN-099).
 */

/** De quanto em quanto tempo a página oculta solta caches e memória sem uso. */
export const ALIVIAR_A_CADA_MS = 10 * 60_000

/**
 * Folha de estilo da página oculta: as animações terminam na hora (os eventos de fim continuam saindo, para
 * a página não ficar esperando) e as partes de `semDesenho` ficam no DOM, mas não são desenhadas.
 */
export function cssLeve(semDesenho: string | undefined): string {
  const animacoes =
    '*,*::before,*::after{animation-duration:1ms!important;animation-delay:0s!important;' +
    'animation-iteration-count:1!important;transition-duration:1ms!important;transition-delay:0s!important}'
  return semDesenho ? `${animacoes}\n${semDesenho}{content-visibility:hidden!important}` : animacoes
}
