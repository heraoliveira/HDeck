import { describe, expect, it } from 'vitest'
import { cssLeve } from '../../src/main/nucleo/lives/leveza.ts'
import { seletoresDasLives } from '../../src/shared/dados/catalogo.ts'

describe('página oculta leve', () => {
  it('RN-104 encurta as animações sem desligá-las e só deixa de desenhar as partes do catálogo', () => {
    const css = cssLeve(':is(.chat)')
    // Com "none" o evento de fim não sai e a página pode ficar esperando por ele.
    expect(css).toContain('animation-duration:1ms!important')
    expect(css).not.toContain('animation:none')
    expect(css).toContain(':is(.chat){content-visibility:hidden!important}')
    expect(cssLeve(undefined)).not.toContain('content-visibility')
  })

  it('RN-104 RN-099 RN-005 dispensa só imagens da própria plataforma, nunca o player nem anúncios', () => {
    const s = seletoresDasLives()
    expect(s.twitch.imagensDispensaveis).toEqual(['https://static-cdn.jtvnw.net/*'])
    expect(s.kick.imagensDispensaveis).toEqual(['https://files.kick.com/*', 'https://images.kick.com/*'])
    for (const p of [s.twitch, s.kick]) {
      expect(p.semDesenho).toBeTruthy()
      expect(p.semDesenho).not.toMatch(/video|player/)
    }
  })
})
