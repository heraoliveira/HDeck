// Player falso: como o da Twitch, baixa a playlist HLS mestre num Worker e depois a de mídia
// da variante em uso, de 2 em 2 s. O HDeck descobre as qualidades por esta playlist (RN-093).
let canal = ''
let grupo = null
addEventListener('message', async (e) => {
  if (e.data.canal) {
    canal = e.data.canal
    const r = await fetch(`/live/hls/${encodeURIComponent(canal)}.m3u8?token=teste`)
    postMessage({ mestre: r.ok ? await r.text() : null })
  }
  if (e.data.grupo !== undefined) grupo = e.data.grupo
})
setInterval(() => {
  if (grupo) fetch(`/live/hls/midia/${grupo}.m3u8`).catch(() => {})
}, 2000)
