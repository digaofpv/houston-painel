// Abre um app ou, se ele ja estiver aberto, traz a janela dele para a frente.
// Para as teclas de acesso rapido do Deck. Compilado pelo instalar.js com o csc que ja vem no Windows.
//   abrir-app.exe <resolve|claude> [--so-ver]
//   abrir-app.exe --caminho <C:\...\programa.exe> [--so-ver]     programa escolhido no controle do PC (Deck editavel)
//   abrir-app.exe --rodando <caminho> [<caminho>...]              so olha os processos: quais destes estao rodando
//   abrir-app.exe --listar                                        programas com janela aberta agora (para escolher no controle)
//   abrir-app.exe --abrir <pasta|arquivo> <C:\...> [--so-ver]     abre uma pasta no Explorer, ou um arquivo no programa padrao dele (como um duplo clique)
// --so-ver so informa (rodando, com janela, na frente) e nao mexe em nada. Saida: UMA linha JSON.
// Resolve e Claude tem caminho e identificador fixos aqui dentro. O caminho de --caminho vem da lista do Deck,
// que so o controle do PC edita, e e conferido de novo aqui: .exe que existe, em disco local, sem ".." e sem
// caminho de rede. Nunca recebe argumento para o programa nem comando, e nao manda tecla nenhuma.
// A pasta e o arquivo de --abrir vem da mesma lista e passam pela mesma conferencia; arquivo que roda comando ao abrir
// (programa, script, instalador, atalho) e recusado pela extensao.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class AbrirApp
{
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32")] static extern IntPtr GetLastActivePopup(IntPtr h);
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32")] static extern bool AttachThreadInput(uint a, uint b, bool liga);
    [DllImport("kernel32")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32", SetLastError = true)] static extern IntPtr OpenProcess(uint acesso, bool herda, uint pid);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr h, uint f, StringBuilder s, ref int n);
    [DllImport("user32")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("dwmapi")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int tam);

    class App
    {
        public string id, nome, processo;
        public string exe;            // programa comum: caminho completo do .exe
        public string loja;           // app da loja: identificador do menu Iniciar (a pasta dele muda a cada atualizacao)
        public string[] titulos;      // comeco do titulo das janelas que valem, em ordem de preferencia; null = qualquer titulo
        public bool reabrir;          // pode ser chamado de novo com o processo vivo (app que fica escondido na bandeja)
        public bool livre;            // programa escolhido no controle: o processo vale pelo caminho completo, nao so pelo nome
        public int espera;            // segundos esperando a janela aparecer depois de abrir
    }
    static readonly App[] APPS = {
        new App { id = "resolve", nome = "DaVinci Resolve", processo = "Resolve",
                  exe = @"C:\Program Files\Blackmagic Design\DaVinci Resolve\Resolve.exe",
                  titulos = new[] { "DaVinci Resolve", "Project Manager" }, reabrir = false, espera = 60 },
        new App { id = "claude", nome = "Claude", processo = "claude",
                  loja = "Claude_pzs8sxrjxfjjc!Claude",
                  titulos = null, reabrir = true, espera = 30 }
    };

    static readonly Stopwatch relogio = Stopwatch.StartNew();
    static int chamadas = 0;          // quantas vezes o programa foi chamado nesta execucao

    static string J(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s ?? "") { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c < 32) sb.Append(' '); else sb.Append(c); }
        return sb.Append('"').ToString();
    }
    static string B(bool v) { return v ? "true" : "false"; }
    static void Escrever(string linha) { Console.Out.WriteLine(linha); Console.Out.Flush(); }
    static string Titulo(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, 300); return s.ToString(); }

    // Caminho completo do programa de um processo; null se o Windows nao deixar ver.
    static string Caminho(uint pid)
    {
        IntPtr h = OpenProcess(0x1000, false, pid);              // PROCESS_QUERY_LIMITED_INFORMATION
        if (h == IntPtr.Zero) return null;
        try { var s = new StringBuilder(1024); int n = s.Capacity; return QueryFullProcessImageName(h, 0, s, ref n) ? s.ToString(0, n) : null; }
        finally { CloseHandle(h); }
    }
    static bool Igual(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    // Resto de processo: depois de uma queda o Windows pode manter o Resolve.exe na lista, sem nenhuma thread, ate o PC reiniciar
    // (visto em 09/12/2026). Nao e um programa rodando e nao conta. Se nao der para saber, conta.
    static bool Vivo(Process p) { try { return p.Threads.Count > 0; } catch (Exception) { return true; } }
    static HashSet<uint> Pids(App a)
    {
        var pids = new HashSet<uint>();
        foreach (Process p in Process.GetProcessesByName(a.processo))
        {
            if (!Vivo(p)) continue;
            uint pid = (uint)p.Id;
            if (!a.livre || Igual(Caminho(pid), a.exe)) pids.Add(pid);
        }
        return pids;
    }
    static bool Escondida(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }      // DWMWA_CLOAKED
    static bool Ferramenta(IntPtr h) { return (GetWindowLong(h, -20) & 0x80) != 0; }                               // WS_EX_TOOLWINDOW

    // Confere um caminho vindo da lista do Deck. Devolve o erro, ou null se serve.
    static string Conferir(string p, out string limpo)
    {
        limpo = null;
        if (string.IsNullOrEmpty(p) || p.Length > 259) return "Caminho vazio ou longo demais.";
        if (p.Length < 8 || !char.IsLetter(p[0]) || p[1] != ':' || p[2] != '\\') return "O caminho precisa começar pela letra do disco (C:\\...).";
        if (p.IndexOfAny(new[] { '/', '*', '?', '"', '<', '>', '|' }) >= 0 || p.IndexOf(':', 2) >= 0) return "O caminho tem um caractere que não pode.";
        foreach (char c in p) if (c < 32) return "O caminho tem um caractere que não pode.";
        if (!p.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return "Só programa (.exe).";
        string cheio;
        try { cheio = Path.GetFullPath(p); } catch (Exception) { return "Caminho inválido."; }
        if (!Igual(cheio, p)) return "Escreva o caminho completo, sem atalhos como \"..\".";
        try { if (new DriveInfo(cheio.Substring(0, 3)).DriveType == DriveType.Network) return "Caminho de rede não vale: só programa em disco deste PC."; }
        catch (Exception) { return "Não achei o disco " + cheio.Substring(0, 2) + "."; }
        if (!File.Exists(cheio)) return "Não achei o programa em " + cheio;
        limpo = cheio; return null;
    }
    // Tipos de arquivo que "--abrir arquivo" recusa: programas, instaladores, scripts, atalhos e o que mais roda comando ao ser
    // aberto. Programa (.exe) tem a acao propria ("--caminho"). A mesma lista esta em apps.js (o teste confere).
    static readonly string[] BLOQUEADAS = { "exe", "com", "scr", "pif", "bat", "cmd", "ps1", "psm1", "psd1", "ps1xml", "vbs", "vbe", "vb", "js", "jse", "wsf", "wsh", "wsc", "hta", "msi", "msp", "mst", "msu", "msix", "msixbundle", "appx", "appxbundle", "appinstaller", "application", "appref-ms", "jar", "py", "pyw", "pyc", "sh", "dll", "ocx", "sys", "drv", "cpl", "msc", "reg", "inf", "ins", "isp", "lnk", "url", "scf", "website", "search-ms", "library-ms", "settingcontent-ms", "diagcab", "gadget", "chm", "hlp", "xbap", "job", "cab" };

    // Confere o caminho de uma pasta ou de um arquivo vindo da lista do Deck. Devolve o erro, ou null se serve.
    static string ConferirDestino(bool pasta, string p, out string limpo)
    {
        limpo = null;
        if (string.IsNullOrEmpty(p) || p.Length > 259) return "Caminho vazio ou longo demais.";
        if (p.Length < 3 || !char.IsLetter(p[0]) || p[1] != ':' || p[2] != '\\') return "O caminho precisa começar pela letra do disco (C:\\...).";
        if (p.IndexOfAny(new[] { '/', '*', '?', '"', '<', '>', '|' }) >= 0 || p.IndexOf(':', 2) >= 0) return "O caminho tem um caractere que não pode.";
        foreach (char c in p) if (c < 32) return "O caminho tem um caractere que não pode.";
        string cheio;
        try { cheio = Path.GetFullPath(p); } catch (Exception) { return "Caminho inválido."; }
        if (!Igual(cheio, p)) return "Escreva o caminho completo, sem atalhos como \"..\".";
        try { if (new DriveInfo(cheio.Substring(0, 3)).DriveType == DriveType.Network) return "Caminho de rede não vale: só o que está em disco deste PC."; }
        catch (Exception) { return "Não achei o disco " + cheio.Substring(0, 2) + "."; }
        if (pasta) { if (!Directory.Exists(cheio)) return File.Exists(cheio) ? "Isto é um arquivo: use a ação de abrir arquivo." : "Não achei a pasta " + cheio; }
        else
        {
            if (Directory.Exists(cheio)) return "Isto é uma pasta: use a ação de abrir pasta.";
            if (!File.Exists(cheio)) return "Não achei o arquivo " + cheio;
            string ext = Path.GetExtension(cheio).TrimStart('.').ToLowerInvariant();
            if (ext.Length == 0) return "Arquivo sem extensão: o Windows não sabe com que programa abrir.";
            if (ext == "exe") return "Para abrir um programa, use a ação \"Outro programa…\".";
            if (Array.IndexOf(BLOQUEADAS, ext) >= 0) return "Arquivo ." + ext + " roda comandos ao abrir e não entra no Deck.";
        }
        limpo = cheio; return null;
    }
    // Janelas de programa visiveis agora: sem dono, com titulo, fora as de ferramenta e as escondidas.
    static HashSet<IntPtr> Visiveis()
    {
        var l = new HashSet<IntPtr>();
        EnumWindows(delegate (IntPtr h, IntPtr x)
        {
            if (IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero && Titulo(h).Length > 0 && !Ferramenta(h) && !Escondida(h)) l.Add(h);
            return true;
        }, IntPtr.Zero);
        return l;
    }
    // Janela do Explorer que ja mostra esta pasta; zero se nao ha. (Com a pasta ja aberta o Explorer reaproveita a janela em vez
    // de abrir outra: visto em 10/12/2026.) Pergunta ao proprio Explorer, pelo caminho inteiro, e nao pelo titulo da janela.
    const char BARRA = (char)92;      // a barra invertida
    static IntPtr JanelaDaPasta(string pasta)
    {
        try
        {
            Type t = Type.GetTypeFromProgID("Shell.Application"); if (t == null) return IntPtr.Zero;
            dynamic shell = Activator.CreateInstance(t);
            foreach (dynamic w in shell.Windows())
            {
                try
                {
                    string p = w.Document.Folder.Self.Path as string;
                    if (p != null && Igual(p.TrimEnd(BARRA), pasta.TrimEnd(BARRA))) return new IntPtr((long)w.HWND);
                }
                catch (Exception) { }             // janela que nao e de pasta (ou fechando): passa
            }
        }
        catch (Exception) { }
        return IntPtr.Zero;
    }
    static bool FrenteDe(IntPtr h)
    {
        bool f = false;
        for (int i = 0; h != IntPtr.Zero && i < 4 && !f; i++)
        {
            uint pid; GetWindowThreadProcessId(h, out pid);
            f = Frente(h, new HashSet<uint> { pid });
            if (!f) Thread.Sleep(300);
        }
        return f;
    }
    // --abrir: a pasta abre no Explorer e o arquivo no programa padrao dele, como um duplo clique. Nunca vai argumento junto.
    // Pasta que ja esta aberta: a janela dela vem para a frente e nada e aberto. Nos outros casos espera ate 5 s por uma janela
    // nova e a traz para a frente; se a janela da frente mudou sem janela nova (o programa reaproveitou uma que ja existia), para
    // de esperar; se nada disso acontecer, responde "chamou".
    static int Destino(bool pasta, string caminho, bool soVer)
    {
        string tipo = pasta ? "pasta" : "arquivo", limpo, falha = ConferirDestino(pasta, caminho, out limpo);
        if (falha != null) { Escrever("{\"ok\":false,\"abrir\":" + J(tipo) + ",\"erro\":" + J(falha) + "}"); return 1; }
        if (soVer) { Escrever("{\"ok\":true,\"abrir\":" + J(tipo) + ",\"caminho\":" + J(limpo) + ",\"existe\":true}"); return 0; }
        if (pasta)
        {
            IntPtr ja = JanelaDaPasta(limpo);
            if (ja != IntPtr.Zero)
            {
                bool veio = FrenteDe(ja);
                Escrever("{\"ok\":true,\"abrir\":\"pasta\",\"caminho\":" + J(limpo) + ",\"acao\":\"frente\",\"titulo\":" + J(Titulo(ja)) + ",\"naFrente\":" + B(veio) + ",\"ms\":" + relogio.ElapsedMilliseconds + "}");
                return 0;
            }
        }
        var antes = Visiveis(); IntPtr frenteAntes = GetForegroundWindow(); int mudou = 0;
        try { Process.Start(new ProcessStartInfo(limpo) { UseShellExecute = true }); }
        catch (Exception e) { Escrever("{\"ok\":false,\"abrir\":" + J(tipo) + ",\"erro\":" + J("Não consegui abrir: " + e.Message) + "}"); return 2; }
        IntPtr nova = IntPtr.Zero;
        for (int i = 0; i < 20 && nova == IntPtr.Zero && mudou < 3; i++)
        {
            Thread.Sleep(250);
            foreach (IntPtr h in Visiveis()) if (!antes.Contains(h)) { nova = h; break; }
            IntPtr agora = GetForegroundWindow();
            mudou = agora != IntPtr.Zero && agora != frenteAntes ? mudou + 1 : 0;      // tres leituras seguidas: a frente mudou mesmo
        }
        bool f = nova != IntPtr.Zero ? FrenteDe(nova) : mudou >= 3;
        Escrever("{\"ok\":true,\"abrir\":" + J(tipo) + ",\"caminho\":" + J(limpo) + ",\"acao\":" + J(nova != IntPtr.Zero ? "abriu" : mudou >= 3 ? "frente" : "chamou") +
                 ",\"titulo\":" + J(nova == IntPtr.Zero ? "" : Titulo(nova)) + ",\"naFrente\":" + B(f) + ",\"ms\":" + relogio.ElapsedMilliseconds + "}");
        return 0;
    }
    static string NomeDe(string exe)
    {
        // a descrição do arquivo costuma ser o nome do programa; se for longa demais, vale o nome do produto
        try
        {
            FileVersionInfo v = FileVersionInfo.GetVersionInfo(exe);
            string d = (v.FileDescription ?? "").Trim(), p = (v.ProductName ?? "").Trim();
            if (d.Length > 0 && d.Length <= 30) return d;
            if (p.Length > 0 && p.Length <= 30) return p;
        }
        catch (Exception) { }
        return Path.GetFileNameWithoutExtension(exe);
    }
    static App Livre(string exe)
    {
        // reabrir: com o processo vivo e sem janela (programa na bandeja), chamar de novo e o que mostra a janela
        return new App { id = "programa", nome = NomeDe(exe), processo = Path.GetFileNameWithoutExtension(exe), exe = exe, titulos = null, reabrir = true, livre = true, espera = 15 };
    }

    // --rodando: para cada caminho, se ha um processo daquele programa. Nao olha janela nem mexe em nada.
    static int Rodando(string[] args)
    {
        var sb = new StringBuilder("{\"ok\":true,\"rodando\":[");
        for (int i = 1; i < args.Length && i <= 20; i++)
        {
            bool tem = false; string p = args[i];
            try
            {
                if (p.Length > 7 && p.Length < 260 && p.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && p.IndexOfAny(Path.GetInvalidPathChars()) < 0)
                    foreach (Process x in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(p))) if (Vivo(x) && Igual(Caminho((uint)x.Id), p)) { tem = true; break; }
            }
            catch (Exception) { tem = false; }
            sb.Append(i > 1 ? "," : "").Append(B(tem));
        }
        Escrever(sb.Append("]}").ToString());
        return 0;
    }

    // --listar: os programas com janela aberta agora, para o controle oferecer sem ninguem digitar caminho.
    // Ficam de fora: janelas escondidas e de ferramenta, a area de trabalho, apps da loja (a pasta deles muda a cada
    // atualizacao) e o que roda de dentro da pasta do Windows que nao e programa de usuario.
    static int Listar()
    {
        var vistos = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var itens = new List<KeyValuePair<string, string>>();
        uint eu = (uint)Process.GetCurrentProcess().Id;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero || Titulo(h).Length == 0 || Ferramenta(h) || Escondida(h)) return true;
            var cls = new StringBuilder(80); GetClassName(h, cls, 80); string c = cls.ToString();
            if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return true;
            uint pid; GetWindowThreadProcessId(h, out pid); if (pid == eu) return true;
            string p = Caminho(pid); string limpo;
            if (p == null || vistos.Contains(p) || Conferir(p, out limpo) != null) return true;
            if (p.IndexOf("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase) >= 0 || p.IndexOf("\\SystemApps\\", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            string arq = Path.GetFileName(p);
            if (Igual(arq, "ApplicationFrameHost.exe") || Igual(arq, "TextInputHost.exe") || Igual(arq, "ShellExperienceHost.exe") || Igual(arq, "SearchApp.exe")) return true;
            vistos.Add(p); itens.Add(new KeyValuePair<string, string>(NomeDe(p), p));
            return itens.Count < 40;
        }, IntPtr.Zero);
        itens.Sort(delegate (KeyValuePair<string, string> a, KeyValuePair<string, string> b) { return string.Compare(a.Key, b.Key, StringComparison.CurrentCultureIgnoreCase); });
        var sb = new StringBuilder("{\"ok\":true,\"programas\":[");
        for (int i = 0; i < itens.Count; i++) sb.Append(i > 0 ? "," : "").Append("{\"nome\":").Append(J(itens[i].Key)).Append(",\"caminho\":").Append(J(itens[i].Value)).Append("}");
        Escrever(sb.Append("]}").ToString());
        return 0;
    }
    // A janela do app: visivel, sem dono e com titulo. EnumWindows entrega da mais recente para a mais antiga.
    static IntPtr Janela(App a, HashSet<uint> pids)
    {
        if (pids.Count == 0) return IntPtr.Zero;
        IntPtr melhor = IntPtr.Zero; int nota = int.MaxValue;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (!pids.Contains(pid) || !IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
            string t = Titulo(h); if (t.Length == 0) return true;
            if (a.livre && (Ferramenta(h) || Escondida(h))) return true;
            int n = 0;
            if (a.titulos != null)
            {
                n = -1;
                for (int i = 0; i < a.titulos.Length; i++) if (t.StartsWith(a.titulos[i], StringComparison.OrdinalIgnoreCase)) { n = i; break; }
                if (n < 0) return true;
            }
            if (n < nota) { nota = n; melhor = h; }
            return true;
        }, IntPtr.Zero);
        return melhor;
    }
    // Alguma janela visivel do processo, com qualquer titulo (a tela de abertura do Resolve, por exemplo).
    static bool AlgumaJanela(HashSet<uint> pids)
    {
        bool tem = false;
        if (pids.Count == 0) return false;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (pids.Contains(pid) && IsWindowVisible(h)) { tem = true; return false; }
            return true;
        }, IntPtr.Zero);
        return tem;
    }
    static bool NaFrente(HashSet<uint> pids) { uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return pids.Contains(pid); }
    static bool Frente(IntPtr h, HashSet<uint> pids)
    {
        if (IsIconic(h)) ShowWindow(h, 9);                       // so restaura se estiver minimizada: nao desfaz o maximizado
        IntPtr alvo = GetLastActivePopup(h);                     // com um dialogo aberto, quem recebe a frente e o dialogo
        if (alvo == IntPtr.Zero || !IsWindowVisible(alvo)) alvo = h;
        if (GetForegroundWindow() == alvo) return true;
        SetForegroundWindow(alvo); Thread.Sleep(150);
        if (NaFrente(pids)) return true;
        // o Windows nao deixa um programa em segundo plano tomar a frente: liga a entrada a janela que esta na frente
        uint pid, eu = GetCurrentThreadId(), tFg = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        bool ligou = tFg != 0 && tFg != eu && AttachThreadInput(eu, tFg, true);
        BringWindowToTop(alvo); SetForegroundWindow(alvo);
        if (ligou) AttachThreadInput(eu, tFg, false);
        Thread.Sleep(200);
        return NaFrente(pids);
    }

    static string Lancar(App a)
    {
        try
        {
            string arg;
            if (a.loja != null) arg = "shell:AppsFolder\\" + a.loja;
            else { if (!File.Exists(a.exe)) return a.nome + " não está instalado em " + a.exe; arg = "\"" + a.exe + "\""; }
            // pelo Explorer, para o app nascer como se viesse do menu Iniciar e nao como filho do agente
            Process.Start(new ProcessStartInfo("explorer.exe", arg) { UseShellExecute = false });
            return null;
        }
        catch (Exception e) { return "Não consegui abrir " + a.nome + ": " + e.Message; }
    }

    static string Resposta(App a, bool ok, string acao, IntPtr h, bool naFrente, string erro)
    {
        return "{\"ok\":" + B(ok) + ",\"app\":" + J(a.id) + ",\"nome\":" + J(a.nome) + (a.livre ? ",\"caminho\":" + J(a.exe) : "") + ",\"acao\":" + J(acao) +
               ",\"titulo\":" + J(h == IntPtr.Zero ? "" : Titulo(h)) + ",\"naFrente\":" + B(naFrente) +
               (erro != null ? ",\"erro\":" + J(erro) : "") + ",\"chamadas\":" + chamadas + ",\"ms\":" + relogio.ElapsedMilliseconds + "}";
    }

    [STAThread]
    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        App a = null; bool soVer = false;
        const string USO = "{\"ok\":false,\"erro\":\"uso: <resolve|claude> [--so-ver] | --caminho <programa.exe> [--so-ver] | --rodando <programa.exe>... | --listar | --abrir <pasta|arquivo> <caminho> [--so-ver]\"}";
        try
        {
            if (args.Length == 1 && args[0] == "--listar") return Listar();
            if (args.Length >= 2 && args[0] == "--rodando") return Rodando(args);
            if (args.Length >= 1 && args[0] == "--abrir")
            {
                if (args.Length < 3 || args.Length > 4 || (args[1] != "pasta" && args[1] != "arquivo") || (args.Length == 4 && args[3] != "--so-ver")) { Escrever(USO); return 1; }
                return Destino(args[1] == "pasta", args[2], args.Length == 4);
            }
        }
        catch (Exception e) { Escrever("{\"ok\":false,\"erro\":" + J("Falhou: " + e.Message) + "}"); return 2; }
        if (args.Length >= 2 && args[0] == "--caminho")
        {
            if (args.Length > 3 || (args.Length == 3 && args[2] != "--so-ver")) { Escrever(USO); return 1; }
            string limpo, falha = Conferir(args[1], out limpo);
            if (falha != null) { Escrever("{\"ok\":false,\"app\":\"programa\",\"erro\":" + J(falha) + "}"); return 1; }
            a = Livre(limpo); soVer = args.Length == 3;
        }
        else foreach (string s in args)
        {
            if (s == "--so-ver") soVer = true;
            else if (a == null) { foreach (App x in APPS) if (x.id == s) a = x; if (a == null) { a = null; break; } }
            else { a = null; break; }
        }
        if (a == null) { Escrever(USO); return 1; }

        // rede de seguranca: nunca fica pendurado alem das esperas somadas (20 s do fechamento + ate 3 chamadas)
        var guarda = new Thread(delegate () { Thread.Sleep((20 + a.espera * 3 + 15) * 1000); Escrever("{\"ok\":false,\"app\":" + J(a.id) + ",\"erro\":\"Demorou demais.\"}"); Environment.Exit(3); });
        guarda.IsBackground = true; guarda.Start();

        try
        {
            var pids = Pids(a);
            IntPtr h = Janela(a, pids);
            if (soVer)
            {
                Escrever("{\"ok\":true,\"app\":" + J(a.id) + ",\"nome\":" + J(a.nome) + (a.livre ? ",\"caminho\":" + J(a.exe) : "") + ",\"rodando\":" + B(pids.Count > 0) + ",\"janela\":" + B(h != IntPtr.Zero) +
                         ",\"titulo\":" + J(h == IntPtr.Zero ? "" : Titulo(h)) + ",\"naFrente\":" + B(h != IntPtr.Zero && NaFrente(pids)) + "}");
                return 0;
            }
            if (h != IntPtr.Zero)
            {
                bool f = Frente(h, pids);
                Escrever(Resposta(a, f, "frente", h, f, f ? null : "O Windows não deixou trazer " + a.nome + " para a frente."));
                return f ? 0 : 2;
            }
            // Sem a janela do app. A cada meio segundo decide se chama o programa:
            //  - app que aceita ser chamado de novo (fica escondido na bandeja): chama uma vez;
            //  - nenhum processo: chama; se depois de chamado ele sumir sem mostrar janela, chama de novo (ate 3 vezes);
            //  - processo vivo com alguma janela que nao e a do app (tela de abertura): ja esta subindo, so espera;
            //  - processo vivo sem janela nenhuma (o Resolve terminando de fechar): espera ate 20 s ele sair;
            //    se nao sair, chama assim mesmo (o Resolve troca o processo velho por um novo).
            // Visto em 08/12/2026: chamar o Resolve 4 s depois de fechado nao abriu nada, por isso a espera e a nova tentativa.
            long inicio = relogio.ElapsedMilliseconds, limite = inicio + a.espera * 1000L, ultima = -1;
            while (relogio.ElapsedMilliseconds < limite)
            {
                long agora = relogio.ElapsedMilliseconds;
                bool chamar;
                if (a.reabrir) chamar = chamadas == 0;
                else if (pids.Count == 0) chamar = chamadas == 0 || (chamadas < 3 && agora - ultima > 8000);
                else if (!AlgumaJanela(pids)) chamar = chamadas == 0 && agora - inicio > 20000;
                else chamar = false;
                if (chamar)
                {
                    string falha = Lancar(a);
                    if (falha != null) { Escrever(Resposta(a, false, "nada", IntPtr.Zero, false, falha)); return 2; }
                    chamadas++; ultima = agora; limite = agora + a.espera * 1000L;
                }
                Thread.Sleep(500);
                pids = Pids(a); h = Janela(a, pids);
                if (h != IntPtr.Zero) break;
            }
            if (h == IntPtr.Zero && a.livre)
            {
                // nao da para saber mais: ha programa que abre por outro processo, demora ou fica so na bandeja
                Escrever("{\"ok\":true,\"app\":\"programa\",\"nome\":" + J(a.nome) + ",\"caminho\":" + J(a.exe) + ",\"acao\":\"chamou\",\"titulo\":\"\",\"naFrente\":false,\"rodando\":" + B(pids.Count > 0) +
                         ",\"chamadas\":" + chamadas + ",\"ms\":" + relogio.ElapsedMilliseconds + "}");
                return 0;
            }
            if (h == IntPtr.Zero) { Escrever(Resposta(a, false, "abrindo", IntPtr.Zero, false, a.nome + " foi chamado, mas a janela não apareceu em " + a.espera + " s.")); return 2; }
            bool veio = false;
            for (int i = 0; i < 6 && !veio; i++)                 // a janela acabou de nascer: insiste por uns 3 s
            {
                Thread.Sleep(400);
                pids = Pids(a); IntPtr h2 = Janela(a, pids); if (h2 != IntPtr.Zero) h = h2;
                veio = Frente(h, pids);
            }
            Escrever(Resposta(a, veio, "abriu", h, veio, veio ? null : a.nome + " abriu, mas o Windows não deixou trazer para a frente."));
            return veio ? 0 : 2;
        }
        catch (Exception e)
        {
            Escrever("{\"ok\":false,\"app\":" + J(a.id) + ",\"erro\":" + J("Falhou: " + e.Message) + "}");
            return 2;
        }
    }
}
