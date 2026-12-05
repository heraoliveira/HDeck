# Amostrador da bancada (Windows). A cada $Passo segundos escreve uma linha JSON com todos os processos
# do HDeck (a árvore que nasce no processo principal do Electron: interface, motor .NET e WebView2):
# CPU acumulada (ms), memória (conjunto de trabalho e conjunto de trabalho privado, como o Gerenciador
# de Tarefas), uso da GPU por mecanismo (3D, VideoDecode...) e memória de vídeo dedicada e compartilhada,
# lidos dos contadores de desempenho do Windows ("GPU Engine" e "GPU Process Memory"). A rede é a do PC
# inteiro (o Windows não separa por processo sem ETW): serve só de referência.
param([int]$Raiz, [int]$Passo = 5)
$ErrorActionPreference = 'SilentlyContinue'
$contadores = @(
  '\GPU Engine(*)\Utilization Percentage',
  '\GPU Process Memory(*)\Dedicated Usage',
  '\GPU Process Memory(*)\Shared Usage',
  '\Network Interface(*)\Bytes Total/sec'
)
while ($true) {
  $inicio = Get-Date
  $todos = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, KernelModeTime, UserModeTime, WorkingSetSize
  if (-not ($todos | Where-Object { $_.ProcessId -eq $Raiz })) { break }
  $filhos = @{}
  foreach ($p in $todos) {
    if (-not $filhos.ContainsKey([int]$p.ParentProcessId)) { $filhos[[int]$p.ParentProcessId] = New-Object System.Collections.ArrayList }
    [void]$filhos[[int]$p.ParentProcessId].Add($p)
  }
  $nossos = @{}
  $fila = New-Object System.Collections.Queue
  $fila.Enqueue($Raiz)
  while ($fila.Count -gt 0) {
    $id = $fila.Dequeue()
    if ($filhos.ContainsKey($id)) {
      foreach ($f in $filhos[$id]) { if (-not $nossos.ContainsKey([int]$f.ProcessId)) { $nossos[[int]$f.ProcessId] = $f; $fila.Enqueue([int]$f.ProcessId) } }
    }
  }
  $nossos[$Raiz] = $todos | Where-Object { $_.ProcessId -eq $Raiz } | Select-Object -First 1
  $priv = @{}
  Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, WorkingSetPrivate | ForEach-Object {
    if ($nossos.ContainsKey([int]$_.IDProcess)) { $priv[[int]$_.IDProcess] = [double]$_.WorkingSetPrivate }
  }
  $gpu = @{}; $ded = @{}; $comp = @{}; $rede = 0.0
  $amostra = Get-Counter -Counter $contadores -MaxSamples 1
  foreach ($s in $amostra.CounterSamples) {
    if ($s.Path -like '*network interface*') { $rede += $s.CookedValue; continue }
    if ($s.InstanceName -match '^pid_(\d+)_') {
      $pid2 = [int]$matches[1]
      if (-not $nossos.ContainsKey($pid2)) { continue }
      if ($s.Path -like '*utilization percentage') {
        $tipo = if ($s.InstanceName -match 'engtype_(.+)$') { $matches[1].ToLower() } else { 'outro' }
        if (-not $gpu.ContainsKey($pid2)) { $gpu[$pid2] = @{} }
        $gpu[$pid2][$tipo] = [double]($gpu[$pid2][$tipo]) + $s.CookedValue
      } elseif ($s.Path -like '*dedicated usage') { $ded[$pid2] = [double]($ded[$pid2]) + $s.CookedValue }
      elseif ($s.Path -like '*shared usage') { $comp[$pid2] = [double]($comp[$pid2]) + $s.CookedValue }
    }
  }
  $lista = foreach ($id in $nossos.Keys) {
    $p = $nossos[$id]
    $cl = [string]$p.CommandLine
    $tipo = if ($cl -match '--type=([a-z-]+)') { $matches[1] } else { 'principal' }
    [pscustomobject]@{
      pid = $id
      nome = [string]$p.Name
      tipo = $tipo
      acel = ($cl -like '*-Aceleracao*')
      cpuMs = ([double]$p.KernelModeTime + [double]$p.UserModeTime) / 10000
      wsMb = [math]::Round([double]$p.WorkingSetSize / 1MB, 1)
      privMb = [math]::Round([double]$priv[$id] / 1MB, 1)
      gpu = $gpu[$id]
      vramMb = [math]::Round([double]$ded[$id] / 1MB, 1)
      compMb = [math]::Round([double]$comp[$id] / 1MB, 1)
    }
  }
  $linha = [pscustomobject]@{ t = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); redeBps = [math]::Round($rede); procs = @($lista) }
  [Console]::Out.WriteLine(($linha | ConvertTo-Json -Depth 5 -Compress))
  [Console]::Out.Flush()
  $resto = $Passo - ((Get-Date) - $inicio).TotalSeconds
  if ($resto -gt 0) { Start-Sleep -Milliseconds ([int]($resto * 1000)) }
}
