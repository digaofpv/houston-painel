// Ponte entre o agente e o Voicemeeter, pela API remota oficial (VoicemeeterRemote64.dll).
// Compilada pelo instalar.js com o csc que ja vem no Windows. Fala por linhas de texto:
//   entrada (stdin):  set Strip[0].Gain -12.5 | niveis 1 | niveis 0 | estado | sair
//   saida  (stdout):  uma linha JSON por mensagem ({"t":"vm",...} estado, {"t":"lv",...} niveis)
// So aceita uma lista fechada de parametros: ganho, mudo, solo e roteamento.
// Uso: ponte.exe "<pasta do Voicemeeter>"
using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

static class Ponte
{
    const string DLL = "VoicemeeterRemote64.dll";
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool SetDllDirectory(string pasta);
    [DllImport(DLL)] static extern int VBVMR_Login();
    [DllImport(DLL)] static extern int VBVMR_Logout();
    [DllImport(DLL)] static extern int VBVMR_GetVoicemeeterType(out int tipo);
    [DllImport(DLL)] static extern int VBVMR_GetVoicemeeterVersion(out int versao);
    [DllImport(DLL)] static extern int VBVMR_IsParametersDirty();
    [DllImport(DLL, CharSet = CharSet.Ansi)] static extern int VBVMR_GetParameterFloat(string nome, out float valor);
    [DllImport(DLL, CharSet = CharSet.Ansi)] static extern int VBVMR_GetParameterStringA(string nome, StringBuilder texto);
    [DllImport(DLL, CharSet = CharSet.Ansi)] static extern int VBVMR_SetParameterFloat(string nome, float valor);
    [DllImport(DLL)] static extern int VBVMR_GetLevel(int tipo, int canal, out float valor);

    static readonly object trava = new object();
    static readonly CultureInfo inv = CultureInfo.InvariantCulture;
    static readonly Regex permitido = new Regex(@"^(Strip|Bus)\[(\d)\]\.(Gain|Mute|Solo|A[1-5]|B[1-3])$");
    static volatile bool niveis = false, forcar = true, sair = false;
    static int tipo = 0, fisicas = 0, virtuais = 0, saidas = 0;

    static void Escrever(string linha) { lock (Console.Out) { Console.Out.WriteLine(linha); Console.Out.Flush(); } }
    static string J(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s ?? "") { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c < 32) sb.Append(' '); else sb.Append(c); }
        return sb.Append('"').ToString();
    }
    static float F(string n) { float v; return VBVMR_GetParameterFloat(n, out v) == 0 ? v : 0f; }
    static string S(string n) { var sb = new StringBuilder(1024); return VBVMR_GetParameterStringA(n, sb) == 0 ? sb.ToString() : ""; }
    static string N(float v) { return v.ToString("0.##", inv); }

    static bool Detectar()
    {
        int t;
        if (VBVMR_GetVoicemeeterType(out t) != 0 || t < 1 || t > 3) return false;
        tipo = t;
        fisicas = t == 3 ? 5 : t == 2 ? 3 : 2; virtuais = t == 3 ? 3 : t == 2 ? 2 : 1; saidas = t == 3 ? 8 : t == 2 ? 5 : 2;
        return true;
    }

    static void Estado()
    {
        int ver; VBVMR_GetVoicemeeterVersion(out ver);
        var sb = new StringBuilder("{\"t\":\"vm\",\"ok\":true,\"tipo\":" + tipo + ",\"versao\":\"" + ((ver >> 24) & 255) + "." + ((ver >> 16) & 255) + "." + ((ver >> 8) & 255) + "." + (ver & 255) + "\",\"strips\":[");
        for (int i = 0; i < fisicas + virtuais; i++)
        {
            string p = "Strip[" + i + "].";
            if (i > 0) sb.Append(',');
            sb.Append("{\"g\":" + N(F(p + "Gain")) + ",\"m\":" + (F(p + "Mute") > 0.5f ? 1 : 0) + ",\"s\":" + (F(p + "Solo") > 0.5f ? 1 : 0) +
                ",\"v\":" + (i >= fisicas ? 1 : 0) + ",\"n\":" + J(S(p + "Label")) + ",\"d\":" + J(i < fisicas ? S(p + "device.name") : "") + "}");
        }
        sb.Append("],\"buses\":[");
        for (int i = 0; i < saidas; i++)
        {
            string p = "Bus[" + i + "].";
            if (i > 0) sb.Append(',');
            sb.Append("{\"g\":" + N(F(p + "Gain")) + ",\"m\":" + (F(p + "Mute") > 0.5f ? 1 : 0) + ",\"n\":" + J(S(p + "Label")) + ",\"d\":" + J(S(p + "device.name")) + "}");
        }
        Escrever(sb.Append("]}").ToString());
    }

    // nivel de 0 a 1, onde 0 = -60 dB ou menos e 1 = 0 dB
    static string Pico(int tipoNivel, int de, int quantos)
    {
        float max = 0f, v;
        for (int c = de; c < de + quantos; c++) if (VBVMR_GetLevel(tipoNivel, c, out v) == 0 && v > max) max = v;
        if (max <= 0.001f) return "0";
        double db = 20.0 * Math.Log10(max), n = (db + 60.0) / 60.0;
        return (n < 0 ? 0 : n > 1 ? 1 : n).ToString("0.###", inv);
    }
    static void Niveis()
    {
        var sb = new StringBuilder("{\"t\":\"lv\",\"s\":[");
        for (int i = 0; i < fisicas + virtuais; i++)
        {
            if (i > 0) sb.Append(',');
            sb.Append(i < fisicas ? Pico(2, i * 2, 2) : Pico(2, fisicas * 2 + (i - fisicas) * 8, 8));
        }
        sb.Append("],\"b\":[");
        for (int i = 0; i < saidas; i++) { if (i > 0) sb.Append(','); sb.Append(Pico(3, i * 8, 8)); }
        Escrever(sb.Append("]}").ToString());
    }

    static void Comando(string linha)
    {
        string[] p = linha.Trim().Split(' ');
        if (p.Length == 0) return;
        if (p[0] == "sair") { sair = true; return; }
        if (p[0] == "estado") { forcar = true; return; }
        if (p[0] == "niveis" && p.Length > 1) { niveis = p[1] == "1"; return; }
        if (p[0] == "set" && p.Length == 3)
        {
            Match m = permitido.Match(p[1]);
            float v;
            if (!m.Success || !float.TryParse(p[2], NumberStyles.Float, inv, out v) || float.IsNaN(v)) return;
            int indice = int.Parse(m.Groups[2].Value);
            if (indice >= (m.Groups[1].Value == "Strip" ? fisicas + virtuais : saidas)) return;
            if (m.Groups[3].Value == "Gain") v = v < -60f ? -60f : v > 12f ? 12f : v; else v = v > 0.5f ? 1f : 0f;
            lock (trava) { VBVMR_SetParameterFloat(p[1], v); }
        }
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length > 0) SetDllDirectory(args[0]);
        int r;
        try { r = VBVMR_Login(); }
        catch (Exception e) { Escrever("{\"t\":\"erro\",\"m\":" + J("biblioteca do Voicemeeter nao encontrada: " + e.Message) + "}"); return 2; }
        if (r < 0) { Escrever("{\"t\":\"erro\",\"m\":\"login recusado (" + r + ")\"}"); return 3; }

        var leitor = new Thread(delegate ()
        {
            string linha;
            try { while ((linha = Console.In.ReadLine()) != null) Comando(linha); } catch { }
            sair = true;   // o agente fechou: a ponte sai junto
        });
        leitor.IsBackground = true; leitor.Start();

        bool ligado = false, avisou = false; int n = 0;
        while (!sair)
        {
            Thread.Sleep(50); n++;
            lock (trava)
            {
                if (!ligado)
                {
                    if (n % 30 != 1) continue;
                    if (Detectar()) { ligado = true; avisou = false; forcar = true; Thread.Sleep(150); for (int k = 0; k < 4; k++) VBVMR_IsParametersDirty(); }
                    else { if (!avisou) { avisou = true; Escrever("{\"t\":\"vm\",\"ok\":false}"); } continue; }
                }
                int sujo = VBVMR_IsParametersDirty();
                if (sujo < 0) { ligado = false; continue; }
                if (sujo == 1 || forcar) { forcar = false; Estado(); }
                if (niveis && n % 2 == 0) Niveis();
            }
        }
        try { VBVMR_Logout(); } catch { }
        return 0;
    }
}
