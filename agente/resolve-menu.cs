// Comanda o DaVinci Resolve pelo menu Workspace, usando a acessibilidade do Windows (UI Automation).
// Le o estado de verdade (item marcado / habilitado) e so aciona o que falta. Nao manda tecla nenhuma,
// entao nao depende do foco do teclado nem do preset de atalhos do Resolve (os atalhos falham conforme o foco).
// Compilado pelo instalar.js com o csc que ja vem no Windows.
//   resolve-menu.exe estado [--voltar]
//   resolve-menu.exe definir <cleanfeed|dual|timeline> <on|off> [--voltar]
//   resolve-menu.exe alternar <cleanfeed|dual|timeline> [--voltar]      (le o estado e inverte: e o que uma tecla do Deck faz)
//   resolve-menu.exe marcar <Blue|Cyan|Green|Yellow|Red|Pink|Purple|Fuchsia>   (marcador no ponto atual, como a tecla M; o Resolve fica na frente)
//   resolve-menu.exe opcoes [--voltar]                                         (le Playback: proxy, cache e resolucao de reproducao)
//   resolve-menu.exe opcao <proxy|cache|res> <valor|alternar> [--voltar]       (escolhe um item; "alternar" troca entre os dois de uso comum)
// --voltar devolve a frente a janela que estava em uso. Saida: UMA linha JSON.
// Lista fechada: so toca em Workspace > Dual Screen (On, Full Screen Timeline), Workspace > Video Clean Feed, Mark > Add Marker > cor
// e Playback > Proxy Handling / Render Cache / Timeline Playback Resolution (nunca em Delete Render Cache).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

static class ResolveMenu
{
    // nomes como aparecem no Resolve em ingles
    const string M_WORKSPACE = "Workspace", M_DUAL = "Dual Screen", I_DUAL_ON = "On", I_TIMELINE = "Full Screen Timeline", M_FEED = "Video Clean Feed", I_NONE = "None";
    const string M_MARK = "Mark", M_ADD = "Add Marker";
    static readonly string[] CORES = { "Blue", "Cyan", "Green", "Yellow", "Red", "Pink", "Purple", "Fuchsia" };
    const string SEM_MARCADOR = "Nesta página o Resolve não cria marcador.";
    // Playback: tres submenus de escolha unica. Cada linha: grupo, submenu, e os pares valor (como o agente chama) + item (como esta no menu).
    // Os dois primeiros valores de cada grupo sao os do "alternar": se o atual e o primeiro vai para o segundo, senao vai para o primeiro
    // (proxies <-> originais, cache none <-> smart, resolucao full <-> half; do terceiro valor volta-se sempre para o primeiro).
    const string M_PLAYBACK = "Playback";
    static readonly string[][] OPCOES = {
        new[] { "proxy", "Proxy Handling", "proxies", "Prefer Proxies", "originais", "Prefer Camera Originals", "off", "Disable All Proxies" },
        new[] { "cache", "Render Cache", "none", "None", "smart", "Smart", "user", "User" },
        new[] { "res", "Timeline Playback Resolution", "full", "Full", "half", "Half", "quarter", "Quarter" } };
    static string[] Opcao(string grupo) { foreach (string[] o in OPCOES) if (o[0] == grupo) return o; return null; }
    static bool ValorDe(string[] o, string valor) { for (int i = 2; i < o.Length; i += 2) if (o[i] == valor) return true; return false; }

    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32")] static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32")] static extern bool AttachThreadInput(uint a, uint b, bool liga);
    [DllImport("kernel32")] static extern uint GetCurrentThreadId();
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }

    class Item { public string nome; public bool livre, ligado; }
    class Estado { public bool dual, timeline, timelineLivre; public string feed = ""; public List<Item> monitores = new List<Item>(); }

    static readonly TreeWalker W = TreeWalker.RawViewWalker;
    static readonly Stopwatch relogio = Stopwatch.StartNew();
    static Estado atual = null;

    static string J(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s ?? "") { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c < 32) sb.Append(' '); else sb.Append(c); }
        return sb.Append('"').ToString();
    }
    static string B(bool v) { return v ? "true" : "false"; }
    static void Escrever(string linha) { Console.Out.WriteLine(linha); Console.Out.Flush(); }
    static int Erro(bool aberto, string motivo) { Escrever("{\"ok\":false,\"aberto\":" + B(aberto) + ",\"erro\":" + J(motivo) + "}"); return 2; }
    static string Titulo(IntPtr h) { var s = new StringBuilder(300); GetWindowText(h, s, 300); return s.ToString(); }

    /* ---------- janelas ---------- */
    // Resto de processo: depois de uma queda o Windows pode manter o Resolve.exe na lista, sem nenhuma thread, ate o PC reiniciar
    // (visto em 09/12/2026). Nao e um programa rodando e nao conta. Se nao der para saber, conta.
    static bool Vivo(Process p) { try { return p.Threads.Count > 0; } catch (Exception) { return true; } }
    // Acha a janela principal do Resolve. aberto = ha processo; motivo = por que nao da para usar agora.
    static IntPtr Principal(out bool aberto, out string motivo)
    {
        var pids = new HashSet<uint>();
        foreach (Process p in Process.GetProcessesByName("Resolve")) if (Vivo(p)) pids.Add((uint)p.Id);
        aberto = pids.Count > 0; motivo = "";
        if (!aberto) { motivo = "O Resolve está fechado."; return IntPtr.Zero; }
        IntPtr melhor = IntPtr.Zero; long area = -1; bool gerenciador = false;
        EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (!pids.Contains(pid) || !IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
            string t = Titulo(h);
            if (t == "Project Manager") gerenciador = true;
            if (t.IndexOf("DaVinci Resolve", StringComparison.OrdinalIgnoreCase) < 0) return true;
            RECT r; GetWindowRect(h, out r); long a = (long)(r.R - r.L) * (r.B - r.T);
            if (a > area) { area = a; melhor = h; }
            return true;
        }, IntPtr.Zero);
        if (melhor == IntPtr.Zero) motivo = gerenciador ? "O Resolve está no gerenciador de projetos: abra um projeto." : "O Resolve ainda não mostrou a janela principal.";
        else if (!IsWindowEnabled(melhor)) { motivo = "O Resolve está com uma janela de diálogo aberta."; return IntPtr.Zero; }
        return melhor;
    }
    static bool Frente(IntPtr h)
    {
        if (GetForegroundWindow() == h) return true;
        if (IsIconic(h)) ShowWindow(h, 9);
        SetForegroundWindow(h); Thread.Sleep(150);
        if (GetForegroundWindow() == h) return true;
        uint pid, eu = GetCurrentThreadId(), tFg = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        bool ligou = tFg != 0 && tFg != eu && AttachThreadInput(eu, tFg, true);
        BringWindowToTop(h); SetForegroundWindow(h);
        if (ligou) AttachThreadInput(eu, tFg, false);
        Thread.Sleep(200);
        return GetForegroundWindow() == h;
    }

    /* ---------- menu, pela acessibilidade ---------- */
    static List<AutomationElement> Filhos(AutomationElement e)
    {
        var l = new List<AutomationElement>();
        AutomationElement c = W.GetFirstChild(e);
        while (c != null && l.Count < 200) { l.Add(c); c = W.GetNextSibling(c); }
        return l;
    }
    static AutomationElement Achar(List<AutomationElement> l, ControlType tipo, string nome)
    {
        foreach (AutomationElement e in l)
        {
            try { if (e.Current.ControlType == tipo && (nome == null || e.Current.Name == nome)) return e; }
            catch (ElementNotAvailableException) { /* sumiu no meio da leitura */ }
        }
        return null;
    }
    static AutomationElement Workspace(IntPtr h)
    {
        AutomationElement barra = Achar(Filhos(AutomationElement.FromHandle(h)), ControlType.MenuBar, null);
        return barra == null ? null : Achar(Filhos(barra), ControlType.MenuItem, M_WORKSPACE);
    }
    // Abre um item de menu e devolve os itens do submenu (espera ele aparecer, ate 2 s).
    static List<AutomationElement> Abrir(AutomationElement item)
    {
        object p;
        if (!item.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) return null;
        ((ExpandCollapsePattern)p).Expand();
        for (int k = 0; k < 50; k++)
        {
            Thread.Sleep(40);
            AutomationElement menu = Achar(Filhos(item), ControlType.Menu, null);
            if (menu == null) continue;
            List<AutomationElement> f = Filhos(menu);
            if (f.Count > 0) return f;
        }
        return null;
    }
    static void Fechar(AutomationElement item)
    {
        try { object p; if (item != null && item.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) ((ExpandCollapsePattern)p).Collapse(); }
        catch { /* o menu ja fechou sozinho */ }
    }
    static bool Marcado(AutomationElement e)
    {
        object p;
        return e.TryGetCurrentPattern(TogglePattern.Pattern, out p) && ((TogglePattern)p).Current.ToggleState == ToggleState.On;
    }

    static Estado Ler(IntPtr h)
    {
        AutomationElement ws = Workspace(h);
        if (ws == null) throw new Exception("Não achei o menu Workspace (o Resolve está em outro idioma?).");
        var e = new Estado();
        List<AutomationElement> itens = Abrir(ws);
        try
        {
            if (itens == null) throw new Exception("O menu Workspace não abriu.");
            AutomationElement dual = Achar(itens, ControlType.MenuItem, M_DUAL), feed = Achar(itens, ControlType.MenuItem, M_FEED);
            if (dual == null || feed == null) throw new Exception("Não achei Dual Screen ou Video Clean Feed no menu Workspace.");
            List<AutomationElement> d = Abrir(dual);
            if (d == null) throw new Exception("O submenu Dual Screen não abriu.");
            foreach (AutomationElement i in d)
            {
                if (i.Current.ControlType != ControlType.MenuItem) continue;
                if (i.Current.Name == I_DUAL_ON) e.dual = Marcado(i);
                else if (i.Current.Name == I_TIMELINE) { e.timeline = Marcado(i); e.timelineLivre = i.Current.IsEnabled; }
            }
            Fechar(dual); Thread.Sleep(70);
            List<AutomationElement> f = Abrir(feed);
            if (f == null) throw new Exception("O submenu Video Clean Feed não abriu.");
            foreach (AutomationElement i in f)
            {
                if (i.Current.ControlType != ControlType.MenuItem || i.Current.Name == I_NONE) continue;
                var m = new Item(); m.nome = i.Current.Name; m.livre = i.Current.IsEnabled; m.ligado = Marcado(i);
                e.monitores.Add(m);
                if (m.ligado) e.feed = m.nome;
            }
            Fechar(feed);
        }
        finally { Thread.Sleep(60); Fechar(ws); Thread.Sleep(120); }
        return e;
    }

    // Abre Workspace > submenu e aciona um item (item nulo = o primeiro monitor livre do Clean Feed).
    // Devolve "" se acionou, ou o motivo de nao ter acionado.
    static string Acionar(IntPtr h, string submenu, string item)
    {
        AutomationElement ws = Workspace(h);
        if (ws == null) return "Não achei o menu Workspace.";
        bool acionou = false;
        List<AutomationElement> itens = Abrir(ws);
        try
        {
            if (itens == null) return "O menu Workspace não abriu.";
            AutomationElement sub = Achar(itens, ControlType.MenuItem, submenu);
            if (sub == null) return "Não achei " + submenu + " no menu Workspace.";
            List<AutomationElement> f = Abrir(sub);
            if (f == null) return "O submenu " + submenu + " não abriu.";
            AutomationElement alvo = null;
            foreach (AutomationElement i in f)
            {
                if (i.Current.ControlType != ControlType.MenuItem) continue;
                if (item != null ? i.Current.Name == item : (i.Current.Name != I_NONE && i.Current.IsEnabled)) { alvo = i; break; }
            }
            if (alvo == null) return item != null ? "Não achei o item " + item + "." : "Nenhum monitor livre para o Clean Feed nesta página.";
            if (!alvo.Current.IsEnabled) return "O item " + alvo.Current.Name + " está desabilitado agora.";
            object p;
            if (!alvo.TryGetCurrentPattern(InvokePattern.Pattern, out p)) return "O item " + alvo.Current.Name + " não aceita ser acionado.";
            ((InvokePattern)p).Invoke(); acionou = true;
            return "";
        }
        finally { Thread.Sleep(acionou ? 300 : 60); Fechar(ws); Thread.Sleep(150); }
    }
    // Aciona e confere lendo o menu de novo. O Dual Screen refaz a interface, por isso a espera maior.
    static string Trocar(IntPtr h, string submenu, string item, Func<Estado, bool> certo)
    {
        string r = Acionar(h, submenu, item);
        if (r != "") return r;
        string ultimo = "";
        for (int k = 0; k < 6; k++)
        {
            Thread.Sleep(k > 0 ? 900 : item == I_DUAL_ON ? 1800 : 500);
            try { atual = Ler(h); if (certo(atual)) return ""; ultimo = ""; }
            catch (Exception x) { ultimo = x.Message; }
        }
        return "Acionei " + submenu + ", mas o estado não mudou." + (ultimo != "" ? " " + ultimo : "");
    }

    /* ---------- marcador: Mark > Add Marker > cor ---------- */
    // Uma busca por nivel, pelo nome. Medido no Resolve 21.1.1: com a timeline tocando cada ida ao Resolve custa um quadro;
    // ler item por item (como o Ler acima faz) levava 3 s, assim sao 0,8 s. Os itens so existem depois de abrir o menu.
    static AutomationElement Um(AutomationElement pai, TreeScope escopo, Condition c, int tentativas)
    {
        for (int k = 0; k < tentativas; k++)
        {
            try { AutomationElement e = pai.FindFirst(escopo, c); if (e != null) return e; }
            catch (ElementNotAvailableException) { /* o menu ainda esta montando */ }
            if (k + 1 < tentativas) Thread.Sleep(20);
        }
        return null;
    }
    static Condition Nome(string n) { return new PropertyCondition(AutomationElement.NameProperty, n); }
    // Devolve "" se acionou, ou o motivo. Quem chama ja trouxe o Resolve para a frente (atras de outra janela o item nao marca).
    // O marcador entra onde o Resolve poria com a tecla M: timeline, clipe selecionado ou clipe do visor, conforme a pagina e o foco.
    static string Marcar(IntPtr h, string cor)
    {
        AutomationElement barra = Um(AutomationElement.FromHandle(h), TreeScope.Children, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuBar), 1);
        AutomationElement mark = barra == null ? null : Um(barra, TreeScope.Children, Nome(M_MARK), 1);
        if (mark == null) return "Não achei o menu Mark (o Resolve está em outro idioma?).";
        object p; bool acionou = false;
        if (!mark.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) return "O menu Mark não abriu.";
        var topo = (ExpandCollapsePattern)p;
        topo.Expand();
        try
        {
            AutomationElement add = Um(mark, TreeScope.Descendants, Nome(M_ADD), 100);
            if (add == null) return "O menu Mark não abriu.";
            if (!add.Current.IsEnabled || !add.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) return SEM_MARCADOR;
            ((ExpandCollapsePattern)p).Expand();
            AutomationElement alvo = Um(add, TreeScope.Descendants, Nome(cor), 60);      // Fusion e Deliver: o submenu nao tem as cores
            if (alvo == null || !alvo.Current.IsEnabled) return SEM_MARCADOR;
            if (!alvo.TryGetCurrentPattern(InvokePattern.Pattern, out p)) return "O item " + cor + " não aceita ser acionado.";
            ((InvokePattern)p).Invoke(); acionou = true;
            return "";
        }
        finally { Thread.Sleep(acionou ? 300 : 60); try { topo.Collapse(); } catch { /* o menu ja fechou sozinho */ } Thread.Sleep(150); }
    }

    /* ---------- Playback: Proxy Handling, Render Cache e Timeline Playback Resolution ---------- */
    // Abre Playback > submenu do grupo, uma vez. Uma busca por nivel, pelo nome, como no marcador: com a timeline tocando cada ida ao
    // Resolve custa um quadro, entao cada passada faz o minimo.
    //   querer = null e soVer = null: so le; atualOp = o valor marcado ("" se nenhum item conhecido esta marcado).
    //   querer = um valor ou "alternar": le, decide o alvo (alvoOp) e, se for diferente do atual, aciona o item (o menu fecha sozinho).
    //   soVer = um valor: so confere se aquele item esta marcado (atualOp = soVer ou "").
    static string Playback(IntPtr h, string[] o, string querer, string soVer, out string atualOp, out string alvoOp, out bool acionou)
    {
        atualOp = ""; alvoOp = ""; acionou = false;
        AutomationElement barra = Um(AutomationElement.FromHandle(h), TreeScope.Children, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuBar), 1);
        AutomationElement play = barra == null ? null : Um(barra, TreeScope.Children, Nome(M_PLAYBACK), 1);
        if (play == null) return "Não achei o menu Playback (o Resolve está em outro idioma?).";
        object p;
        if (!play.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) return "O menu Playback não abriu.";
        var topo = (ExpandCollapsePattern)p;
        topo.Expand();
        try
        {
            AutomationElement sub = Um(play, TreeScope.Descendants, Nome(o[1]), 100);
            if (sub == null) return "O menu Playback não abriu.";
            if (!sub.Current.IsEnabled || !sub.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) return "Nesta página o Resolve não troca " + o[1] + ".";      // medido: Render Cache so em Edit e Color
            ((ExpandCollapsePattern)p).Expand();
            var itens = new Dictionary<string, AutomationElement>();
            bool primeiro = true;
            for (int i = 2; i < o.Length; i += 2)
            {
                if (soVer != null && o[i] != soVer) continue;
                AutomationElement it = Um(sub, TreeScope.Descendants, Nome(o[i + 1]), primeiro ? 60 : 3);
                primeiro = false;
                if (it == null) return "O submenu " + o[1] + " não abriu.";
                itens[o[i]] = it;
                if (Marcado(it)) { atualOp = o[i]; if (querer != null) break; }      // ja sei o atual: o alvo, se faltar, eu busco abaixo
            }
            if (querer == null) return "";
            alvoOp = querer == "alternar" ? (atualOp == o[2] ? o[4] : o[2]) : querer;
            if (alvoOp == atualOp) return "";
            AutomationElement alvo;
            if (!itens.TryGetValue(alvoOp, out alvo))
            {
                string nomeItem = null;
                for (int i = 2; i < o.Length; i += 2) if (o[i] == alvoOp) nomeItem = o[i + 1];
                alvo = nomeItem == null ? null : Um(sub, TreeScope.Descendants, Nome(nomeItem), 3);
            }
            if (alvo == null) return "Não achei o item pedido em " + o[1] + ".";
            if (!alvo.Current.IsEnabled) return "O item " + alvo.Current.Name + " está desabilitado agora.";
            if (!alvo.TryGetCurrentPattern(InvokePattern.Pattern, out p)) return "O item " + alvo.Current.Name + " não aceita ser acionado.";
            ((InvokePattern)p).Invoke(); acionou = true;
            return "";
        }
        finally { Thread.Sleep(acionou ? 250 : 60); try { topo.Collapse(); } catch { /* o menu ja fechou sozinho */ } Thread.Sleep(120); }
    }
    // Escolhe um valor num grupo (ou alterna) e confere lendo o menu de novo. Devolve "" se ficou como pedido.
    static string Escolher(IntPtr h, string[] o, string valor, out string antesOp, out string depoisOp, out bool mudou)
    {
        bool acionou, nada; string alvo, lido, sem;
        depoisOp = ""; mudou = false;
        string r = Playback(h, o, valor, null, out antesOp, out alvo, out acionou);
        if (r != "") return r;
        depoisOp = antesOp;
        if (!acionou) return "";
        string ultimo = "";
        for (int k = 0; k < 5; k++)
        {
            Thread.Sleep(k > 0 ? 500 : 100);
            ultimo = Playback(h, o, null, alvo, out lido, out sem, out nada);
            if (ultimo == "" && lido == alvo) { depoisOp = alvo; mudou = true; return ""; }
        }
        return "Acionei " + o[1] + ", mas a escolha não mudou." + (ultimo != "" ? " " + ultimo : "");
    }

    static string Json(Estado e, List<string> mudou)
    {
        var sb = new StringBuilder("{\"ok\":true,\"aberto\":true,\"dual\":" + B(e.dual) + ",\"timeline\":" + B(e.timeline) + ",\"timelineLivre\":" + B(e.timelineLivre) + ",\"cleanFeed\":" + J(e.feed) + ",\"monitores\":[");
        for (int i = 0; i < e.monitores.Count; i++) sb.Append(i > 0 ? "," : "").Append("{\"nome\":" + J(e.monitores[i].nome) + ",\"livre\":" + B(e.monitores[i].livre) + ",\"ligado\":" + B(e.monitores[i].ligado) + "}");
        sb.Append("],\"mudou\":[");
        for (int i = 0; i < mudou.Count; i++) sb.Append(i > 0 ? "," : "").Append(J(mudou[i]));
        return sb.Append("],\"ms\":" + relogio.ElapsedMilliseconds + "}").ToString();
    }

    static string Definir(IntPtr h, string alvo, bool on, List<string> mudou)
    {
        string r = "";
        if (alvo == "cleanfeed")
        {
            if (on && atual.feed == "")
            {
                if (atual.dual) { r = Trocar(h, M_DUAL, I_DUAL_ON, s => !s.dual); if (r == "") mudou.Add("dual=off"); }   // com o Dual Screen ligado o Clean Feed fica desabilitado
                if (r == "") { r = Trocar(h, M_FEED, null, s => s.feed != ""); if (r == "") mudou.Add("cleanfeed=on"); }
            }
            else if (!on && atual.feed != "") { r = Trocar(h, M_FEED, I_NONE, s => s.feed == ""); if (r == "") mudou.Add("cleanfeed=off"); }
        }
        else if (alvo == "dual")
        {
            if (on && !atual.dual)
            {
                if (atual.feed != "") { r = Trocar(h, M_FEED, I_NONE, s => s.feed == ""); if (r == "") mudou.Add("cleanfeed=off"); }
                if (r == "") { r = Trocar(h, M_DUAL, I_DUAL_ON, s => s.dual); if (r == "") mudou.Add("dual=on"); }
            }
            else if (!on && atual.dual) { r = Trocar(h, M_DUAL, I_DUAL_ON, s => !s.dual); if (r == "") mudou.Add("dual=off"); }
        }
        else if (alvo == "timeline")
        {
            if (on && !atual.timeline)
            {
                if (!atual.dual)      // timeline cheia so existe com o Dual Screen ligado
                {
                    if (atual.feed != "") { r = Trocar(h, M_FEED, I_NONE, s => s.feed == ""); if (r == "") mudou.Add("cleanfeed=off"); }
                    if (r == "") { r = Trocar(h, M_DUAL, I_DUAL_ON, s => s.dual); if (r == "") mudou.Add("dual=on"); }
                }
                if (r == "") { r = Trocar(h, M_DUAL, I_TIMELINE, s => s.timeline); if (r == "") mudou.Add("timeline=on"); }
            }
            else if (!on && atual.timeline) { r = Trocar(h, M_DUAL, I_TIMELINE, s => !s.timeline); if (r == "") mudou.Add("timeline=off"); }
        }
        return r;
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        // se o Resolve travar no meio (render pesado, por exemplo), o helper desiste em vez de ficar preso
        var vigia = new Thread(delegate () { Thread.Sleep(25000); Escrever("{\"ok\":false,\"aberto\":true,\"erro\":\"O Resolve não respondeu a tempo.\"}"); Environment.Exit(9); });
        vigia.IsBackground = true; vigia.Start();

        bool estado = args.Length >= 1 && args[0] == "estado";
        bool definir = args.Length >= 3 && args[0] == "definir" && (args[1] == "cleanfeed" || args[1] == "dual" || args[1] == "timeline") && (args[2] == "on" || args[2] == "off");
        bool alternar = args.Length >= 2 && args[0] == "alternar" && (args[1] == "cleanfeed" || args[1] == "dual" || args[1] == "timeline");
        bool marcar = args.Length >= 2 && args[0] == "marcar" && Array.IndexOf(CORES, args[1]) >= 0;
        bool opcoes = args.Length >= 1 && args[0] == "opcoes";
        string[] grupo = args.Length >= 3 && args[0] == "opcao" ? Opcao(args[1]) : null;
        bool opcao = grupo != null && (args[2] == "alternar" || ValorDe(grupo, args[2]));
        if (!estado && !definir && !alternar && !marcar && !opcoes && !opcao) { Escrever("{\"ok\":false,\"erro\":\"uso: estado | definir <cleanfeed|dual|timeline> <on|off> | alternar <cleanfeed|dual|timeline> [--voltar] | marcar <cor> | opcoes | opcao <proxy|cache|res> <valor|alternar>\"}"); return 1; }
        bool voltar = Array.IndexOf(args, "--voltar") >= 0;

        bool aberto; string motivo;
        IntPtr h = Principal(out aberto, out motivo);
        if (!aberto && (estado || opcoes)) { Escrever("{\"ok\":true,\"aberto\":false}"); return 0; }
        if (h == IntPtr.Zero) return Erro(aberto, motivo);
        IntPtr antes = GetForegroundWindow();
        if (!Frente(h)) return Erro(true, "Não consegui trazer o Resolve para a frente.");
        if (marcar)
        {
            if (antes != h) Thread.Sleep(300);      // medido: recem-trazido para a frente, o Resolve so aceita o marcador depois de um instante
            string m;
            try { m = Marcar(h, args[1]); } catch (Exception x) { m = x.Message; }
            if (voltar && antes != IntPtr.Zero && antes != h && IsWindow(antes)) Frente(antes);
            if (m != "") return Erro(true, m);
            Escrever("{\"ok\":true,\"aberto\":true,\"marcou\":" + J(args[1]) + ",\"ms\":" + relogio.ElapsedMilliseconds + "}");
            return 0;
        }
        if (opcoes || opcao)
        {
            string m = ""; var sb = new StringBuilder("{\"ok\":true,\"aberto\":true");
            try
            {
                if (opcao)
                {
                    string a, d; bool mudou;
                    m = Escolher(h, grupo, args[2], out a, out d, out mudou);
                    sb.Append(",\"grupo\":" + J(grupo[0]) + ",\"valor\":" + J(d) + ",\"antes\":" + J(a) + ",\"mudou\":" + B(mudou));
                }
                else foreach (string[] o in OPCOES)
                {
                    string a; bool nada;
                    { string sem; m = Playback(h, o, null, null, out a, out sem, out nada); }
                    if (m != "") break;
                    sb.Append(",\"" + o[0] + "\":" + J(a));
                }
            }
            catch (Exception x) { m = x.Message; }
            if (voltar && antes != IntPtr.Zero && antes != h && IsWindow(antes)) Frente(antes);
            if (m != "") return Erro(true, m);
            Escrever(sb.Append(",\"ms\":" + relogio.ElapsedMilliseconds + "}").ToString());
            return 0;
        }
        int saida = 0;
        try
        {
            atual = Ler(h);
            var mudou = new List<string>();
            bool ligar = definir ? args[2] == "on" : alternar && !(args[1] == "cleanfeed" ? atual.feed != "" : args[1] == "dual" ? atual.dual : atual.timeline);
            string r = definir || alternar ? Definir(h, args[1], ligar, mudou) : "";
            if (r != "") { Escrever("{\"ok\":false,\"aberto\":true,\"erro\":" + J(r) + ",\"estado\":" + Json(atual, mudou) + "}"); saida = 3; }
            else Escrever(Json(atual, mudou));
        }
        catch (Exception x) { saida = Erro(true, x.Message); }
        if (voltar && antes != IntPtr.Zero && antes != h && IsWindow(antes)) Frente(antes);
        return saida;
    }
}
