using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;

namespace HDeck.Motor;

/// <summary>
/// RN-020: aceleração por hardware por conta. No WebView2 a GPU é do navegador inteiro (não de uma
/// página), então existem dois navegadores, cada um na sua pasta:
/// - o padrão (a pasta de sempre), sem GPU: a página desenha pelo processador e não há processo de GPU;
/// - o acelerado (pasta irmã, "-Aceleracao"), com GPU, criado só quando alguma conta pede.
/// O perfil da conta (cookies, armazenamento, login) mora numa das duas pastas. Quando a dona troca a
/// opção, a pasta do perfil muda de lugar na próxima vez que a conta abre, desde que o perfil não tenha
/// sido aberto nesta execução (o navegador pode estar segurando os arquivos). Senão vale ao reiniciar.
/// Os cookies são cifrados com a chave do "Local State" de cada pasta: as duas pastas usam a mesma
/// chave, senão o perfil não muda de lugar (o login seria perdido).
/// </summary>
sealed class Ambientes
{
    private const string Subpasta = "EBWebView";
    private const string SemGpu = "--disable-gpu";

    private readonly Motor motor;
    private string pasta = "";
    private string pastaGpu = "";
    private string argumentos = "";
    private CoreWebView2Environment? padrao;
    private CoreWebView2Environment? gpu;
    private Task<CoreWebView2Environment>? criandoGpu;
    /// <summary>Perfis abertos nesta execução em cada navegador (não podem mudar de pasta agora).</summary>
    private readonly HashSet<string> usadosPadrao = new();
    private readonly HashSet<string> usadosGpu = new();
    /// <summary>Onde cada perfil aberto está (pop-ups e logins usam o mesmo navegador da conta).</summary>
    private readonly Dictionary<string, CoreWebView2Environment> ondeAberto = new();

    public Ambientes(Motor motor) => this.motor = motor;

    public CoreWebView2Environment Padrao => padrao ?? throw new InvalidOperationException("motor não iniciado");

    /// <summary>Os navegadores que existem agora (métricas, processos, saída).</summary>
    public IEnumerable<CoreWebView2Environment> Todos()
    {
        if (padrao != null) yield return padrao;
        if (gpu != null) yield return gpu;
    }

    public event Action<CoreWebView2Environment, CoreWebView2BrowserProcessExitedEventArgs>? NavegadorSaiu;

    public async Task<CoreWebView2Environment> Iniciar(string pastaContas, string args)
    {
        pasta = pastaContas;
        pastaGpu = pastaContas.TrimEnd('\\', '/') + "-Aceleracao";
        argumentos = args;
        // O padrão ainda não abriu: se só a pasta acelerada tem a chave dos cookies, ele passa a usar a mesma.
        if (ChaveDe(pasta) == null && ChaveDe(pastaGpu) is JsonNode chave) GravarChave(pasta, chave);
        padrao = await Criar(pasta, $"{args} {SemGpu}");
        return padrao;
    }

    private async Task<CoreWebView2Environment> Criar(string p, string args)
    {
        var op = new CoreWebView2EnvironmentOptions(args)
        {
            AreBrowserExtensionsEnabled = false,
            IsCustomCrashReportingEnabled = true,
            EnableTrackingPrevention = true,
        };
        var e = await CoreWebView2Environment.CreateAsync(null, p, op);
        e.BrowserProcessExited += (_, a) => NavegadorSaiu?.Invoke(e, a);
        return e;
    }

    private Task<CoreWebView2Environment> Gpu()
    {
        if (gpu != null) return Task.FromResult(gpu);
        return criandoGpu ??= CriarGpu();
    }

    private async Task<CoreWebView2Environment> CriarGpu()
    {
        try
        {
            // Mesma chave dos cookies nas duas pastas: só copia antes de o navegador acelerado abrir.
            if (ChaveDe(pastaGpu) == null && ChaveDe(pasta) is JsonNode chave) GravarChave(pastaGpu, chave);
            gpu = await Criar(pastaGpu, argumentos);
            return gpu;
        }
        finally
        {
            criandoGpu = null;
        }
    }

    private static string PastaDoPerfil(string raiz, string perfil) => Path.Combine(raiz, Subpasta, "WV2Profile_" + perfil);

    private bool Existe(bool comGpu, string perfil) => Directory.Exists(PastaDoPerfil(comGpu ? pastaGpu : pasta, perfil));

    /// <summary>
    /// O navegador em que a conta abre agora. Muda a pasta do perfil quando a escolha da dona mudou e
    /// isso é seguro; senão abre onde o perfil está. Devolve também se ficou com aceleração.
    /// </summary>
    public async Task<(CoreWebView2Environment env, bool comGpu)> ParaConta(string perfil, bool querGpu)
    {
        var comGpu = querGpu;
        if (!Existe(querGpu, perfil) && Existe(!querGpu, perfil) && !Mover(perfil, !querGpu, querGpu))
        {
            comGpu = !querGpu;
            motor.Log("aviso", $"a aceleração de {perfil} muda quando o HDeck reiniciar");
        }
        var env = comGpu ? await Gpu() : Padrao;
        Marcar(perfil, env, comGpu);
        return (env, comGpu);
    }

    /// <summary>Navegador de um perfil que não é de conta aberta agora (apagar sessão, login das lives).</summary>
    public async Task<CoreWebView2Environment> OndeEsta(string perfil)
    {
        if (ondeAberto.TryGetValue(perfil, out var aberto)) return aberto;
        var comGpu = Existe(true, perfil) && !Existe(false, perfil);
        var env = comGpu ? await Gpu() : Padrao;
        Marcar(perfil, env, comGpu);
        return env;
    }

    /// <summary>Pop-ups e janelas de login de um perfil abrem no navegador dele.</summary>
    public CoreWebView2Environment DoPerfil(string perfil) =>
        ondeAberto.TryGetValue(perfil, out var e) ? e : Padrao;

    private void Marcar(string perfil, CoreWebView2Environment env, bool comGpu)
    {
        ondeAberto[perfil] = env;
        (comGpu ? usadosGpu : usadosPadrao).Add(perfil);
    }

    private bool Mover(string perfil, bool deGpu, bool paraGpu)
    {
        if ((deGpu ? usadosGpu : usadosPadrao).Contains(perfil)) return false;
        var origem = deGpu ? pastaGpu : pasta;
        var destino = paraGpu ? pastaGpu : pasta;
        var chave = ChaveDe(origem);
        var chaveDestino = ChaveDe(destino);
        if (chave == null) return false;
        if (chaveDestino == null)
        {
            // Só dá para gravar a chave numa pasta cujo navegador ainda não abriu.
            if (paraGpu ? gpu != null : padrao != null) return false;
            GravarChave(destino, chave);
        }
        else if (chaveDestino.ToJsonString() != chave.ToJsonString())
        {
            motor.Log("aviso", $"{perfil} não mudou de pasta: as chaves dos cookies são diferentes");
            return false;
        }
        try
        {
            Directory.CreateDirectory(Path.Combine(destino, Subpasta));
            // Mesmo disco: mover é renomear (instantâneo e sem cópia parcial).
            Directory.Move(PastaDoPerfil(origem, perfil), PastaDoPerfil(destino, perfil));
            motor.Log("info", $"{perfil} passou para o navegador {(paraGpu ? "com" : "sem")} aceleração");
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
