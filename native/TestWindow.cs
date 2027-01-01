// A small window for testing JARVIS's hands. It writes what happens to it into the file it was given.
using System;
using System.IO;
using System.Text;
using System.Windows.Forms;

static class TestWindow
{
    [STAThread]
    static void Main(string[] args)
    {
        var form = new Form { Text = "JARVIS test window", Width = 420, Height = 320 };
        var log = new Action<string>(line => File.AppendAllText(args[0], line + "\n", new UTF8Encoding(false, false)));
        var text = new TextBox { Top = 10, Left = 10, Width = 360, Height = 80, Multiline = true, AccessibleName = "Notes" };
        var greet = new Button { Top = 100, Left = 10, Width = 120, Text = "Say hello" };
        var asks = new Button { Top = 100, Left = 140, Width = 120, Text = "Ask me" };
        var twin1 = new Button { Top = 140, Left = 10, Width = 120, Text = "Twin" };
        var twin2 = new Button { Top = 140, Left = 140, Width = 120, Text = "Twin" };
        var secret = new TextBox { Top = 180, Left = 10, Width = 200, UseSystemPasswordChar = true, AccessibleName = "Secret" };
        text.TextChanged += (sender, e) => log("text:" + text.Text.Replace("\r\n", "|"));
        greet.Click += (sender, e) => log("hello");
        asks.Click += (sender, e) => MessageBox.Show(form, "Really?", "Question");
        secret.TextChanged += (sender, e) => log("secret typed");
        form.FormClosed += (sender, e) => log("closed");
        form.Controls.AddRange(new Control[] { text, greet, asks, twin1, twin2, secret });
        form.KeyPreview = true;
        form.KeyDown += (sender, e) => log("keys:" + e.KeyData);
        form.Shown += (sender, e) => log("ready");
        Application.Run(form);
    }
}
