import { execFile } from 'node:child_process'

/**
 * RN-193: em que rede Wi-Fi (SSID) cada placa Wi-Fi do Windows está agora. Placa Wi-Fi desconectada
 * aparece com SSID vazio. Lido de `netsh wlan show interfaces` (os rótulos mudam com o idioma do Windows;
 * "SSID" não muda).
 */
export function lerInterfacesWifi(texto: string): Map<string, string> {
  const r = new Map<string, string>()
  let placa: string | null = null
  for (const linha of texto.split(/\r?\n/)) {
    const m = /^\s*([^:]+?)\s*:\s?(.*)$/.exec(linha)
    if (!m) continue
    const rotulo = m[1]!.trim()
    const valor = m[2]!.trim()
    if (/^(name|nome|nombre)$/i.test(rotulo)) {
      placa = valor
      r.set(placa, '')
    } else if (placa && rotulo === 'SSID') {
      r.set(placa, valor)
    }
  }
  return r
}

/** Vigia as redes Wi-Fi a cada poucos segundos e avisa quando alguma placa troca de rede. */
export class VigiaWifi {
  private atual = new Map<string, string>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly ler: () => Promise<string> = lerNetsh,
    private readonly aCadaMs = 5000,
  ) {}

  /** Placas Wi-Fi e a rede de cada uma (SSID vazio = desconectada). */
  get placas(): ReadonlyMap<string, string> {
    return this.atual
  }

  /** SSID atual da placa; undefined = não é placa Wi-Fi (ou ainda não lida). */
  ssidDe(placa: string): string | undefined {
    return this.atual.get(placa)
  }

  async atualizar(): Promise<boolean> {
    let novo: Map<string, string>
    try {
      novo = lerInterfacesWifi(await this.ler())
    } catch {
      // Sem o netsh (ou falhou): nenhuma rede Wi-Fi conhecida. Grupo preso a um Wi-Fi fica sem internet.
      novo = new Map()
    }
    const mudou = JSON.stringify([...novo]) !== JSON.stringify([...this.atual])
    this.atual = novo
    return mudou
  }

  async iniciar(aoMudar: () => void): Promise<void> {
    await this.atualizar()
    this.timer = setInterval(() => {
      void this.atualizar().then((mudou) => {
        if (mudou) aoMudar()
      })
    }, this.aCadaMs)
    this.timer.unref?.()
  }

  parar(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

function lerNetsh(): Promise<string> {
  if (process.platform !== 'win32') return Promise.resolve('')
  return new Promise((ok, erro) =>
    execFile(
      'netsh',
      ['wlan', 'show', 'interfaces'],
      { windowsHide: true, timeout: 4000, encoding: 'latin1' },
      (e, saida) => (e ? erro(e) : ok(saida)),
    ),
  )
}
