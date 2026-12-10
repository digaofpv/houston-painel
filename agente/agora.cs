// O que está tocando agora no PC (Spotify, navegador, player): lê a sessão de mídia do Windows, a mesma que aparece no
// controle de volume do Windows. Só leitura: não toca, não pausa e não muda nada (os botões de mídia são o midia.exe).
// Compilado pelo instalar.js com o csc que já vem no Windows, referenciando os metadados que também já vêm nele
// (C:\Windows\System32\WinMetadata), sem o SDK.
//   agora.exe           fica rodando e escreve UMA linha JSON a cada mudança (e uma no começo); termina quando a entrada
//                       padrão fecha, ou seja, quando o agente sai ou deixa de precisar dele
//   agora.exe --uma     escreve uma linha e termina
// Linha: {"ok":true,"app":"<id do app no Windows>","titulo":"...","artista":"...","estado":"tocando|pausado|parado"}
//        ou {"ok":true,"app":""} quando nada está tocando nem pausado.
using System;
using System.Text;
using System.Threading;
using Windows.Foundation;
using Windows.Media.Control;

static class Agora
{
    const int MAX = 120;
    static void Escrever(string linha) { Console.Out.WriteLine(linha); Console.Out.Flush(); }
    static string J(string s)
    {
        s = s ?? ""; if (s.Length > MAX) s = s.Substring(0, MAX);
        var sb = new StringBuilder("\"");
        foreach (char c in s) { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c < 32) sb.Append(' '); else sb.Append(c); }
        return sb.Append('"').ToString();
    }
    // espera uma operação assíncrona do Windows sem a biblioteca do .NET que pede o Windows.winmd do SDK
    static T Esperar<T>(IAsyncOperation<T> op)
    {
        for (int i = 0; i < 300 && op.Status == AsyncStatus.Started; i++) Thread.Sleep(10);
        if (op.Status != AsyncStatus.Completed) throw new Exception("o Windows não respondeu (" + op.Status + ")");
        return op.GetResults();
    }
    static string Ler(GlobalSystemMediaTransportControlsSessionManager mgr)
    {
        var s = mgr.GetCurrentSession();
        if (s == null) return "{\"ok\":true,\"app\":\"\"}";
        var info = s.GetPlaybackInfo();
        string estado = "parado";
        if (info != null)
        {
            if (info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing) estado = "tocando";
            else if (info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused) estado = "pausado";
        }
        string titulo = "", artista = "";
        try { var p = Esperar(s.TryGetMediaPropertiesAsync()); if (p != null) { titulo = p.Title; artista = p.Artist; if (string.IsNullOrEmpty(artista)) artista = p.AlbumArtist; } }
        catch (Exception) { /* o app não informou: fica sem título */ }
        return "{\"ok\":true,\"app\":" + J(s.SourceAppUserModelId) + ",\"titulo\":" + J(titulo) + ",\"artista\":" + J(artista) + ",\"estado\":\"" + estado + "\"}";
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        bool uma = args.Length == 1 && args[0] == "--uma";
        if (args.Length > 0 && !uma) { Escrever("{\"ok\":false,\"erro\":\"uso: [--uma]\"}"); return 1; }
        GlobalSystemMediaTransportControlsSessionManager mgr;
        try { mgr = Esperar(GlobalSystemMediaTransportControlsSessionManager.RequestAsync()); }
        catch (Exception e) { Escrever("{\"ok\":false,\"erro\":" + J("Não consegui ler a mídia do Windows: " + e.Message) + "}"); return 2; }
        if (uma)
        {
            try { Escrever(Ler(mgr)); return 0; }
            catch (Exception e) { Escrever("{\"ok\":false,\"erro\":" + J("Falhou: " + e.Message) + "}"); return 2; }
        }
        // quem chamou fecha a entrada padrão para encerrar (e ela fecha sozinha se o agente cair)
        var vigia = new Thread(() => { try { while (Console.In.Read() >= 0) { } } catch (Exception) { } Environment.Exit(0); });
        vigia.IsBackground = true; vigia.Start();
        string antes = null; int falhas = 0;
        while (true)
        {
            string agora;
            try { agora = Ler(mgr); falhas = 0; }
            catch (Exception e) { agora = "{\"ok\":false,\"erro\":" + J("Falhou: " + e.Message) + "}"; if (++falhas >= 20) { Escrever(agora); return 2; } }
            if (agora != antes) { Escrever(agora); antes = agora; }
            Thread.Sleep(1500);
        }
    }
}
