/** RN-195: o clique da automação é do mouse real do Windows, com o painel aberto por cima, com zoom e sem foco. */
import { expect, test } from '@playwright/test'
import { abrirApp, criarContas, garantirJogoFalso, naConta } from './ajuda.ts'

type H = any

test('RN-195 "Executar agora" fecha o painel, mostra a conta e clica no botão com o mouse real; acerta com zoom e não clica em botão coberto', async () => {
  const a = await abrirApp()
  try {
    await garantirJogoFalso(a)
    const [c] = await criarContas(a, 1)
    const id = c!
    const botao = (estilo: string) =>
      naConta(
        a,
        id,
        `(() => { document.body.innerHTML = '<button data-play style="position:fixed;width:40px;height:24px;${estilo}">JOGAR</button>';
          window.cliques = []; addEventListener('click', (e) => window.cliques.push([e.isTrusted, e.target.matches('[data-play]')]), true); return true })()`,
      )
    const cliques = () => naConta<[boolean, boolean][]>(a, id, 'window.cliques')
    await expect.poll(() => botao('left:60%;top:70%')).toBe(true)

    // O painel Automações aberto por cima da conta (era o que impedia o primeiro clique).
    await a.app.evaluate(
      (_e, id) =>
        (globalThis as H).hdeckTeste.motor.d.emitir('comando', { cmd: 'dialogo', qual: 'automacoes', id }),
      id,
    )
    const painel = a.janela.getByRole('dialog')
    await expect(painel).toBeVisible()
    await a.app.evaluate((_e, id) => void (globalThis as H).hdeckTeste.motor.executarAutomacao(id), id)
    await expect.poll(async () => (await cliques())?.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0)
    await expect(painel).toBeHidden()
    expect((await cliques())[0]).toEqual([true, true])
    await a.app.evaluate((_e, id) => (globalThis as H).hdeckTeste.motor.pararAutomacao(id), id)
    await expect
      .poll(() => a.app.evaluate((_e, id) => id in (globalThis as H).hdeckTeste.motor.estadoAutomacoes(), id))
      .toBe(false)

    // Direto no motor das páginas: botão pequeno perto do canto, com zoom.
    const clicar = () =>
      a.app.evaluate(async (_e, id) => {
        const codigo = `(() => { const r = document.querySelector('[data-play]').getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          return document.elementFromPoint(x, y)?.matches('[data-play]') ? { x, y, largura: innerWidth, altura: innerHeight } : null })()`
        return (globalThis as H).hdeckTeste.fabrica.pagina(id).clicarFisico(codigo, true)
      }, id)
    await a.app.evaluate((_e, id) => (globalThis as H).hdeckTeste.fabrica.pagina(id).definirZoom(1.5), id)
    await botao('right:6px;bottom:6px')
    await expect.poll(clicar).toBe('ok')
    await expect.poll(cliques).toEqual([[true, true]])

    await naConta(
      a,
      id,
      `document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;inset:0;z-index:9"></div>')`,
    )
    expect(await clicar()).toBe('semAlvo')
    expect(await cliques()).toHaveLength(1)
  } finally {
    await a.fechar()
  }
})
