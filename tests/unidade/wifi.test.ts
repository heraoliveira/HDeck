import { describe, expect, it } from 'vitest'
import { lerInterfacesWifi, VigiaWifi } from '../../src/main/adaptadores/node/wifi.ts'

const PT = `
Há 2 interfaces no sistema:

    Nome                   : Wi-Fi
    Descrição              : Intel(R) Wi-Fi 6 AX201 160MHz
    GUID                   : 1a2b
    Endereço físico        : aa:bb:cc:dd:ee:ff
    Estado                 : conectado
    SSID                   : Celular da Hera
    BSSID                  : 11:22:33:44:55:66
    Tipo de rede           : Infraestrutura

    Nome                   : Wi-Fi 2
    Descrição              : USB Wi-Fi
    Estado                 : desconectado
`
const EN = `
    Name                   : Wi-Fi
    State                  : connected
    SSID                   : Casa: 5G
    BSSID                  : 11:22:33:44:55:66
`

describe('RN-193 · redes Wi-Fi do Windows', () => {
  it('RN-193: lê a rede de cada placa Wi-Fi (Windows em português e em inglês)', () => {
    expect([...lerInterfacesWifi(PT)]).toEqual([
      ['Wi-Fi', 'Celular da Hera'],
      ['Wi-Fi 2', ''],
    ])
    expect([...lerInterfacesWifi(EN)]).toEqual([['Wi-Fi', 'Casa: 5G']])
    expect(lerInterfacesWifi('').size).toBe(0)
    // Windows noutro idioma: o nome é a primeira linha de cada placa.
    const DE = `Es gibt 1 Schnittstelle auf dem System:\n\n    Bezeichnung    : WLAN\n    Status         : Verbunden\n    SSID           : Handy\n`
    expect([...lerInterfacesWifi(DE)]).toEqual([['WLAN', 'Handy']])
  })

  it('RN-193: avisa só quando uma placa muda de rede; sem netsh, nenhuma rede conhecida', async () => {
    let texto = PT
    let falhar = false
    const v = new VigiaWifi(async () => {
      if (falhar) throw new Error('sem wlan')
      return texto
    })
    expect(await v.atualizar()).toBe(true)
    expect(v.ssidDe('Wi-Fi')).toBe('Celular da Hera')
    expect(v.ssidDe('Ethernet')).toBeUndefined()
    expect(await v.atualizar()).toBe(false)
    texto = EN
    expect(await v.atualizar()).toBe(true)
    expect(v.placas.get('Wi-Fi')).toBe('Casa: 5G')
    falhar = true
    expect(await v.atualizar()).toBe(true)
    expect(v.ssidDe('Wi-Fi')).toBeUndefined()
  })

  it('RN-193: confere de tempos em tempos e para', async () => {
    let n = 0
    const v = new VigiaWifi(async () => (n++ % 2 ? PT : EN), 5)
    let mudancas = 0
    await v.iniciar(() => mudancas++)
    await new Promise((r) => setTimeout(r, 60))
    v.parar()
    expect(mudancas).toBeGreaterThan(0)
    const depois = mudancas
    await new Promise((r) => setTimeout(r, 30))
    expect(mudancas).toBe(depois)
  })
})
