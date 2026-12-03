/**
 * Pedidos da dona de 2026-12-01 no app real: Alt+Tab devolve o teclado ao jogo (RN-177), arrastar
 * contas na barra lateral (RN-036) e reabrir só com as contas que estavam ligadas (RN-033).
 */
import { expect, test } from '@playwright/test'
import { iniciarServidorFalso } from '../fixtures/servidor.ts'
import { abrirApp, criarContas, esperarEstado, garantirJogoFalso } from './ajuda.ts'

type H = any
type A = Awaited<ReturnType<typeof abrirApp>>

const snap = (a: A) => a.app.evaluate(() => (globalThis as H).hdeckTeste.motor.snapshot())
const teclado = (a: A) =>
  a.app.evaluate(() => {
    const t = (globalThis as H).hdeckTeste
    return t.fabrica.donoDoTeclado(t.janelas.principal)
  })
/** A janela principal volta a ser a ativa (o que o Alt+Tab faz). */
const ativarJanela = (a: A) =>
  a.app.evaluate(() => (globalThis as H).hdeckTeste.janelas.principal.emit('focus'))

test('RN-177 Alt+Tab de volta: o teclado vai para o jogo ativo, menos com um campo de texto em uso', async () => {
  const a = await abrirApp()
  try {
    await garantirJogoFalso(a)
    const [c1] = await criarContas(a, 1)
    await esperarEstado(a, c1!, ['ativa'])
    // O teclado estava na interface (um clique num botão) e a dona saiu com Alt+Tab.
    await a.janela.evaluate(() => (window as H).hdeck.app.focarInterface())
    await expect.poll(() => teclado(a)).toBe('interface')
    await ativarJanela(a)
    await expect.poll(() => teclado(a)).toBe('conta')
    // Jogando (teclado na conta) e voltando: continua no jogo.
    await ativarJanela(a)
    await expect.poll(() => teclado(a)).toBe('conta')
    // Com o cursor num campo de texto da interface, o campo fica com o teclado.
    await a.janela.evaluate(() => (window as H).hdeck.app.focarInterface())
    await a.janela.evaluate(() => {
      const i = document.createElement('input')
      i.id = 'campo-teste'
      document.body.append(i)
      i.focus()
    })
    await expect.poll(() => teclado(a)).toBe('interface')
    await new Promise((r) => setTimeout(r, 500)) // passa a janela de "clique na interface"
    await ativarJanela(a)
    await new Promise((r) => setTimeout(r, 600))
    expect(await teclado(a)).toBe('interface')
  } finally {
    await a.fechar()
  }
})

test('RN-178 trocar de conta pela barra lateral deixa o jogo da conta nova pronto para as teclas', async () => {
  const a = await abrirApp()
  try {
    await garantirJogoFalso(a)
    const [c1, c2] = await criarContas(a, 2)
    // Começa na conta 1, com o teclado na interface.
    await a.app.evaluate((_e, id) => (globalThis as H).hdeckTeste.motor.ativar(id), c1!)
    await esperarEstado(a, c1!, ['ativa'])
    // Clique na conta 2 da barra lateral: o clique leva o teclado para a interface e a troca o leva ao jogo.
    await a.janela.evaluate(async (id) => {
      const h = (window as H).hdeck
      await h.app.focarInterface()
      await h.contas.ativar({ id })
    }, c2!)
    await expect.poll(async () => (await snap(a)).ativaId).toBe(c2)
    await expect.poll(() => teclado(a)).toBe('conta')
    // Um clique na interface logo depois da troca (ex.: num campo de texto) fica com o teclado.
    await a.janela.evaluate(async (id) => {
      const h = (window as H).hdeck
      await h.contas.ativar({ id })
      await h.app.focarInterface()
    }, c1!)
    await new Promise((r) => setTimeout(r, 1500))
    expect(await teclado(a)).toBe('interface')
  } finally {
    await a.fechar()
  }
})

test('RN-036 arrastar uma conta na barra lateral muda a ordem do grupo', async () => {
  const a = await abrirApp()
  try {
    await garantirJogoFalso(a)
    const [c1, c2, c3] = await criarContas(a, 3)
    const lateral = a.janela.getByRole('complementary', { name: 'Grupos' })
    const de = await lateral.locator('li', { hasText: 'Conta 3' }).boundingBox()
    const para = await lateral.locator('li', { hasText: 'Conta 1' }).boundingBox()
    if (!de || !para) throw new Error('barra lateral sem as contas')
    await a.janela.mouse.move(de.x + 20, de.y + de.height / 2)
    await a.janela.mouse.down()
    await a.janela.mouse.move(de.x + 20, de.y + de.height / 2 - 10, { steps: 3 })
    await a.janela.mouse.move(para.x + 20, para.y + 3, { steps: 8 })
    await a.janela.mouse.up()
    await expect.poll(async () => (await snap(a)).contas.map((c: H) => c.id)).toEqual([c3, c1, c2])
    // Mudar a ordem não pede confirmação e não abre a conta arrastada.
    expect((await snap(a)).dialogoAberto).toBe(false)
  } finally {
    await a.fechar()
  }
})

test('RN-033 reabrir o app liga só as contas do grupo que estavam ligadas', async () => {
  test.setTimeout(3 * 60_000)
  const servidor = await iniciarServidorFalso()
  const a = await abrirApp({ servidor })
  const [c1, c2, c3] = await (async () => {
    await garantirJogoFalso(a)
    return criarContas(a, 3)
  })()
  await a.app.evaluate((_e, ids) => (globalThis as H).hdeckTeste.motor.lote(ids, 'desligar'), [c2!, c3!])
  await esperarEstado(a, c2!, ['desligada'])
  const pasta = a.pasta
  await a.fechar(false)

  const b = await abrirApp({ pasta, servidor })
  try {
    await esperarEstado(b, c1!, ['ativa', 'economica', 'escondida'])
    // Tempo de sobra para o escalonamento (RN-032) abrir as outras, se fosse abrir.
    await new Promise((r) => setTimeout(r, 10_000))
    const e = (await snap(b)).estados
    expect(e[c2!].estado).toBe('desligada')
    expect(e[c3!].estado).toBe('desligada')
  } finally {
    await b.fechar()
    await servidor.fechar()
  }
})
