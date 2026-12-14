using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;

namespace HDeck.Motor;

/// <summary>
/// RN-192 e RN-020: os navegadores (ambientes WebView2) das contas. **Cada grupo é um navegador à parte**,
/// na sua própria pasta (<c>WebView2-g-&lt;grupo&gt;</c>), com os argumentos de rede dele (RN-191: o proxy
/// do grupo, sem DNS local, sem QUIC, WebRTC só pelo proxy). Dentro do grupo, a aceleração por hardware
/// (RN-020) é outro navegador, na pasta irmã "-Aceleracao" (a GPU é do navegador inteiro, não de uma página).
///
/// O perfil da conta (cookies, armazenamento, login) mora numa dessas pastas. Quando a conta precisa abrir
/// noutra (mudou de grupo, mudou a aceleração, ou ainda está nas pastas antigas <c>WebView2</c> e
/// <c>WebView2-Aceleracao</c>, de antes dos grupos terem navegador próprio), a pasta do perfil muda de
/// lugar, desde que o perfil não tenha sido aberto nesta execução (o navegador pode estar segurando os
/// arquivos). Se não der para mudar agora:
/// - aceleração dentro do mesmo grupo: abre onde está e muda ao reiniciar (a rede é a mesma);
/// - outro grupo: **não abre** (RN-191: a conta nunca roda na rede de outro grupo); vale ao reiniciar.
///
/// Os cookies são cifrados com a chave do "Local State" de cada pasta: todas as pastas usam a mesma chave
/// (copiada antes de o navegador da pasta abrir pela primeira vez), senão o perfil não muda de lugar.
/// As pastas antigas nunca abrem um navegador: elas só servem de origem para mudar os perfis de lugar.
/// </summary>
sealed class Ambientes
{
    private const string Subpasta = "EBWebView";
    private const string SemGpu = "--disable-gpu";

    private readonly Motor motor;
    private string raiz = "";
    private string argumentosBase = "";
    private JsonNode? chaveBase;
    private readonly SemaphoreSlim trava = new(1, 1);
    /// <summary>Navegadores abertos, pela pasta.</summary>
    private readonly Dictionary<string, CoreWebView2Environment> abertos = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, string> argumentosDe = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>"pasta|perfil" dos perfis abertos nesta execução (não podem mudar de pasta agora).</summary>
    private readonly HashSet<string> usados = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>Onde cada perfil aberto está (pop-ups e logins usam o mesmo navegador da conta).</summary>
    private readonly Dictionary<string, CoreWebView2Environment> ondeAberto = new();

    public Ambientes(Motor motor) => this.motor = motor;

    /// <summary>Os navegadores que existem agora (métricas, processos, saída).</summary>
    public IEnumerable<CoreWebView2Environment> Todos() => abertos.Values.ToList();

    public event Action<CoreWebView2Environment, CoreWebView2BrowserProcessExitedEventArgs>? NavegadorSaiu;

    /// <param name="pastaContas">A pasta antiga das contas (…\WebView2); as dos grupos ficam ao lado dela.</param>
    /// <returns>A versão do WebView2 instalado (nenhum navegador abre aqui).</returns>
    public string Iniciar(string pastaContas, string args)
    {
        raiz = Path.GetDirectoryName(pastaContas.TrimEnd('\\', '/')) ?? pastaContas;
        argumentosBase = args;
        // A chave dos cookies que vale para todas as pastas: a das pastas antigas, se existir; senão a de
        // qualquer grupo que já abriu.
        chaveBase = Raizes().OrderBy(p => EhAntiga(p) ? 0 : 1).Select(ChaveDe).FirstOrDefault(c => c != null);
        return CoreWebView2Environment.GetAvailableBrowserVersionString(null);
    }

    private bool EhAntiga(string pasta)
    {
        var n = Path.GetFileName(pasta.TrimEnd('\\', '/'));
        return n.Equals("WebView2", StringComparison.OrdinalIgnoreCase) || n.Equals("WebView2-Aceleracao", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>Todas as pastas de navegador das contas que existem no disco.</summary>
    private IEnumerable<string> Raizes()
    {
        if (!Directory.Exists(raiz)) return [];
        return Directory.GetDirectories(raiz, "WebView2*").Where(p => Directory.Exists(Path.Combine(p, Subpasta)));
    }

    public string PastaDo(string chave, bool comGpu) =>
        Path.Combine(raiz, $"WebView2-{chave}" + (comGpu ? "-Aceleracao" : ""));

    private static string PastaDoPerfil(string pasta, string perfil) => Path.Combine(pasta, Subpasta, "WV2Profile_" + perfil);

    private static bool Existe(string pasta, string perfil) => Directory.Exists(PastaDoPerfil(pasta, perfil));

    /// <summary>
    /// O navegador em que o perfil abre agora: o do grupo (<paramref name="chave"/>), com ou sem GPU.
    /// Muda a pasta do perfil quando preciso e seguro. Devolve também se ficou com aceleração.
    /// </summary>
    public async Task<(CoreWebView2Environment env, bool comGpu)> ParaPerfil(string perfil, bool querGpu, string chave, string argsRede)
    {
        if (string.IsNullOrWhiteSpace(chave) || string.IsNullOrWhiteSpace(argsRede))
            throw new InvalidOperationException("a rede do grupo não está pronta"); // RN-191: sem rede do grupo, não abre
        var destino = PastaDo(chave, querGpu);
        var comGpu = querGpu;
        string pasta = destino;
        if (!Existe(destino, perfil))
        {
            var origem = Raizes().FirstOrDefault(p => !p.Equals(destino, StringComparison.OrdinalIgnoreCase) && Existe(p, perfil));
            if (origem != null && !Mover(perfil, origem, destino))
            {
                var irma = PastaDo(chave, !querGpu);
                if (origem.Equals(irma, StringComparison.OrdinalIgnoreCase))
                {
                    pasta = irma;
                    comGpu = !querGpu;
                    motor.Log("aviso", $"a aceleração de {perfil} muda quando o HDeck reiniciar");
                }
                else
                {
                    motor.Log("aviso", $"{perfil} mudou de grupo e só abre na rede do grupo novo depois de reiniciar o HDeck");
                    throw new InvalidOperationException("a conta mudou de grupo: ela abre na rede do grupo novo depois que o HDeck reiniciar");
                }
            }
        }
        var env = await Env(pasta, $"{argumentosBase} {argsRede}{(comGpu ? "" : " " + SemGpu)}");
        ondeAberto[perfil] = env;
        usados.Add(pasta + "|" + perfil);
        return (env, comGpu);
    }

    /// <summary>Pop-ups e janelas de login de um perfil abrem no navegador dele.</summary>
    public CoreWebView2Environment? DoPerfil(string perfil) => ondeAberto.TryGetValue(perfil, out var e) ? e : null;

    /// <summary>RN-015: onde o perfil está agora e, se o navegador da pasta estiver aberto, ele.</summary>
    public (string? pasta, CoreWebView2Environment? env) Localizar(string perfil)
    {
        if (ondeAberto.TryGetValue(perfil, out var aberto))
        {
            var p = abertos.FirstOrDefault(kv => kv.Value == aberto).Key;
            return (p, aberto);
        }
        var pasta = Raizes().FirstOrDefault(p => Existe(p, perfil));
        return (pasta, pasta != null && abertos.TryGetValue(pasta, out var e) ? e : null);
    }

    public static string CaminhoDoPerfil(string pasta, string perfil) => PastaDoPerfil(pasta, perfil);

    private async Task<CoreWebView2Environment> Env(string pasta, string args)
    {
        await trava.WaitAsync();
        try
        {
            if (abertos.TryGetValue(pasta, out var e))
            {
                if (argumentosDe.TryGetValue(pasta, out var antes) && antes != args)
                    motor.Log("aviso", "a rede de um grupo mudou de porta com o navegador aberto; vale quando ele reabrir");
                return e;
            }
            var chave = ChaveDe(pasta);
            if (chave == null && chaveBase != null) GravarChave(pasta, chaveBase);
            var op = new CoreWebView2EnvironmentOptions(args)
            {
                AreBrowserExtensionsEnabled = false,
                IsCustomCrashReportingEnabled = true,
                EnableTrackingPrevention = true,
            };
            var novo = await CoreWebView2Environment.CreateAsync(null, pasta, op);
            novo.BrowserProcessExited += (_, a) =>
            {
                // O navegador saiu: a pasta fica livre (o motor reabre se precisar).
                abertos.Remove(pasta);
                argumentosDe.Remove(pasta);
                foreach (var k in ondeAberto.Where(kv => kv.Value == novo).Select(kv => kv.Key).ToList()) ondeAberto.Remove(k);
                NavegadorSaiu?.Invoke(novo, a);
            };
            abertos[pasta] = novo;
            argumentosDe[pasta] = args;
            if (chaveBase == null) await EsperarChave(pasta);
            return novo;
        }
        finally
        {
            trava.Release();
        }
    }

    /// <summary>Primeiro navegador de uma instalação nova: espera ele criar a chave dos cookies, que vira a de todos.</summary>
    private async Task EsperarChave(string pasta)
    {
        for (var i = 0; i < 50 && chaveBase == null; i++)
        {
            chaveBase = ChaveDe(pasta);
            if (chaveBase == null) await Task.Delay(100);
        }
    }

    private bool Mover(string perfil, string origem, string destino)
    {
        if (usados.Contains(origem + "|" + perfil)) return false;
        var chave = ChaveDe(origem);
        var chaveDestino = ChaveDe(destino);
        if (chave == null)
        {
            // Pasta sem chave (ex.: sessão restaurada de um backup): nenhum navegador consegue ler os cookies
            // cifrados de lá mesmo; o perfil só muda de lugar.
        }
        else if (chaveDestino == null)
        {
            // Só dá para gravar a chave numa pasta cujo navegador ainda não abriu.
            if (abertos.ContainsKey(destino)) return false;
            GravarChave(destino, chave);
        }
        else if (chaveDestino.ToJsonString() != chave.ToJsonString())
        {
            // Não deveria acontecer (todas as pastas recebem a mesma chave). Abrir na pasta antiga seria abrir
            // noutra rede (RN-191): o perfil muda mesmo assim, e o site pode pedir login de novo.
            motor.Log("aviso", $"{perfil} mudou de pasta com chave de cookies diferente: o jogo pode pedir login de novo");
        }
        try
        {
            Directory.CreateDirectory(Path.Combine(destino, Subpasta));
            // Mesmo disco: mover é renomear (instantâneo e sem cópia parcial).
            Directory.Move(PastaDoPerfil(origem, perfil), PastaDoPerfil(destino, perfil));
            motor.Log("info", $"{perfil} mudou de pasta: {Path.GetFileName(origem)} → {Path.GetFileName(destino)}");
            return true;
        }
        catch (Exception e)
        {
            motor.Log("aviso", $"{perfil} não mudou de pasta: {e.Message}");
            return false;
        }
    }

    /// <summary>A chave dos cookies (os_crypt) do "Local State" da pasta, ou null se ainda não existe.</summary>
    private static JsonNode? ChaveDe(string raiz)
    {
        try
        {
            var arq = Path.Combine(raiz, Subpasta, "Local State");
            if (!File.Exists(arq)) return null;
            using var f = new FileStream(arq, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            var os = JsonNode.Parse(f)?["os_crypt"];
            return os?["encrypted_key"] == null ? null : os.DeepClone();
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Grava a chave numa pasta cujo navegador está fechado (o resto o navegador preenche).</summary>
    private static void GravarChave(string raiz, JsonNode chave)
    {
        var dir = Path.Combine(raiz, Subpasta);
        Directory.CreateDirectory(dir);
        var arq = Path.Combine(dir, "Local State");
        JsonObject estado;
        try
        {
            estado = File.Exists(arq) ? JsonNode.Parse(File.ReadAllText(arq))?.AsObject() ?? new() : new();
        }
        catch
        {
            estado = new();
        }
        estado["os_crypt"] = chave.DeepClone();
        File.WriteAllText(arq, estado.ToJsonString());
    }
}
