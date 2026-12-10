// Há quanto tempo ninguém mexe no teclado nem no mouse deste PC (GetLastInputInfo do Windows), para o painel escurecer
// com o PC parado. Só lê esse número: não vê teclas, posição do mouse nem janelas.
// Compilado pelo instalar.js com o csc que já vem no Windows.
//   ocioso.exe          fica rodando e escreve {"seg":N} a cada 5 s; termina quando a entrada padrão fecha
//   ocioso.exe --uma    escreve uma linha e termina
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Ocioso
{
    [StructLayout(LayoutKind.Sequential)]
    struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    [DllImport("user32")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
    [DllImport("kernel32")] static extern ulong GetTickCount64();

    static long Segundos()
    {
        var li = new LASTINPUTINFO(); li.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
        if (!GetLastInputInfo(ref li)) return -1;
        // dwTime é o contador de 32 bits do Windows: a diferença em 32 bits continua certa quando ele dá a volta (49 dias)
        uint agora = (uint)GetTickCount64();
        return (long)((agora - li.dwTime) / 1000);
    }
    static void Escrever(string l) { Console.Out.WriteLine(l); Console.Out.Flush(); }

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        bool uma = args.Length == 1 && args[0] == "--uma";
        if (args.Length > 0 && !uma) { Escrever("{\"ok\":false,\"erro\":\"uso: [--uma]\"}"); return 1; }
        if (uma) { long s = Segundos(); Escrever(s < 0 ? "{\"ok\":false,\"erro\":\"O Windows não informou.\"}" : "{\"ok\":true,\"seg\":" + s + "}"); return s < 0 ? 2 : 0; }
        var vigia = new Thread(() => { try { while (Console.In.Read() >= 0) { } } catch (Exception) { } Environment.Exit(0); });
        vigia.IsBackground = true; vigia.Start();
        while (true)
        {
            long s = Segundos();
            Escrever(s < 0 ? "{\"ok\":false,\"erro\":\"O Windows não informou.\"}" : "{\"ok\":true,\"seg\":" + s + "}");
            Thread.Sleep(5000);
        }
    }
}
