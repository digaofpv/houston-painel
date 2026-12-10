// Teclas de mídia do Windows para o Deck: tocar/pausar, faixa anterior e próxima, mudo e volume.
// Compilado pelo instalar.js com o csc que já vem no Windows.
//   midia.exe <play|anterior|proxima|mudo|volmenos|volmais>
//   midia.exe ver                 só lê o volume e o mudo da saída de som padrão (não aperta nada)
// Saída: UMA linha JSON.
// Lista fechada: só estas seis teclas, cada uma com o código fixo aqui dentro. São as mesmas teclas de mídia
// de um teclado: o Windows entrega ao tocador que estiver ativo e ao volume do sistema. Não recebe código de
// tecla, texto nem atalho de fora, e não digita nada em programa nenhum.
using System;
using System.Runtime.InteropServices;
using System.Text;

static class Midia
{
    [DllImport("user32")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }
    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int fluxo, int estado, out IntPtr lista);
        [PreserveSig] int GetDefaultAudioEndpoint(int fluxo, int papel, out IMMDevice dispositivo);
    }
    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, int contexto, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
    }
    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume
    {
        [PreserveSig] int RegisterControlChangeNotify(IntPtr p);
        [PreserveSig] int UnregisterControlChangeNotify(IntPtr p);
        [PreserveSig] int GetChannelCount(out uint n);
        [PreserveSig] int SetMasterVolumeLevel(float db, ref Guid ctx);
        [PreserveSig] int SetMasterVolumeLevelScalar(float v, ref Guid ctx);
        [PreserveSig] int GetMasterVolumeLevel(out float db);
        [PreserveSig] int GetMasterVolumeLevelScalar(out float v);
        [PreserveSig] int SetChannelVolumeLevel(uint canal, float db, ref Guid ctx);
        [PreserveSig] int SetChannelVolumeLevelScalar(uint canal, float v, ref Guid ctx);
        [PreserveSig] int GetChannelVolumeLevel(uint canal, out float db);
        [PreserveSig] int GetChannelVolumeLevelScalar(uint canal, out float v);
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mudo, ref Guid ctx);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mudo);
    }

    static readonly string[] NOMES = { "play", "anterior", "proxima", "mudo", "volmenos", "volmais" };
    static readonly byte[] TECLAS = { 0xB3, 0xB1, 0xB0, 0xAD, 0xAE, 0xAF };      // VK_MEDIA_PLAY_PAUSE, PREV, NEXT, VOLUME_MUTE, DOWN, UP

    static void Escrever(string linha) { Console.Out.WriteLine(linha); Console.Out.Flush(); }
    static string J(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s ?? "") { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c < 32) sb.Append(' '); else sb.Append(c); }
        return sb.Append('"').ToString();
    }

    // Lê o volume (0 a 100) e o mudo da saída padrão. Só leitura.
    static string Ver()
    {
        IMMDevice disp;
        var lista = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        if (lista.GetDefaultAudioEndpoint(0, 1, out disp) != 0 || disp == null) return "{\"ok\":false,\"erro\":\"Não achei a saída de som padrão.\"}";
        Guid iid = typeof(IAudioEndpointVolume).GUID; object o;
        if (disp.Activate(ref iid, 23, IntPtr.Zero, out o) != 0 || o == null) return "{\"ok\":false,\"erro\":\"A saída de som não respondeu.\"}";
        var vol = (IAudioEndpointVolume)o; float v; bool mudo;
        if (vol.GetMasterVolumeLevelScalar(out v) != 0 || vol.GetMute(out mudo) != 0) return "{\"ok\":false,\"erro\":\"Não consegui ler o volume.\"}";
        return "{\"ok\":true,\"volume\":" + (int)Math.Round(v * 100) + ",\"mudo\":" + (mudo ? "true" : "false") + "}";
    }

    [STAThread]
    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            if (args.Length == 1 && args[0] == "ver") { Escrever(Ver()); return 0; }
            int i = args.Length == 1 ? Array.IndexOf(NOMES, args[0]) : -1;
            if (i < 0) { Escrever("{\"ok\":false,\"erro\":\"uso: <play|anterior|proxima|mudo|volmenos|volmais> | ver\"}"); return 1; }
            keybd_event(TECLAS[i], 0, 1, UIntPtr.Zero);          // aperta (tecla estendida)
            keybd_event(TECLAS[i], 0, 3, UIntPtr.Zero);          // solta
            Escrever("{\"ok\":true,\"tecla\":" + J(NOMES[i]) + "}");
            return 0;
        }
        catch (Exception e) { Escrever("{\"ok\":false,\"erro\":" + J("Falhou: " + e.Message) + "}"); return 2; }
    }
}
