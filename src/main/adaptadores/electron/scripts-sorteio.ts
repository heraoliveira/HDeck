/**
 * RN-103: os scripts do sorteio automático das lives. Rodam num mundo isolado (o jogo não vê o HDeck).
 * - No jogo: lê os cartões de sorteio do painel de eventos e clica no cartão (o jogo abre a live).
 * - Na live: escreve "!sorteio" no chat e envia. É a única mensagem que o HDeck manda (RN-001).
 */
import type { SeletoresSorteio } from '@shared/dados/catalogo.ts'

const json = (v: unknown) => JSON.stringify(v)

/**
 * Sorteios do painel: [{ indice, plataforma, nome, participando, meu, restante }]. Painel escondido = nenhum.
 * `restante` = segundos da contagem regressiva do cartão ("m:ss"), ou null se o jogo não mostra.
 */
export function scriptLerSorteios(s: SeletoresSorteio): string {
  return `(() => {
    const s = ${json(s)};
    let painel = null;
    try { painel = document.querySelector(s.painel) } catch { return null }
    if (!painel || painel.hidden) return [];
    const restante = (c) => {
      const m = s.tempo ? /(\\d+):(\\d{2})/.exec((c.querySelector(s.tempo) || {}).textContent || '') : null;
      return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    return [...painel.querySelectorAll(s.cartao)].map((c, i) => ({
      indice: i,
      plataforma: c.querySelector(s.kick) ? 'kick' : 'twitch',
      nome: ((c.querySelector(s.nome) || {}).textContent || '').trim().slice(0, 80),
      participando: c.classList.contains(s.participando),
      meu: c.classList.contains(s.meu),
      restante: restante(c),
    })).slice(0, 10);
  })()`
}

/** Clica no cartão do sorteio de número `indice`; true se ele estava lá. */
export function scriptClicarSorteio(s: SeletoresSorteio, indice: number): string {
  return `(() => {
    const s = ${json(s)};
    let painel = null;
    try { painel = document.querySelector(s.painel) } catch { return false }
    const c = painel && !painel.hidden ? painel.querySelectorAll(s.cartao)[${json(indice)}] : null;
    if (!c) return false;
    c.click();
    return true;
  })()`
}

/**
 * RN-103: segue o canal, se ainda não segue (o chat só aceita mensagem de quem segue). Só olha a área
 * principal da página (fora de barra lateral e recomendados). Clica em "Seguir" e confere 2 s depois.
 * Devolve 'ja_segue', 'seguiu', 'nao_seguiu' (clicou e não mudou) ou 'sem_botao' (não achou nenhum dos dois).
 */
export function scriptSeguirCanal(s: {
  botao: string
  seguindo: string
  texto: string
  textoSeguindo: string
}): string {
  return `new Promise((resolve) => {
    const s = ${json(s)};
    const fora = 'nav, aside, [data-a-target^="side-nav"], .side-nav, [data-testid^="sidebar"]';
    const visivel = (e) => !e.closest(fora) && e.getClientRects().length > 0 && !e.disabled;
    const q = (x) => { try { return [...document.querySelectorAll(x)].filter(visivel) } catch { return [] } };
    const porTexto = (re) => [...document.querySelectorAll('button')].filter((b) => visivel(b) &&
      new RegExp(re, 'i').test((b.getAttribute('aria-label') || b.textContent || '').trim()));
    const segue = () => q(s.seguindo).length > 0 || porTexto(s.textoSeguindo).length > 0;
    if (segue()) return resolve('ja_segue');
    const b = q(s.botao)[0] || porTexto(s.texto)[0];
    if (!b) return resolve('sem_botao');
    b.click();
    setTimeout(() => resolve(segue() ? 'seguiu' : 'nao_seguiu'), 2000);
  })`
}

/**
 * Escreve o texto no chat e envia. O chat da Twitch e da Kick é um editor que só aceita texto "colado" ou
 * digitado (um valor gravado direto ele ignora), então o texto entra como uma colagem; depois clica em
 * enviar (ou Enter, se o botão não estiver lá). Confere 1,5 s depois se o campo esvaziou (= enviou).
 * Devolve 'enviado', 'sem_chat' (sem campo: ainda carregando, sem login ou chat fechado) ou 'nao_enviou'.
 */
export function scriptEnviarChat(chat: { campo: string; enviar: string }, texto: string): string {
  return `new Promise((resolve) => {
    const c = ${json(chat)}, texto = ${json(texto)};
    const q = (x) => { try { return document.querySelector(x) } catch { return null } };
    const campo = q(c.campo);
    if (!campo || campo.getAttribute('contenteditable') === 'false' || campo.disabled) return resolve('sem_chat');
    const valor = () => (campo.value !== undefined && campo.tagName !== 'DIV' ? campo.value : campo.textContent || '').trim();
    const editor = !(campo.tagName === 'TEXTAREA' || campo.tagName === 'INPUT');
    const cmd = (c, v) => { try { return document.execCommand(c, false, v) } catch { return false } };
    const limpar = () => {
      campo.focus();
      if (editor) { cmd('selectAll'); cmd('delete'); }
    };
    campo.focus();
    if (!editor) {
      const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(campo), 'value')?.set;
      if (set) set.call(campo, texto); else campo.value = texto;
      campo.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      if (valor()) limpar();
      const dt = new DataTransfer();
      dt.setData('text/plain', texto);
      campo.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }
    // O editor da Kick só mostra a colagem um instante depois: espera antes de concluir que não entrou,
    // e só então escreve o texto (uma vez só). Nunca envia nada além do texto exato (ex.: "!sorteio!sorteio").
    const conferir = (passo) => setTimeout(() => {
      if (valor() !== texto) {
        if (passo === 0 && editor) {
          limpar();
          cmd('insertText', texto);
          return conferir(1);
        }
        limpar();
        return resolve('nao_enviou');
      }
      const botao = q(c.enviar);
      if (botao && !botao.disabled) botao.click();
      else {
        const tecla = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        campo.dispatchEvent(new KeyboardEvent('keydown', tecla));
        campo.dispatchEvent(new KeyboardEvent('keyup', tecla));
      }
      setTimeout(() => resolve(valor() === texto ? 'nao_enviou' : 'enviado'), 1500);
    }, 400);
    conferir(0);
  })`
}
