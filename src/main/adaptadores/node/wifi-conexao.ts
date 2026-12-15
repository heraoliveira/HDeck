import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * RN-194: o HDeck conecta a placa Wi-Fi sozinho na rede do grupo (ex.: o roteador do celular), sem a
 * pessoa conectar pelo Windows, e deixa essa placa só para os grupos: o PC continua saindo pelo cabo.
 *
 * - A rede é conectada com um perfil próprio do HDeck ("HDeck-<rede>"), em modo manual: o Windows nunca
 *   conecta nela sozinho, só quando o HDeck pede.
 * - A placa é isolada uma vez (pede a permissão de administrador do Windows): prioridade mínima nas rotas
 *   (o PC prefere o cabo), sem IPv6 e sem servidores DNS (nada do PC sai por ela sem querer) e o Windows
 *   não derruba o Wi-Fi por estar no cabo. O HDeck usa a placa presa ao endereço IPv4 dela (RN-193).
 */

export type Seguranca = 'aberta' | 'wpa' | 'wpa2' | 'wpa3'
export type RedeVisivel = { ssid: string; sinal: number; seguranca: Seguranca }

/** Roda um programa do Windows e devolve o que ele escreveu (o código de saída diferente de 0 vira erro). */
export type Rodar = (programa: string, args: string[], tempoMs?: number) => Promise<string>

export class ErroWifi extends Error {
  constructor(
    readonly codigo:
      | 'localizacao'
      | 'senha'
      | 'naoConectou'
      | 'semEndereco'
      | 'isolar'
      | 'cancelado'
      | 'semWifi',
    mensagem: string,
    /** Isolar: o que faltou, em palavras. */
    readonly itens: string[] = [],
  ) {
    super(mensagem)
  }
}

/** Prioridade da placa isolada: bem acima da do cabo (o Windows usa a rota de menor número). */
export const METRICA_ISOLADA = 5000

/**
 * O perfil tem o nome da própria rede (o Windows mostra o nome do perfil na lista de redes). Grava por cima
 * do perfil que a pessoa já tinha dessa rede, que passa a ser manual: o Windows nunca conecta sozinho nela.
 */
const NOME_PERFIL = (ssid: string) => ssid
/** Nome usado até a v0 do RN-194 ("HDeck-<rede>"): apagado ao gravar o perfil novo. */
const NOME_ANTIGO = (ssid: string) => `HDeck-${ssid}`

/** Parâmetro do netsh com valor entre aspas (nomes de rede e de placa podem ter espaços). */
const arg = (chave: string, valor: string) => `${chave}="${valor}"`

/**
 * Lê `netsh wlan show networks mode=bssid`: as redes ao alcance, o melhor sinal e a segurança de cada uma.
 * Os rótulos mudam com o idioma do Windows; os valores (WPA2-Personal, 80%) não.
 */
export function lerRedesVisiveis(texto: string): RedeVisivel[] {
  const redes = new Map<string, RedeVisivel>()
  let atual: RedeVisivel | null = null
  for (const linha of texto.split(/\r?\n/)) {
    const ssid = /^\s*SSID\s+\d+\s*:\s?(.*)$/.exec(linha)
    if (ssid) {
      const nome = ssid[1]!.trim()
      // Rede oculta (sem nome) não dá para escolher.
      atual = nome ? (redes.get(nome) ?? { ssid: nome, sinal: 0, seguranca: 'aberta' }) : null
      if (atual) redes.set(nome, atual)
      continue
    }
    if (!atual) continue
    const m = /^\s*[^:]+?\s*:\s?(.*)$/.exec(linha)
    const valor = m?.[1]?.trim() ?? ''
    const pct = /^(\d{1,3})\s*%$/.exec(valor)
    if (pct) atual.sinal = Math.max(atual.sinal, Number(pct[1]))
    // Rede de transição (WPA2 e WPA3): WPA2, que toda placa aceita.
    else if (/^WPA3/i.test(valor) && atual.seguranca !== 'wpa2') atual.seguranca = 'wpa3'
    else if (/^WPA2/i.test(valor)) atual.seguranca = 'wpa2'
    else if (/^WPA-?(Personal|Pessoal|PSK)/i.test(valor) && atual.seguranca === 'aberta')
      atual.seguranca = 'wpa'
  }
  return [...redes.values()].sort((a, b) => b.sinal - a.sinal || a.ssid.localeCompare(b.ssid))
}

const xml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)

/** Perfil de rede Wi-Fi do Windows, em modo manual (o Windows nunca conecta nele sozinho). */
export function perfilWifi(ssid: string, seguranca: Seguranca, senha: string): string {
  const hex = Buffer.from(ssid, 'utf8').toString('hex').toUpperCase()
  const auth = { aberta: 'open', wpa: 'WPAPSK', wpa2: 'WPA2PSK', wpa3: 'WPA3SAE' }[seguranca]
  const chave =
    seguranca === 'aberta'
      ? ''
      : `<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${xml(senha)}</keyMaterial></sharedKey>`
  return `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
<name>${xml(NOME_PERFIL(ssid))}</name>
<SSIDConfig><SSID><hex>${hex}</hex><name>${xml(ssid)}</name></SSID></SSIDConfig>
<connectionType>ESS</connectionType>
<connectionMode>manual</connectionMode>
<MSM><security><authEncryption><authentication>${auth}</authentication><encryption>${seguranca === 'aberta' ? 'none' : 'AES'}</encryption><useOneX>false</useOneX></authEncryption>${chave}</security></MSM>
</WLANProfile>
`
}

export type EstadoIsolamento = {
  /** Métrica IPv4 da placa. */
  metrica: number | null
  /** IPv6 ligado na placa. */
  ipv6: boolean | null
  /** Quantos servidores DNS IPv4 fora do próprio PC (127.x) a placa tem. */
  dns: number | null
  /** Política fMinimizeConnections (0 = o Windows não derruba o Wi-Fi por estar no cabo). */
  politica: number | null
}

/** Consulta (sem administrador) tudo o que o isolamento muda, em JSON. */
export function scriptConferir(placa: string): string {
  const p = placa.replace(/'/g, "''")
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$m = (Get-NetIPInterface -InterfaceAlias '${p}' -AddressFamily IPv4).InterfaceMetric`,
    `$v6 = (Get-NetAdapterBinding -Name '${p}' -ComponentID ms_tcpip6).Enabled`,
    // DNS que apontam para o próprio PC (127.x) não saem pela placa.
    `$dns = @((Get-DnsClientServerAddress -InterfaceAlias '${p}' -AddressFamily IPv4).ServerAddresses | Where-Object { $_ -notlike '127.*' }).Count`,
    "$pol = (Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WcmSvc\\GroupPolicy' -Name fMinimizeConnections).fMinimizeConnections",
    '@{ metrica = $m; ipv6 = $v6; dns = $dns; politica = $pol } | ConvertTo-Json -Compress',
  ].join('\n')
}

export type ItemIsolamento = 'rota' | 'ipv6' | 'dns' | 'politica'

/** O que ainda falta para a placa estar isolada (vazio = isolada). */
export function faltaIsolar(e: EstadoIsolamento): ItemIsolamento[] {
  const falta: ItemIsolamento[] = []
  if ((e.metrica ?? 0) < METRICA_ISOLADA) falta.push('rota')
  if (e.ipv6 !== false) falta.push('ipv6')
  if (e.dns !== 0) falta.push('dns')
  if (e.politica !== 0) falta.push('politica')
  return falta
}

/** Isolada só com tudo conferido: rota por último, sem IPv6, sem DNS e sem o Windows derrubar o Wi-Fi. */
export function estaIsolada(e: EstadoIsolamento): boolean {
  return faltaIsolar(e).length === 0
}

function lerEstado(texto: string): EstadoIsolamento {
  const j = JSON.parse(texto.trim() || '{}') as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' ? v : null)
  return {
    metrica: num(j.metrica),
    ipv6: typeof j.ipv6 === 'boolean' ? j.ipv6 : null,
    dns: num(j.dns),
    politica: num(j.politica),
  }
}

/** Comandos (PowerShell) que isolam a placa: rodam uma vez, como administrador. */
export function scriptIsolar(placa: string, registro?: string): string {
  const p = placa.replace(/'/g, "''")
  const chave = "'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WcmSvc\\GroupPolicy'"
  return [
    '$ErrorActionPreference = "Continue"',
    ...(registro
      ? [`Start-Transcript -Path '${registro.replace(/'/g, "''")}' -Append -Force | Out-Null`]
      : []),
    // O PC só usa a placa se não houver outra: a rota dela fica por último.
    `Set-NetIPInterface -InterfaceAlias '${p}' -AddressFamily IPv4 -AutomaticMetric Disabled -InterfaceMetric ${METRICA_ISOLADA}`,
    `Set-NetIPInterface -InterfaceAlias '${p}' -AddressFamily IPv6 -AutomaticMetric Disabled -InterfaceMetric ${METRICA_ISOLADA}`,
    // Sem IPv6: o HDeck usa só IPv4 nela.
    `Disable-NetAdapterBinding -Name '${p}' -ComponentID ms_tcpip6`,
    // DNS no próprio PC: "nenhum DNS" numa rede automática (DHCP) faz o Windows voltar ao DNS do roteador.
    // O HDeck resolve os nomes por conta própria, pela placa (RN-193).
    `Set-DnsClientServerAddress -InterfaceAlias '${p}' -ServerAddresses '127.0.0.1'`,
    // O Windows não desconecta o Wi-Fi por estar no cabo (sem apagar outras políticas que já existam).
    `if (-not (Test-Path ${chave})) { New-Item -Path ${chave} -Force | Out-Null }`,
    `Set-ItemProperty -Path ${chave} -Name fMinimizeConnections -Type DWord -Value 0`,
    ...(registro ? ['Stop-Transcript | Out-Null'] : []),
  ].join('\n')
}

const NOMES_ITENS: Record<ItemIsolamento, string> = {
  rota: 'prioridade da rota',
  ipv6: 'IPv6',
  dns: 'DNS',
  politica: 'política do Windows',
}

/** PowerShell com o script codificado: aspas e várias linhas passam intactas pela linha de comando. */
const codificar = (script: string) => Buffer.from(script, 'utf16le').toString('base64')

/** Conecta e desconecta a placa Wi-Fi nas redes dos grupos (RN-194). */
export class ConexaoWifi {
  constructor(
    private readonly d: {
      rodar?: Rodar
      /** SSID atual da placa ('' = desconectada; undefined = não é Wi-Fi). */
      ssid: (placa: string) => Promise<string | undefined>
      /** IPv4 da placa (null = ainda sem endereço). */
      endereco: (placa: string) => string | null
      esperarMs?: number
      /** Arquivo onde o isolamento escreve o que o Windows respondeu (para diagnóstico). */
      registro?: string
    },
  ) {}

  private get rodar(): Rodar {
    return this.d.rodar ?? rodarNoWindows
  }

  /** Redes Wi-Fi ao alcance da placa. */
  async redes(placa: string): Promise<RedeVisivel[]> {
    let texto: string
    try {
      texto = await this.rodar('netsh', ['wlan', 'show', 'networks', 'mode=bssid', arg('interface', placa)])
    } catch (e) {
      texto = String((e as Error).message ?? e)
    }
    const redes = lerRedesVisiveis(texto)
    // Windows 11: sem a Localização ligada, o Windows não mostra as redes para nenhum programa.
    if (!redes.length && /locali[zs]a|location/i.test(texto))
      throw new ErroWifi('localizacao', 'o Windows pede a Localização ligada para mostrar as redes Wi-Fi')
    return redes
  }

  /** O que falta para a placa estar isolada (vazio = isolada). Sem conseguir conferir = falta tudo. */
  async falta(placa: string): Promise<ItemIsolamento[]> {
    try {
      const saida = await this.rodar('powershell', [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        codificar(scriptConferir(placa)),
      ])
      return faltaIsolar(lerEstado(saida))
    } catch {
      return ['rota', 'ipv6', 'dns', 'politica']
    }
  }

  /** A placa já está isolada? Confere cada uma das mudanças: uma que faltar = não isolada. */
  async isolada(placa: string): Promise<boolean> {
    return (await this.falta(placa)).length === 0
  }

  /** Isola a placa (uma vez; o Windows pede a permissão de administrador). */
  async isolar(placa: string): Promise<void> {
    if (await this.isolada(placa)) return
    const elevar = [
      '$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden',
      `-ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${codificar(scriptIsolar(placa, this.d.registro))}'`,
      '; exit $p.ExitCode',
    ].join(' ')
    try {
      await this.rodar(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', codificar(elevar)],
        120_000,
      )
    } catch (e) {
      const txt = String((e as Error).message ?? e)
      // Recusou na janela do Windows ("A operação foi cancelada pelo usuário").
      if (/cancel/i.test(txt)) throw new ErroWifi('cancelado', 'a permissão do Windows foi recusada')
    }
    const falta = await this.falta(placa)
    if (falta.length)
      throw new ErroWifi(
        'isolar',
        `o Windows não deixou isolar a placa "${placa}" (faltou: ${falta.map((i) => NOMES_ITENS[i]).join(', ')})`,
        falta.map((i) => NOMES_ITENS[i]),
      )
  }

  /**
   * Conecta a placa na rede. Com senha, grava (ou troca) o perfil do HDeck; sem senha, usa o perfil do
   * HDeck já gravado. Espera a placa ganhar endereço.
   */
  async conectar(placa: string, ssid: string, senha: string | null, seguranca?: Seguranca): Promise<void> {
    if (!ssid || /["\r\n]/.test(ssid)) throw new ErroWifi('naoConectou', 'nome de rede Wi-Fi inválido')
    if ((await this.d.ssid(placa)) === undefined)
      throw new ErroWifi('semWifi', `a placa "${placa}" não é Wi-Fi`)
    if (senha !== null) {
      const seg = seguranca ?? (await this.redes(placa)).find((r) => r.ssid === ssid)?.seguranca ?? 'wpa2'
      if (seg !== 'aberta' && (senha.length < 8 || senha.length > 63))
        throw new ErroWifi('senha', 'a senha do Wi-Fi tem de 8 a 63 caracteres')
      const arquivo = join(tmpdir(), `hdeck-wifi-${randomBytes(6).toString('hex')}.xml`)
      await writeFile(arquivo, perfilWifi(ssid, seg, senha), { mode: 0o600 })
      try {
        // Sai o perfil antigo desta rede (o da pessoa e o "HDeck-<rede>" de antes), só se for desta rede.
        for (const nome of [NOME_PERFIL(ssid), NOME_ANTIGO(ssid)])
          if (await this.perfilDaRede(placa, nome, ssid))
            await this.rodar('netsh', [
              'wlan',
              'delete',
              'profile',
              arg('name', nome),
              arg('interface', placa),
            ]).catch(() => '')
        await this.rodar('netsh', [
          'wlan',
          'add',
          'profile',
          arg('filename', arquivo),
          arg('interface', placa),
          'user=current',
        ])
      } finally {
        await unlink(arquivo).catch(() => {})
      }
    }
    try {
      await this.rodar('netsh', ['wlan', 'connect', arg('name', NOME_PERFIL(ssid)), arg('interface', placa)])
    } catch (e) {
      // Sem perfil do HDeck para esta rede: é preciso a senha.
      throw new ErroWifi('senha', String((e as Error).message ?? e))
    }
    const inicio = Date.now()
    const ate = inicio + (this.d.esperarMs ?? 45_000)
    // Celular que perde o primeiro pedido de endereço (DHCP): o Windows só pede de novo depois de minutos.
    const renovarEm = [6_000, 20_000].map((ms) => inicio + Math.min(ms, (this.d.esperarMs ?? 45_000) / 3))
    let naRede = false
    while (Date.now() < ate) {
      naRede = (await this.d.ssid(placa)) === ssid
      if (naRede && this.d.endereco(placa)) return
      if (naRede && renovarEm.length && Date.now() >= renovarEm[0]!) {
        renovarEm.shift()
        // Dentro do prazo: o pedido de endereço nunca passa do fim da espera.
        const resta = ate - Date.now()
        if (resta > 500) await this.rodar('ipconfig', ['/renew', placa], resta).catch(() => '')
        continue
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    await this.diagnosticar(placa, `conectar em "${ssid}"`)
    if (naRede)
      throw new ErroWifi(
        'semEndereco',
        `o Wi-Fi entrou na rede "${ssid}", mas o celular não entregou endereço (DHCP)`,
      )
    throw new ErroWifi('naoConectou', `o Wi-Fi não conectou na rede "${ssid}" (senha certa? celular perto?)`)
  }

  /** O perfil salvo com este nome é desta rede? (`netsh wlan show profile` mostra o SSID entre aspas.) */
  private async perfilDaRede(placa: string, nome: string, ssid: string): Promise<boolean> {
    const texto = await this.rodar('netsh', [
      'wlan',
      'show',
      'profile',
      arg('name', nome),
      arg('interface', placa),
    ]).catch(() => '')
    return texto.split(/\r?\n/).some((l) => /SSID/i.test(l) && l.trim().endsWith(`"${ssid}"`))
  }

  /** Grava no registro o estado da placa no Windows (para achar a causa quando não conecta). */
  async diagnosticar(placa: string, motivo: string): Promise<void> {
    if (!this.d.registro) return
    const p = placa.replace(/'/g, "''")
    const script = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      `"===== $(Get-Date -Format s) ${motivo.replace(/["`$]/g, '')} ====="`,
      'netsh wlan show interfaces',
      `Get-NetIPConfiguration -InterfaceAlias '${p}' -Detailed | Format-List`,
      `Get-NetIPAddress -InterfaceAlias '${p}' | Format-Table IPAddress, AddressFamily, PrefixOrigin, AddressState -AutoSize`,
      `Get-NetIPInterface -InterfaceAlias '${p}' | Format-Table AddressFamily, InterfaceMetric, Dhcp, ConnectionState -AutoSize`,
    ].join('\n')
    try {
      const saida = await this.rodar(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', codificar(script)],
        30_000,
      )
      await appendFile(this.d.registro, `${saida}\n`)
    } catch {
      // Diagnóstico é extra: não atrapalha a resposta.
    }
  }

  async desconectar(placa: string): Promise<void> {
    await this.rodar('netsh', ['wlan', 'disconnect', arg('interface', placa)]).catch(() => '')
  }
}

function rodarNoWindows(programa: string, args: string[], tempoMs = 15_000): Promise<string> {
  if (process.platform !== 'win32') return Promise.reject(new Error('só no Windows'))
  return new Promise((ok, erro) =>
    execFile(
      programa,
      args,
      // netsh lê as aspas de chave="valor" do jeito que vêm; o Node não pode reescrevê-las.
      {
        windowsHide: true,
        timeout: tempoMs,
        encoding: 'latin1',
        windowsVerbatimArguments: programa === 'netsh',
      },
      (e, saida, err) => (e ? erro(new Error(`${String(saida)}\n${String(err)}\n${e.message}`)) : ok(saida)),
    ),
  )
}
