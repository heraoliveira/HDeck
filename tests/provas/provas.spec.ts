/**
 * Provas técnicas (Seção 16, passo 2). Cada uma mede um risco do produto e grava o resultado em
 * test-results/provas.json, que alimenta docs/MEDICOES.md. Duração por cenário: PROVA_SEG (padrão 60 s).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test'
import { iniciarServidorFalso, type ServidorFalso } from '../fixtures/servidor.ts'

const SEG = Number(process.env.PROVA_SEG ?? 60)
const resultados: Record<string, unknown> = {}
let servidor: ServidorFalso
let app: ElectronApplication

test.beforeAll(async () => {
  servidor = await iniciarServidorFalso()
  app = await electron.launch({
    args: [join(import.meta.dirname, 'app-prova.mjs')],
    env: { ...process.env, PROVA_URL_JOGO: servidor.url },
  })
  await expect
    .poll(() =>
      app.evaluate(() => globalThis.prova?.views?.every((v: any) => !v.webContents.isLoading()) ?? false),
    )
    .toBe(true)
})

test.afterAll(async () => {
  await app?.close()
  await servidor?.fechar()
  mkdirSync('test-results', { recursive: true })
  writeFileSync('test-results/provas.json', JSON.stringify(resultados, null, 2))
  console.log(JSON.stringify(resultados, null, 2))
})

// Timers, fotos e vigia de rede das contas agora são provados com o motor WebView2 (webview2.spec.ts, ADR 0014).

test('RN-083 RN-084 prova: live offscreen toca escondida a 1 quadro/s', async () => {
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({
      show: false,
      width: 480,
      height: 270,
      webPreferences: {
        offscreen: true,
        partition: 'persist:prova-0',
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    })
    w.webContents.setFrameRate(1)
    w.webContents.setAudioMuted(true)
    w.loadURL(`${url}/live/prova`)
    globalThis.prova.live = w
  }, servidor.url)
  await new Promise((r) => setTimeout(r, 3000))
  await app.evaluate(({ app }) => app.getAppMetrics())
  await new Promise((r) => setTimeout(r, SEG * 1000))
  const r = await app.evaluate(async ({ app }) => {
    const w = globalThis.prova.live
    const live = await w.webContents.executeJavaScript(
      '({...window.__live, pausado: document.getElementById("v").paused, vis: document.visibilityState})',
    )
    const pid = w.webContents.getOSProcessId()
    const m = app.getAppMetrics().find((x) => x.pid === pid)
    return {
      ...live,
      cpuPct: m?.cpu.percentCPUUsage ?? -1,
      memMB: Math.round((m?.memory.workingSetSize ?? 0) / 1024),
    }
  })
  resultados['live.offscreen'] = {
    ...r,
    seg: SEG,
    assistidoServidor: servidor.estado.lives.prova?.assistidoSeg,
  }
  expect(r.pausado).toBe(false)
  expect(r.vis).toBe('visible')
  expect(r.pausas).toBe(0)
  expect(r.assistidoSeg).toBeGreaterThanOrEqual(SEG * 0.95)
})

/**
 * RN-098/RN-099: o que deixa a live mais leve sem parar a reprodução. Quatro players escondidos do
 * mesmo canal falso (vídeo de canvas, sem rede de vídeo de verdade): 1 ou 30 quadros/s e a menor
 * (160p30) ou a maior (720p60) variante da playlist. Mede CPU e memória de cada um e o tempo assistido.
 * Não prova a contagem da Twitch/Kick (isso é teste manual), só que o player continua tocando.
 */
test('RN-098 RN-099 prova: modo econômico e menor qualidade gastam menos e a live continua tocando', async () => {
  const cenarios = [
    { nome: 'eco-160p', fps: 1, grupo: '160p30' },
    { nome: 'eco-720p', fps: 1, grupo: '720p60' },
    { nome: 'cheio-160p', fps: 30, grupo: '160p30' },
    { nome: 'cheio-720p', fps: 30, grupo: '720p60' },
  ]
  for (const c of cenarios)
    servidor.estado.lives[`eco-${c.nome}`] = {
      aoVivo: true,
      raidPara: null,
      assistidoSeg: 0,
      variantes: ['160p30', '360p30', '480p30', '720p60'],
    }
  await app.evaluate(
    async ({ BrowserWindow }, { url, cenarios }) => {
      globalThis.prova.eco = {}
      for (const c of cenarios) {
        const w = new BrowserWindow({
          show: false,
          width: 480,
          height: 270,
          webPreferences: {
            offscreen: true,
            partition: `persist:prova-eco-${c.nome}`,
            sandbox: true,
            contextIsolation: true,
            backgroundThrottling: false,
          },
        })
        w.webContents.setFrameRate(c.fps)
        w.webContents.setAudioMuted(true)
        // A preferência de qualidade vai para o localStorage do player antes de ele começar (RN-093).
        await w.loadURL(`${url}/live/eco-${c.nome}`)
        await w.webContents.executeJavaScript(
          `localStorage.setItem('video-quality', JSON.stringify({ default: ${JSON.stringify(c.grupo)} }))`,
        )
        w.webContents.reload()
        globalThis.prova.eco[c.nome] = w
      }
    },
    { url: servidor.url, cenarios },
  )
  await new Promise((r) => setTimeout(r, 5000))
  const inicio = Object.fromEntries(
    cenarios.map((c) => [c.nome, servidor.estado.lives[`eco-${c.nome}`]!.assistidoSeg]),
  )
  await app.evaluate(({ app }) => app.getAppMetrics())
  await new Promise((r) => setTimeout(r, SEG * 1000))
  const r = await app.evaluate(async ({ app }) => {
    const ms = app.getAppMetrics()
    const out: Record<string, unknown> = {}
    for (const [nome, w] of Object.entries(globalThis.prova.eco as Record<string, Electron.BrowserWindow>)) {
      const live = await w.webContents.executeJavaScript(
        '({ pausado: document.getElementById("v").paused, pausas: window.__live.pausas, altura: document.getElementById("v").videoHeight, qualidade: window.__live.qualidade })',
      )
      const m = ms.find((x) => x.pid === w.webContents.getOSProcessId())
      out[nome] = {
        ...live,
        cpuPct: m?.cpu.percentCPUUsage ?? -1,
        memMB: Math.round((m?.memory.privateBytes ?? m?.memory.workingSetSize ?? 0) / 1024),
      }
    }
    return out as Record<
      string,
      { pausado: boolean; pausas: number; altura: number; qualidade: string; cpuPct: number; memMB: number }
    >
  })
  for (const c of cenarios) {
    const x = r[c.nome]!
    const assistido = servidor.estado.lives[`eco-${c.nome}`]!.assistidoSeg - (inicio[c.nome] ?? 0)
    resultados[`live.economia.${c.nome}`] = { ...x, assistidoSeg: assistido, seg: SEG }
    // Economia nunca pode parar a reprodução nem o tempo assistido (RN-099).
    expect(x.pausado).toBe(false)
    expect(x.pausas).toBe(0)
    expect(x.qualidade).toBe(c.grupo)
    expect(assistido).toBeGreaterThanOrEqual(SEG * 0.9)
  }
  await app.evaluate(() => {
    for (const w of Object.values(globalThis.prova.eco as Record<string, Electron.BrowserWindow>)) w.destroy()
  })
})
