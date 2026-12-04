/**
 * RN-090: o clique no bônus. Roda no mundo isolado da página da live da Twitch
 * (nunca nas contas dos jogos, RN-001) e só no botão de resgatar bônus do chat. O sorteio (RN-103) mora em scripts-sorteio.ts.
 */

const json = (v: unknown) => JSON.stringify(v)

/**
 * Clica no primeiro botão de bônus que estiver na página, desenhado e habilitado; devolve true se clicou.
 * O seletor pode achar o ícone dentro do botão: o clique vai no botão. Seletor vazio = nada.
 */
export function scriptResgatarBonus(seletor: string): string {
  return `(() => {
    const sel = ${json(seletor)};
    if (!sel) return false;
    let els = [];
    try { els = [...document.querySelectorAll(sel)] } catch { return false }
    for (const el of els) {
      const botao = el.closest('button') || el;
      if (botao.disabled || botao.getAttribute('aria-disabled') === 'true') continue;
      const r = botao.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      botao.click();
      return true;
    }
    return false;
  })()`
}
