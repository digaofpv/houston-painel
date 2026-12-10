// Icone do painel na bandeja do Windows. Compilado pelo instalar.js com o csc que ja vem no Windows.
// Uso: bandeja.exe <porta> <nome> <pid do agente>
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Net;
using System.Windows.Forms;

static class Bandeja
{
    [STAThread]
    static void Main(string[] a)
    {
        int porta = a.Length > 0 ? int.Parse(a[0]) : 4810;
        string nome = a.Length > 1 ? a[1] : "Houston";
        int pid = a.Length > 2 ? int.Parse(a[2]) : 0;
        string url = "http://127.0.0.1:" + porta;

        Application.EnableVisualStyles();
        Bitmap bmp = new Bitmap(32, 32);
        using (Graphics g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            g.FillEllipse(new SolidBrush(Color.FromArgb(241, 243, 247)), 2, 2, 28, 28);
            g.FillEllipse(new SolidBrush(Color.FromArgb(19, 28, 56)), 8, 8, 20, 18);
            g.DrawArc(new Pen(Color.White, 2.5f), 11, 10, 12, 10, 200, 70);
        }

        NotifyIcon ni = new NotifyIcon();
        ni.Icon = Icon.FromHandle(bmp.GetHicon());
        ni.Text = nome + " - painel do Claude Code";
        ni.Visible = true;

        ContextMenuStrip menu = new ContextMenuStrip();
        menu.Items.Add("Abrir controle", null, delegate { Process.Start(url + "/admin"); });
        menu.Items.Add("Ver painel no PC", null, delegate { Process.Start(url + "/"); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Sair", null, delegate
        {
            try
            {
                WebClient w = new WebClient();
                w.Headers["x-painel"] = "1";
                w.Headers["Content-Type"] = "application/json";
                w.UploadString(url + "/api/admin/sair", "{}");
            }
            catch { }
            ni.Visible = false;
            Application.Exit();
        });
        ni.ContextMenuStrip = menu;
        ni.MouseDoubleClick += delegate { Process.Start(url + "/admin"); };

        // fecha junto com o agente
        Timer t = new Timer();
        t.Interval = 3000;
        t.Tick += delegate
        {
            if (pid <= 0) return;
            try { if (Process.GetProcessById(pid).HasExited) throw new Exception(); }
            catch { ni.Visible = false; Application.Exit(); }
        };
        t.Start();
        Application.Run();
    }
}
