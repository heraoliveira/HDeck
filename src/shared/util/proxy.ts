import type { ProxyGrupo, TipoProxy } from '../tipos/dominio.ts'
import { falha, ok, type Resultado } from '../tipos/resultado.ts'

/** Proxy com a senha, só em memória (para a ponte e para o teste). */
export type ProxyComSenha = { tipo: TipoProxy; host: string; porta: number; usuario: string; senha: string }

export type ErroProxy = 'vazio' | 'formato' | 'porta' | 'host' | 'tipo'

const TIPOS: Record<string, TipoProxy> = {
  http: 'http',
  https: 'http',
  socks: 'socks5',
  socks5: 'socks5',
  socks5h: 'socks5',
}

const hostValido = (h: string) =>
  /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9]([A-Za-z0-9_-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9_-]*[A-Za-z0-9])?)*)$/.test(
    h,
  ) && h.length <= 253

/**
 * RN-190: lê o proxy no formato que os vendedores entregam. Aceita:
 * - `socks5://usuario:senha@host:porta`, `http://host:porta` (também `socks5h://`, `socks://`, `https://`);
 * - `host:porta`, `host:porta:usuario:senha` e `usuario:senha@host:porta`.
 * Sem esquema, vale o `tipoPadrao` escolhido na tela.
 */
export function lerTextoProxy(
  texto: string,
  tipoPadrao: TipoProxy = 'socks5',
): Resultado<ProxyComSenha, ErroProxy> {
  const t = texto.trim()
  if (!t) return falha('vazio')
  let tipo = tipoPadrao
  let resto = t
  const esquema = /^([a-z0-9]+):\/\//i.exec(t)
  if (esquema) {
    const achado = TIPOS[esquema[1]!.toLowerCase()]
    if (!achado) return falha('tipo')
    tipo = achado
    resto = t.slice(esquema[0].length).replace(/\/+$/, '')
  }
  let usuario = ''
  let senha = ''
  let hostPorta = resto
  const arroba = resto.lastIndexOf('@')
  if (arroba >= 0) {
    const cred = resto.slice(0, arroba)
    hostPorta = resto.slice(arroba + 1)
    const dois = cred.indexOf(':')
    usuario = dois >= 0 ? cred.slice(0, dois) : cred
    senha = dois >= 0 ? cred.slice(dois + 1) : ''
  } else if (!resto.startsWith('[')) {
    // host:porta:usuario:senha (a senha pode ter ":")
    const partes = resto.split(':')
    if (partes.length >= 4) {
      hostPorta = `${partes[0]}:${partes[1]}`
      usuario = partes[2] ?? ''
      senha = partes.slice(3).join(':')
    }
  }
  try {
    usuario = decodeURIComponent(usuario)
    senha = decodeURIComponent(senha)
  } catch {
    return falha('formato')
  }
  const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(hostPorta)
  if (!m) return falha('formato')
  const host = m[1]!
  const porta = Number(m[2])
  if (!hostValido(host)) return falha('host')
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) return falha('porta')
  if (usuario.length > 255 || senha.length > 255) return falha('formato')
  return ok({ tipo, host, porta, usuario, senha })
}

/** Texto curto para a interface e o registro: "SOCKS5 · host:porta" (nunca a senha). */
export function descreverProxy(p: Pick<ProxyGrupo, 'tipo' | 'host' | 'porta'>): string {
  return `${p.tipo === 'socks5' ? 'SOCKS5' : 'HTTP'} · ${p.host}:${p.porta}`
}
