/**
 * Testes do programa empacotado (Seção 11 e 14): instalador gerado, fuses, inicialização do
 * executável e proteções. Localmente, sem `pnpm dist`, são pulados; na CI (job "instalador",
 * HDECK_EXIGIR_EMPACOTADO=1) a falta do executável ou do instalador é falha, não pulo.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses'
import { expect, test } from '@playwright/test'

const exigir = process.env.HDECK_EXIGIR_EMPACOTADO === '1'
const dist = join(process.cwd(), 'dist')

function executavel(): string {
  const exe = join(dist, 'win-unpacked', 'HDeck.exe')
  if (!existsSync(exe)) {
    expect(exigir, `executável não encontrado em ${exe}`).toBe(false)
    test.skip(true, 'rode `pnpm dist` antes para gerar o executável')
  }
  return exe
}

test('o instalador foi gerado sem publicar nada (artefato esperado e latest.yml)', async () => {
  if (!existsSync(dist)) {
    expect(exigir, 'pasta dist não encontrada').toBe(false)
    test.skip(true, 'rode `pnpm dist` antes')
  }
  const arquivos = readdirSync(dist)
  expect(arquivos.some((a) => /^HDeck-Setup-[\d.]+\.exe$/.test(a))).toBe(true)
  // O metadado de atualização é gerado no build; publicar é outro passo (pnpm publicar).
  expect(arquivos).toContain('latest.yml')
})

test('fuses do executável empacotado com os valores da Seção 11', async () => {
  const exe = executavel()
  const f = await getCurrentFuseWire(exe)
  expect(f[FuseV1Options.RunAsNode]).toBe(48) // '0' = desligado
  expect(f[FuseV1Options.EnableNodeOptionsEnvironmentVariable]).toBe(48)
  expect(f[FuseV1Options.EnableNodeCliInspectArguments]).toBe(48)
  expect(f[FuseV1Options.EnableCookieEncryption]).toBe(49) // '1' = ligado
  expect(f[FuseV1Options.EnableEmbeddedAsarIntegrityValidation]).toBe(49)
  expect(f[FuseV1Options.OnlyLoadAppFromAsar]).toBe(49)
  expect(f[FuseV1Options.GrantFileProtocolExtraPrivileges]).toBe(48)
})

test('RN-172 o executável empacotado abre a interface com o app de dentro do asar', async () => {
  const exe = executavel()
  const { spawn } = await import('node:child_process')
  const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const pasta = mkdtempSync(join(tmpdir(), 'hdeck-exe-'))
  // Com as fuses, o Playwright não consegue se ligar ao executável (sem --inspect): confere pelo log.
  const p = spawn(exe, [], { env: { ...process.env, HDECK_DADOS: pasta } })
  try {
    const log = () => {
      try {
        return readFileSync(join(pasta, 'logs', 'main.log'), 'utf8')
      } catch {
        return ''
      }
    }
    await expect.poll(log, { timeout: 30_000 }).toContain('interface carregada')
    // RunAsNode desligado: o executável não vira um Node com ELECTRON_RUN_AS_NODE.
    const r = spawnSync(exe, ['-e', 'console.log(1+1)'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 5000,
    })
    expect(String(r.stdout ?? '').trim()).not.toBe('2')
  } finally {
    p.kill()
    await new Promise((r) => setTimeout(r, 1500))
    rmSync(pasta, { recursive: true, force: true, maxRetries: 5 })
  }
})
