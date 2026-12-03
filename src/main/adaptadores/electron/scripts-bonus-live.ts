/**
 * RN-090: o ÚNICO clique do HDeck. Roda no mundo isolado da página da live da Twitch
 * (nunca nas contas dos jogos, RN-001) e só no botão de resgatar bônus do chat.
 */

const json = (v: unknown) => JSON.stringify(v)

/** Clica no botão de bônus se ele estiver lá e habilitado; devolve true se clicou. Seletor vazio = nada. */
export function scriptResgatarBonus(seletor: string): string {
  return `(() => {
    const sel = ${json(seletor)};
    if (!sel) return false;
    let el = null;
    try { el = document.querySelector(sel) } catch { return false }
    if (!el) return false;
    const botao = el.closest('button') || el;
    if (botao.disabled || botao.getAttribute('aria-disabled') === 'true') return false;
    botao.click();
    return true;
  })()`
}
