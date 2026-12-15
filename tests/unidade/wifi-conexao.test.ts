import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  ConexaoWifi,
  ErroWifi,
  estaIsolada,
  faltaIsolar,
  lerRedesVisiveis,
  METRICA_ISOLADA,
  perfilWifi,
  scriptConferir,
  scriptIsolar,
} from '../../src/main/adaptadores/node/wifi-conexao.ts'

const REDES_PT = `
Nome da interface : Wi-Fi
Há 4 redes visíveis no momento.

SSID 1 : HERA
    Tipo de rede            : Infraestrutura
    Autenticação            : WPA2-Personal
    Criptografia            : CCMP
    BSSID 1                 : aa:bb:cc:dd:ee:01
         Sinal              : 62%
         Tipo de rádio      : 802.11ac
    BSSID 2                 : aa:bb:cc:dd:ee:02
         Sinal              : 81%

SSID 2 : brisa-2285772
    Autenticação            : WPA2-Personal
         Sinal              : 40%

SSID 3 :
    Autenticação            : WPA2-Personal
         Sinal              : 99%

SSID 4 : Café
    Autenticação            : Aberta
    Criptografia            : Nenhum
         Sinal              : 20%

SSID 5 : Casa 6E
    Authentication          : WPA3-Personal
    Authentication          : WPA2-Personal
         Signal             : 40%
`

const ISOLADA = { metrica: METRICA_ISOLADA, ipv6: false, dns: 0, politica: 0 }
const NORMAL = { metrica: 35, ipv6: true, dns: 2, politica: null }
/** O PowerShell recebe os scripts codificados (-EncodedCommand). */
const script = (args: string[]) => {
  const i = args.indexOf('-EncodedCommand')
  return i < 0 ? (args.at(-1) ?? '') : Buffer.from(args[i + 1]!, 'base64').toString('utf16le')
}

/** Responde como o PowerShell: a conferência devolve o estado; a elevação o muda. */
function powershell(estado: { atual: object }, elevar?: () => object | undefined) {
  return (args: string[]) => {
    const cmd = script(args)
    if (cmd.includes('Start-Process')) {
      estado.atual = elevar?.() ?? ISOLADA
      return ''
    }
    return JSON.stringify(estado.atual)
  }
}

type Chamada = { programa: string; args: string[] }

function montar(opcoes: {
  isolada?: boolean
  elevar?: () => object | undefined
  redes?: string
  ssidDepois?: string
  conectar?: () => void
}) {
  const chamadas: Chamada[] = []
  const estado = { atual: opcoes.isolada ? ISOLADA : NORMAL }
  const ps = powershell(estado, opcoes.elevar)
  let ssid = ''
  let perfil = ''
  const c = new ConexaoWifi({
    esperarMs: 300,
    ssid: async (placa) => (placa === 'Wi-Fi' ? ssid : undefined),
    endereco: () => (ssid ? '192.168.43.10' : null),
    rodar: async (programa, args) => {
      chamadas.push({ programa, args })
      if (programa === 'powershell') return ps(args)
      const cmd = args.slice(0, 3).join(' ')
      if (cmd === 'wlan show networks') return opcoes.redes ?? REDES_PT
      if (cmd === 'wlan show profile') {
        // "HERA" é desta rede; "HDeck-HERA" também; "HDeck-Outra" é de outra rede com o nome parecido.
        const nome = /name="(.+)"/.exec(args[3]!)![1]!
        const rede = nome === 'HDeck-Outra' ? 'Outra' : nome.replace(/^HDeck-/, '')
        return `Perfil ${nome}\n    Nome do SSID           : "${rede}"\n`
      }
      if (cmd === 'wlan add profile') {
        const arq = /filename="(.+)"/.exec(args[3]!)![1]!
        perfil = await readFile(arq, 'utf8')
        return ''
      }
      if (cmd.startsWith('wlan connect')) {
        opcoes.conectar?.()
        ssid = opcoes.ssidDepois ?? 'HERA'
        return ''
      }
      return ''
    },
  })
  return { c, chamadas, perfil: () => perfil }
}

describe('RN-194 · o HDeck conecta o Wi-Fi do grupo sem o PC sair do cabo', () => {
  it('RN-194: lista as redes ao alcance com o melhor sinal e a segurança (Windows em português e em inglês)', () => {
    expect(lerRedesVisiveis(REDES_PT)).toEqual([
      { ssid: 'HERA', sinal: 81, seguranca: 'wpa2' },
      { ssid: 'brisa-2285772', sinal: 40, seguranca: 'wpa2' },
      { ssid: 'Casa 6E', sinal: 40, seguranca: 'wpa2' },
      { ssid: 'Café', sinal: 20, seguranca: 'aberta' },
    ])
    expect(
      lerRedesVisiveis('SSID 1 : Nova\n  Authentication : WPA3-Personal\n  Signal : 9%')[0]?.seguranca,
    ).toBe('wpa3')
    expect(lerRedesVisiveis('SSID 1 : Velha\n  Authentication : WPA-Personal\n  Signal : 5%')).toEqual([
      { ssid: 'Velha', sinal: 5, seguranca: 'wpa' },
    ])
    expect(lerRedesVisiveis('')).toEqual([])
  })

  it('RN-194: perfil do HDeck em modo manual (o Windows nunca conecta sozinho), com a senha escapada', () => {
    const x = perfilWifi('A&B "casa"', 'wpa2', 'se<nh>a1')
    // O nome do perfil é o da própria rede (é o que o Windows mostra na lista de redes).
    expect(x).toContain('<name>A&amp;B &quot;casa&quot;</name>')
    expect(x).toContain(`<hex>${Buffer.from('A&B "casa"').toString('hex').toUpperCase()}</hex>`)
    expect(x).toContain('<connectionMode>manual</connectionMode>')
    expect(x).toContain('<authentication>WPA2PSK</authentication>')
    expect(x).toContain('<keyMaterial>se&lt;nh&gt;a1</keyMaterial>')
    const aberta = perfilWifi('Café', 'aberta', '')
    expect(aberta).toContain('<authentication>open</authentication><encryption>none</encryption>')
    expect(aberta).not.toContain('sharedKey')
    expect(perfilWifi('x', 'wpa3', '12345678')).toContain('WPA3SAE')
    expect(perfilWifi('x', 'wpa', '12345678')).toContain('<authentication>WPAPSK<')
  })

  it('RN-194: isolar põe a rota da placa por último, tira IPv6 e DNS e impede o Windows de derrubar o Wi-Fi', () => {
    const s = scriptIsolar("Wi-Fi d'Hera")
    expect(s).toContain(
      `-InterfaceAlias 'Wi-Fi d''Hera' -AddressFamily IPv4 -AutomaticMetric Disabled -InterfaceMetric ${METRICA_ISOLADA}`,
    )
    expect(s).toContain('ms_tcpip6')
    // "Nenhum DNS" numa rede automática volta ao DNS do roteador: o DNS fica no próprio PC.
    expect(s).toContain(
      "Set-DnsClientServerAddress -InterfaceAlias 'Wi-Fi d''Hera' -ServerAddresses '127.0.0.1'",
    )
    expect(s).not.toContain('address=none')
    expect(s).toContain('if (-not (Test-Path')
    expect(scriptIsolar('Wi-Fi', "C:\\logs\\wifi'isolar.log")).toContain(
      "Start-Transcript -Path 'C:\\logs\\wifi''isolar.log'",
    )
    expect(s).toContain('fMinimizeConnections -Type DWord -Value 0')
    const c = scriptConferir("Wi-Fi d'Hera")
    expect(c).toContain("-InterfaceAlias 'Wi-Fi d''Hera'")
    expect(c).toContain('ConvertTo-Json')
    expect(c).toContain("-notlike '127.*'")
  })

  it('RN-194: só conta como isolada com as quatro mudanças feitas; uma que faltar = não isolada', () => {
    expect(estaIsolada(ISOLADA)).toBe(true)
    expect(estaIsolada({ ...ISOLADA, metrica: 35 })).toBe(false)
    expect(estaIsolada({ ...ISOLADA, ipv6: true })).toBe(false)
    expect(estaIsolada({ ...ISOLADA, ipv6: null })).toBe(false)
    expect(estaIsolada({ ...ISOLADA, dns: 1 })).toBe(false)
    expect(estaIsolada({ ...ISOLADA, politica: null })).toBe(false)
    expect(estaIsolada({ ...ISOLADA, politica: 1 })).toBe(false)
    expect(faltaIsolar(NORMAL)).toEqual(['rota', 'ipv6', 'dns', 'politica'])
    expect(faltaIsolar({ ...ISOLADA, dns: 2 })).toEqual(['dns'])
  })

  it('RN-194: pede o administrador só quando a placa ainda não está isolada; recusa ou falha não deixa conectar', async () => {
    const ja = montar({ isolada: true })
    await ja.c.isolar('Wi-Fi')
    expect(ja.chamadas.some((x) => script(x.args).includes('Start-Process'))).toBe(false)

    const nova = montar({})
    expect(await nova.c.isolada('Wi-Fi')).toBe(false)
    await nova.c.isolar('Wi-Fi')
    expect(nova.chamadas.filter((x) => script(x.args).includes('Start-Process'))).toHaveLength(1)
    expect(await nova.c.isolada('Wi-Fi')).toBe(true)

    // A métrica mudou, mas o IPv6 ou o DNS não: não está isolada, e não conecta.
    const meio = montar({ elevar: () => ({ ...ISOLADA, ipv6: true }) })
    await expect(meio.c.isolar('Wi-Fi')).rejects.toMatchObject({ codigo: 'isolar' })
    const semDns = montar({ elevar: () => ({ ...ISOLADA, dns: 2 }) })
    await expect(semDns.c.isolar('Wi-Fi')).rejects.toMatchObject({ codigo: 'isolar', itens: ['DNS'] })

    const recusou = new ConexaoWifi({
      ssid: async () => '',
      endereco: () => null,
      rodar: async (_p, args) => {
        if (script(args).includes('Start-Process')) throw new Error('A operação foi cancelada pelo usuário.')
        return JSON.stringify(NORMAL)
      },
    })
    await expect(recusou.isolar('Wi-Fi')).rejects.toMatchObject({ codigo: 'cancelado' })
    const semPowershell = new ConexaoWifi({
      ssid: async () => '',
      endereco: () => null,
      rodar: async () => {
        throw new Error('sem powershell')
      },
    })
    expect(await semPowershell.isolada('Wi-Fi')).toBe(false)
    const lixo = new ConexaoWifi({
      ssid: async () => '',
      endereco: () => null,
      rodar: async () => 'não é json',
    })
    expect(await lixo.isolada('Wi-Fi')).toBe(false)
  })

  it('RN-194: conecta com a senha num perfil do HDeck (arquivo apagado) e espera a placa ganhar endereço', async () => {
    const t = montar({})
    await t.c.conectar('Wi-Fi', 'HERA', 'senha-do-celular')
    expect(t.perfil()).toContain('<keyMaterial>senha-do-celular</keyMaterial>')
    expect(t.perfil()).toContain('WPA2PSK')
    const add = t.chamadas.find((x) => x.args[1] === 'add')!
    expect(add.args).toContain('interface="Wi-Fi"')
    expect(add.args).toContain('user=current')
    const arquivo = /filename="(.+)"/.exec(add.args[3]!)![1]!
    await expect(readFile(arquivo)).rejects.toThrow()
    const conectar = t.chamadas.find((x) => x.args[1] === 'connect')!
    expect(conectar.args).toEqual(['wlan', 'connect', 'name="HERA"', 'interface="Wi-Fi"'])
    // Antes de gravar, sai o perfil antigo da rede (o da pessoa e o "HDeck-HERA" de antes).
    const apagados = t.chamadas.filter((x) => x.args[1] === 'delete').map((x) => x.args[3])
    expect(apagados).toEqual(['name="HERA"', 'name="HDeck-HERA"'])

    // Perfil com o nome parecido, mas de outra rede: fica.
    const outra = montar({ ssidDepois: 'Outra' })
    await outra.c.conectar('Wi-Fi', 'Outra', 'senha-outra-1').catch(() => {})
    const ver = new ConexaoWifi({
      ssid: async () => 'x',
      endereco: () => null,
      rodar: async (_p, args) =>
        args[2] === 'profile' && args[1] === 'show' ? 'Nome do SSID : "Outra-coisa"' : '',
    })
    expect(
      await (
        ver as unknown as { perfilDaRede: (a: string, b: string, c: string) => Promise<boolean> }
      ).perfilDaRede('Wi-Fi', 'HDeck-Outra', 'Outra'),
    ).toBe(false)

    // Sem senha: usa o perfil do HDeck já gravado.
    const sem = montar({})
    await sem.c.conectar('Wi-Fi', 'HERA', null)
    expect(sem.chamadas.some((x) => x.args[1] === 'add')).toBe(false)
  })

  it('RN-194: senha curta, rede que não conecta, placa que não é Wi-Fi e rede sem perfil viram erro', async () => {
    await expect(montar({}).c.conectar('Wi-Fi', 'HERA', '123', 'wpa2')).rejects.toMatchObject({
      codigo: 'senha',
    })
    await expect(
      montar({ ssidDepois: 'brisa-2285772' }).c.conectar('Wi-Fi', 'HERA', null),
    ).rejects.toMatchObject({
      codigo: 'naoConectou',
    })
    await expect(montar({}).c.conectar('Ethernet', 'HERA', null)).rejects.toMatchObject({ codigo: 'semWifi' })
    await expect(montar({}).c.conectar('Wi-Fi', 'a"b', null)).rejects.toBeInstanceOf(ErroWifi)
    const semPerfil = montar({
      conectar: () => {
        throw new Error('Não há nenhum perfil atribuído à interface especificada.')
      },
    })
    await expect(semPerfil.c.conectar('Wi-Fi', 'HERA', null)).rejects.toMatchObject({ codigo: 'senha' })
    // Rede aberta não pede senha.
    await expect(
      montar({ ssidDepois: 'Café' }).c.conectar('Wi-Fi', 'Café', '', 'aberta'),
    ).resolves.toBeUndefined()
  })

  it('RN-194: sem a Localização do Windows ligada, avisa em vez de dizer que não há redes; desconecta ao sair', async () => {
    const t = montar({
      redes:
        'Os comandos do shell de rede precisam de permissão de localização para acessar informações de WLAN.',
    })
    await expect(t.c.redes('Wi-Fi')).rejects.toMatchObject({ codigo: 'localizacao' })
    expect(
      await montar({ redes: 'Nome da interface : Wi-Fi\nHá 0 redes visíveis no momento.' }).c.redes('Wi-Fi'),
    ).toEqual([])
    const erro = new ConexaoWifi({
      ssid: async () => '',
      endereco: () => null,
      rodar: async () => {
        throw new Error('requires location permission')
      },
    })
    await expect(erro.redes('Wi-Fi')).rejects.toMatchObject({ codigo: 'localizacao' })
    const d = montar({})
    await d.c.desconectar('Wi-Fi')
    expect(d.chamadas.at(-1)?.args).toEqual(['wlan', 'disconnect', 'interface="Wi-Fi"'])
  })
})

describe('RN-194 · placa na rede, mas sem endereço', () => {
  it('RN-194: pede endereço de novo ao celular (ipconfig /renew) e conecta quando ele chega', async () => {
    const chamadas: string[][] = []
    let endereco: string | null = null
    const c = new ConexaoWifi({
      esperarMs: 3000,
      ssid: async () => 'HERA',
      endereco: () => endereco,
      rodar: async (programa, args) => {
        chamadas.push([programa, ...args])
        if (programa === 'ipconfig') endereco = '10.24.1.7'
        return ''
      },
    })
    await c.conectar('Wi-Fi', 'HERA', null)
    expect(chamadas).toContainEqual(['ipconfig', '/renew', 'Wi-Fi'])
  })

  it('RN-194: na rede sem endereço até o fim, avisa que o celular não entregou endereço e grava o diagnóstico', async () => {
    const { mkdtemp, readFile: ler } = await import('node:fs/promises')
    const { tmpdir: tmp } = await import('node:os')
    const { join: juntar } = await import('node:path')
    const registro = juntar(await mkdtemp(juntar(tmp(), 'hdeck-wifi-')), 'wifi.log')
    const renovacoes: string[] = []
    const c = new ConexaoWifi({
      esperarMs: 1500,
      registro,
      ssid: async () => 'HERA',
      endereco: () => null,
      rodar: async (programa) => {
        if (programa === 'ipconfig') renovacoes.push(programa)
        if (programa === 'powershell') return 'Estado : conectado\nIPv4 : 169.254.10.2'
        return ''
      },
    })
    await expect(c.conectar('Wi-Fi', 'HERA', null)).rejects.toMatchObject({ codigo: 'semEndereco' })
    expect(renovacoes.length).toBeGreaterThanOrEqual(1)
    expect(await ler(registro, 'utf8')).toContain('169.254.10.2')
    // Sem arquivo de registro, o diagnóstico não faz nada.
    await new ConexaoWifi({ ssid: async () => '', endereco: () => null }).diagnosticar('Wi-Fi', 'x')
  })
})

describe('RN-194 · pedido de endereço dentro do prazo', () => {
  it('RN-194: o pedido de endereço que demora não estica a espera além do prazo', async () => {
    const prazos: number[] = []
    const c = new ConexaoWifi({
      esperarMs: 1500,
      ssid: async () => 'HERA',
      endereco: () => null,
      rodar: async (programa, _args, tempoMs) => {
        if (programa === 'ipconfig') {
          prazos.push(tempoMs ?? 0)
          await new Promise((r) => setTimeout(r, tempoMs ?? 0))
        }
        return ''
      },
    })
    const t0 = Date.now()
    await expect(c.conectar('Wi-Fi', 'HERA', null)).rejects.toMatchObject({ codigo: 'semEndereco' })
    expect(Date.now() - t0).toBeLessThan(2500)
    expect(prazos.every((p) => p <= 1500)).toBe(true)
  })
})
