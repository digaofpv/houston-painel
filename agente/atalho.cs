// Manda UM atalho de teclado, como se viesse do teclado, para as teclas de atalho do Deck.
// Compilado pelo instalar.js com o csc que ja vem no Windows.
//   atalho.exe <atalho> [--janela <resolve>]            manda; com --janela, so se a janela da frente for desse programa
//   atalho.exe <atalho> --so-ver                         so confere o atalho neste teclado e nao manda nada
// Saida: UMA linha JSON.
// O atalho vem da lista do Deck, que so o controle do PC edita, e e conferido de novo aqui contra uma lista fechada:
// ate tres modificadores (ctrl, shift, alt) e exatamente uma tecla: letra, numero, f1 a f12, uma tecla com nome
// (enter, esc, tab, espaco, backspace, delete, insert, home, end, pgup, pgdn, cima, baixo, esquerda, direita) ou um dos
// sinais , . ; / \ ' [ ] - = `  A mesma lista esta em atalho.js (o teste confere).
// Sem a tecla Windows, sem texto e sem sequencia: um aperto so, e solta. Nao abre programa nem troca de janela: quem
// traz a janela para a frente antes e o abrir-app.exe, a pedido do agente.
// A janela do Claude nunca recebe atalho: uma tecla do celular que mandasse Enter para ela responderia, pela rede da casa,
// a um pedido de permissao do Claude. Isso e de proposito e nao tem como ligar.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

static class Atalho
{
    [DllImport("user32")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32")] static extern uint MapVirtualKey(uint codigo, uint tipo);
    [DllImport("user32", CharSet = CharSet.Unicode)] static extern short VkKeyScanEx(char c, IntPtr layout);
    [DllImport("user32")] static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

    static readonly string[] MODS = { "ctrl", "shift", "alt" };
    static readonly byte[] MODS_VK = { 0x11, 0x10, 0x12 };                       // VK_CONTROL, VK_SHIFT, VK_MENU
    static readonly string[] NOMEADAS = { "enter", "esc", "tab", "espaco", "backspace", "delete", "insert", "home", "end", "pgup", "pgdn", "cima", "baixo", "esquerda", "direita" };
    static readonly byte[] NOMEADAS_VK = { 0x0D, 0x1B, 0x09, 0x20, 0x08, 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27 };
    // as de navegacao vao marcadas como "estendidas": sem isso o Windows as entrega como teclado numerico (visto em 08/12/2026)
    static readonly string[] ESTENDIDAS = { "delete", "insert", "home", "end", "pgup", "pgdn", "cima", "baixo", "esquerda", "direita" };
    const string SINAIS = ",.;/\\'[]-=`";
    // programas que --janela aceita: nome curto -> nome do processo, nome para o recado
    static readonly string[] JANELAS = { "resolve", "Resolve", "O DaVinci Resolve" };
    const string PROIBIDA = "claude";            // nome do processo da janela que nunca recebe atalho

    static readonly Stopwatch relogio = Stopwatch.StartNew();
    static void Escrever(string linha) { Console.Out.WriteLine(linha); Console.Out.Flush(); }
    static string J(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s ?? "") { if (c == '"' || c == '\\') sb.Append('\\').Append(c); else if (c < 32) sb.Append(' '); else sb.Append(c); }
        return sb.Append('"').ToString();
    }
    static int Erro(string motivo) { Escrever("{\"ok\":false,\"erro\":" + J(motivo) + "}"); return 1; }

    // Le o atalho na forma do agente ("ctrl+shift+s"): modificadores na ordem ctrl, shift, alt, sem repetir, e uma tecla no fim.
    // Devolve o erro, ou null. mods = quais modificadores; vk e estendida = a tecla.
    static string Ler(string txt, IntPtr layout, bool[] mods, out byte vk, out bool estendida)
    {
        vk = 0; estendida = false;
        if (string.IsNullOrEmpty(txt) || txt.Length > 40) return "Atalho vazio ou longo demais.";
        string tecla = txt; int de = 0;
        for (int i = 0; i < MODS.Length; i++)
        {
            string m = MODS[i] + "+";
            if (string.CompareOrdinal(txt, de, m, 0, m.Length) == 0) { mods[i] = true; de += m.Length; }
        }
        tecla = txt.Substring(de);
        if (tecla.Length == 0) return "Falta a tecla do atalho.";
        if (tecla.Length == 1)
        {
            char c = tecla[0];
            if (c >= 'a' && c <= 'z') { vk = (byte)(0x41 + (c - 'a')); return null; }
            if (c >= '0' && c <= '9') { vk = (byte)(0x30 + (c - '0')); return null; }
            if (SINAIS.IndexOf(c) < 0) return "Tecla fora da lista.";
            short r = VkKeyScanEx(c, layout);
            if (r == -1) return "Este teclado não tem a tecla " + c + ".";
            if ((r >> 8) != 0) return "Neste teclado o sinal " + c + " precisa de Shift ou AltGr: escolha outra tecla.";
            vk = (byte)(r & 0xFF); return null;
        }
        if (tecla[0] == 'f' && tecla.Length <= 3)
        {
            int n;
            if (int.TryParse(tecla.Substring(1), out n) && n >= 1 && n <= 12 && tecla == "f" + n) { vk = (byte)(0x70 + n - 1); return null; }
        }
        int k = Array.IndexOf(NOMEADAS, tecla);
        if (k < 0) return "Tecla fora da lista.";
        vk = NOMEADAS_VK[k]; estendida = Array.IndexOf(ESTENDIDAS, tecla) >= 0;
        return null;
    }

    static void Tecla(byte vk, bool estendida, bool solta)
    {
        keybd_event(vk, (byte)MapVirtualKey(vk, 0), (estendida ? 1u : 0u) | (solta ? 2u : 0u), UIntPtr.Zero);
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        const string USO = "uso: <atalho> [--janela <resolve>] | <atalho> --so-ver";
        try
        {
            bool soVer = args.Length == 2 && args[1] == "--so-ver";
            int j = -1;
            if (args.Length == 3 && args[1] == "--janela") { for (int i = 0; i < JANELAS.Length; i += 3) if (JANELAS[i] == args[2]) j = i; if (j < 0) return Erro(USO); }
            else if (args.Length != 1 && !soVer) return Erro(USO);

            IntPtr frente = GetForegroundWindow(); uint pid, thread = GetWindowThreadProcessId(frente, out pid);
            var mods = new bool[MODS.Length]; byte vk; bool estendida;
            string falha = Ler(args[0], GetKeyboardLayout(thread), mods, out vk, out estendida);
            if (falha != null) return Erro(falha);
            if (soVer) { Escrever("{\"ok\":true,\"atalho\":" + J(args[0]) + ",\"enviou\":false}"); return 0; }

            if (frente == IntPtr.Zero) return Erro("Não há janela na frente para receber o atalho.");
            string nome = "";
            try { nome = Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { nome = ""; }
            if (string.Equals(nome, PROIBIDA, StringComparison.OrdinalIgnoreCase))
            {
                Escrever("{\"ok\":false,\"naFrente\":false,\"erro\":" + J("A janela do Claude não recebe atalho do Deck: nada foi enviado.") + "}");
                return 2;
            }
            if (j >= 0)
            {
                if (!string.Equals(nome, JANELAS[j + 1], StringComparison.OrdinalIgnoreCase))
                {
                    Escrever("{\"ok\":false,\"naFrente\":false,\"erro\":" + J(JANELAS[j + 2] + " não está na frente: o atalho não foi enviado.") + "}");
                    return 2;
                }
            }
            for (int i = 0; i < MODS.Length; i++) if (mods[i]) Tecla(MODS_VK[i], false, false);
            Thread.Sleep(15);
            Tecla(vk, estendida, false);
            Thread.Sleep(25);
            Tecla(vk, estendida, true);
            Thread.Sleep(15);
            for (int i = MODS.Length - 1; i >= 0; i--) if (mods[i]) Tecla(MODS_VK[i], false, true);
            Escrever("{\"ok\":true,\"atalho\":" + J(args[0]) + ",\"enviou\":true" + (j >= 0 ? ",\"janela\":" + J(JANELAS[j]) : "") + ",\"ms\":" + relogio.ElapsedMilliseconds + "}");
            return 0;
        }
        catch (Exception e) { Escrever("{\"ok\":false,\"erro\":" + J("Falhou: " + e.Message) + "}"); return 2; }
    }
}
