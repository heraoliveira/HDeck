/**
 * Contas da barra lateral arrastadas com o mouse (RN-036). O arrasto usa eventos de ponteiro, não o
 * arrastar-e-soltar do HTML: o do Windows (OLE) era cancelado quando o teclado voltava da janela de uma
 * conta para a interface no mesmo clique, e a conta não saía do lugar.
 */

/** Distância (px) que o mouse anda com o botão apertado antes de virar arrasto (abaixo disso é clique). */
export const LIMIAR_ARRASTO = 5

/**
 * Posição final da conta (contada sem ela mesma) quando é solta antes do item `alvo` da lista do grupo
 * de destino. Na mesma lista, soltar depois do lugar de onde saiu desconta a própria conta.
 */
export function posicaoAoSoltar(lista: readonly { id: string }[], contaId: string, alvo: number): number {
  const semEla = lista.filter((c) => c.id !== contaId).length
  let p = Math.min(Math.max(0, alvo), lista.length)
  const antes = lista.findIndex((c) => c.id === contaId)
  if (antes !== -1 && antes < p) p--
  return Math.min(p, semEla)
}

/** Nova ordem dos grupos com `id` levado para o lugar de `alvoId` (para baixo fica depois; para cima, antes). */
export function moverNaLista(ids: readonly string[], id: string, alvoId: string): string[] {
  const de = ids.indexOf(id)
  const para = ids.indexOf(alvoId)
  if (de === -1 || para === -1 || de === para) return [...ids]
  const out = ids.filter((x) => x !== id)
  out.splice(para, 0, id)
  return out
}
