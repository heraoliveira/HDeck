import { type ProxyGrupo, proxyGrupoSchema } from '@shared/tipos/dominio.ts'
import type { ProxyComSenha } from '@shared/util/proxy.ts'

/** O proxy como fica guardado no grupo (sem a senha). */
export function proxySemSenha(p: ProxyComSenha): ProxyGrupo {
  return proxyGrupoSchema.parse({
    tipo: p.tipo,
    host: p.host,
    porta: p.porta,
    usuario: p.usuario,
    temSenha: p.senha.length > 0,
  })
}

/**
 * RN-191: argumentos do navegador das contas de um grupo. Tudo sai pela ponte local do grupo (que só fala
 * com o proxy, ou com a internet quando o grupo não tem proxy). O navegador:
 * - nunca resolve nomes sozinho (quem resolve é o proxy): nenhuma consulta de DNS sai pela rede do PC;
 * - não usa QUIC (UDP), que não passa por proxy;
 * - não deixa o WebRTC abrir UDP fora do proxy (nem revelar o IP local).
 */
export function argumentosDaRede(portaPonte: number): string[] {
  if (!Number.isInteger(portaPonte) || portaPonte < 1 || portaPonte > 65535)
    throw new Error('porta da ponte inválida')
  return [
    `--proxy-server=http://127.0.0.1:${portaPonte}`,
    '--proxy-bypass-list=<-loopback>',
    // Nem localhost sai direto: tudo passa pela ponte (que, com proxy, só fala com ele).
    '--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"',
    '--disable-quic',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  ]
}

/** Nome da pasta do navegador das contas de um grupo (cada grupo é um navegador à parte, RN-192). */
export function chaveDoAmbiente(grupoId: string): string {
  const limpo = grupoId.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40)
  if (!limpo) throw new Error('grupo sem id')
  return `g-${limpo}`
}
