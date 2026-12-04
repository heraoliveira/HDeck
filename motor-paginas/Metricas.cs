using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;

namespace HDeck.Motor;

/// <summary>
/// RAM e CPU de todos os processos do HDeck (Electron, motor e WebView2), medidos do mesmo jeito que o
/// Gerenciador de Tarefas: memória = conjunto de trabalho privado; CPU = % do computador inteiro
/// (todos os núcleos somam 100%). Cada processo renderer do WebView2 é atribuído à conta dona dos
/// quadros dele (a página e os iframes).
/// </summary>
sealed class Metricas
{
    private readonly Dictionary<int, (TimeSpan cpu, long quando)> anteriores = new();
    /// <summary>Médias suavizadas por processo: o Windows apara e devolve memória o tempo todo, e o número cru pula.</summary>
    private readonly Dictionary<int, (double ram, double cpu)> medias = new();

    private (double ram, double cpu) Suavizar(int pid, double ram, double cpu)
    {
        var m = medias.TryGetValue(pid, out var a) ? (ram: a.ram * 0.7 + ram * 0.3, cpu: a.cpu * 0.5 + cpu * 0.5) : (ram, cpu);
        medias[pid] = m;
        return m;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Contadores
    {
        public uint cb;
        public uint PageFaultCount;
        public nuint PeakWorkingSetSize, WorkingSetSize, QuotaPeakPagedPoolUsage, QuotaPagedPoolUsage,
            QuotaPeakNonPagedPoolUsage, QuotaNonPagedPoolUsage, PagefileUsage, PeakPagefileUsage, PrivateUsage,
            PrivateWorkingSetSize;
        public ulong SharedCommitUsage;
    }

    [DllImport("psapi.dll", SetLastError = true)]
    private static extern bool GetProcessMemoryInfo(IntPtr processo, ref Contadores c, uint tamanho);

    private static double RamMb(Process p)
    {
        var c = new Contadores { cb = (uint)Marshal.SizeOf<Contadores>() };
        try
        {
            if (GetProcessMemoryInfo(p.Handle, ref c, c.cb)) return c.PrivateWorkingSetSize / 1048576.0;
        }
        catch
        {
            // sem acesso: cai no conjunto de trabalho
        }
        return p.WorkingSet64 / 1048576.0;
    }

    /// <summary>% do computador desde a última medição deste processo (0 na primeira).</summary>
    private double CpuPct(Process p)
    {
        var agora = Stopwatch.GetTimestamp();
        var cpu = p.TotalProcessorTime;
        var pct = 0.0;
        if (anteriores.TryGetValue(p.Id, out var antes))
        {
            var parede = (agora - antes.quando) / (double)Stopwatch.Frequency;
            if (parede > 0) pct = (cpu - antes.cpu).TotalSeconds / parede / Environment.ProcessorCount * 100;
        }
        anteriores[p.Id] = (cpu, agora);
        return Math.Max(0, Math.Round(pct, 1));
    }

    private JsonObject? Medir(int pid, string tipo)
    {
        try
        {
            using var p = Process.GetProcessById(pid);
            var (ram, cpu) = Suavizar(pid, RamMb(p), CpuPct(p));
            return new JsonObject { ["pid"] = pid, ["tipo"] = tipo, ["ramMb"] = Math.Round(ram, 1), ["cpuPct"] = Math.Round(cpu, 1) };
        }
        catch
        {
            anteriores.Remove(pid);
            medias.Remove(pid);
            return null;
        }
    }

    public async Task<JsonObject> Coletar(IEnumerable<CoreWebView2Environment> envs, IEnumerable<Pagina> paginas, IEnumerable<int> pidsElectron)
    {
        var processos = new JsonArray();
        var porConta = new JsonObject();
        var vistos = new HashSet<int>();
        void Somar(string conta, JsonObject m)
        {
            if (porConta[conta] is JsonObject s)
            {
                s["ramMb"] = Math.Round(s["ramMb"]!.GetValue<double>() + m["ramMb"]!.GetValue<double>(), 1);
                s["cpuPct"] = Math.Round(s["cpuPct"]!.GetValue<double>() + m["cpuPct"]!.GetValue<double>(), 1);
            }
            else
            {
                porConta[conta] = new JsonObject { ["ramMb"] = m["ramMb"]!.DeepClone(), ["cpuPct"] = m["cpuPct"]!.DeepClone() };
            }
        }
        var falhas = new JsonArray();
        foreach (var env in envs)
        {
            // Os ids de quadro só valem dentro de um navegador (RN-020: pode haver dois).
            var quadroDaConta = new Dictionary<uint, string>();
            foreach (var p in paginas)
            {
                try
                {
                    if (p.FrameId != 0 && p.Env == env) quadroDaConta[p.FrameId] = p.Id;
                }
                catch
                {
                    // página fechando agora: fica fora desta medição
                }
            }
            // Um navegador que saiu (ex.: o acelerado, quando a última conta dele desliga) não derruba a
            // medição dos outros: antes, a medição inteira falhava e as contas ficavam sem consumo no painel.
            IReadOnlyList<CoreWebView2ProcessExtendedInfo> infos;
            try
            {
                // Um navegador que não responde (ex.: saindo) também não segura a medição dos outros.
                infos = await env.GetProcessExtendedInfosAsync().WaitAsync(TimeSpan.FromSeconds(3));
            }
            catch (Exception e)
            {
                falhas.Add(e.Message);
                continue;
            }
            foreach (var info in infos)
            {
                var pid = info.ProcessInfo.ProcessId;
                if (!vistos.Add(pid)) continue;
                var m = Medir(pid, info.ProcessInfo.Kind.ToString());
                if (m == null) continue;
                string? dona = null;
                try
                {
                    foreach (var q in info.AssociatedFrameInfos)
                    {
                        var raiz = q;
                        while (raiz.ParentFrameInfo != null) raiz = raiz.ParentFrameInfo;
                        if (quadroDaConta.TryGetValue(raiz.FrameId, out var c))
                        {
                            dona = c;
                            if (q.ParentFrameInfo == null) m["principal"] = true;
                        }
                    }
                }
                catch (Exception e)
                {
                    // Quadro de uma página que acabou de fechar: o processo entra sem dona, a medição segue.
                    falhas.Add(e.Message);
                }
                if (dona != null)
                {
                    m["conta"] = dona;
                    Somar(dona, m);
                }
                processos.Add(m);
            }
        }
        foreach (var (pid, tipo) in pidsElectron.Select(p => (p, "Electron")).Append((Environment.ProcessId, "Motor")))
            if (vistos.Add(pid) && Medir(pid, tipo) is JsonObject m) processos.Add(m);
        // Processos que sumiram não guardam medição velha.
        foreach (var pid in anteriores.Keys.Where(k => !vistos.Contains(k)).ToList()) anteriores.Remove(pid);
        foreach (var pid in medias.Keys.Where(k => !vistos.Contains(k)).ToList()) medias.Remove(pid);
        return new JsonObject { ["processos"] = processos, ["porConta"] = porConta, ["nucleos"] = Environment.ProcessorCount, ["falhas"] = falhas };
    }
}
