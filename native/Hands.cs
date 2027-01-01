// JARVIS's hands: the few things the app can only do by talking to Windows directly.
// It reads one JSON request per line, answers with one JSON line, and ends when JARVIS does.
// Every request was already approved in the app. Nothing here decides what is allowed.
// Written for the C# 5 compiler that comes with Windows, so that nothing extra is needed to build it.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Reflection;

[assembly: AssemblyTitle("JARVIS hands")]
[assembly: AssemblyProduct("JARVIS")]
[assembly: AssemblyCompany("Andrew Abusada")]

/// <summary>A problem with a code that the app turns into a sentence.</summary>
class Problem : Exception
{
    public Problem(string code) : base(code) { }
}

static class Hands
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
    static readonly BlockingCollection<Dictionary<string, object>> Work = new BlockingCollection<Dictionary<string, object>>();
    static readonly HashSet<string> Canceled = new HashSet<string>();
    static string running = "";
    static uint jarvis;
    static AutomationElement found;
    static string foundName = "";
    static int foundToken;

    static void Main(string[] args)
    {
        jarvis = args.Length > 0 ? uint.Parse(args[0]) : 0;
        SetProcessDPIAware();
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        // The Windows shell only answers threads of this kind.
        var worker = new Thread(() => Serve(output)) { IsBackground = true };
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
        string line;
        while ((line = input.ReadLine()) != null)
        {
            if (line.Length == 0) continue;
            var request = Json.Deserialize<Dictionary<string, object>>(line);
            if (Text(request, "do") == "cancel")
            {
                lock (Canceled) Canceled.Add(Text(request, "target"));
            }
            else Work.Add(request);
        }
    }

    static void Serve(StreamWriter output)
    {
        foreach (var request in Work.GetConsumingEnumerable())
        {
            running = Text(request, "id");
            var answer = new Dictionary<string, object>();
            try
            {
                Check();
                answer["result"] = Do(request);
            }
            catch (Problem problem) { answer["problem"] = problem.Message; }
            catch (Exception error)
            {
                answer["problem"] = "failed";
                answer["detail"] = error.GetType().Name + ": " + error.Message;
            }
            answer["id"] = running;
            output.WriteLine(Json.Serialize(answer));
            lock (Canceled) Canceled.Remove(running);
        }
    }

    static object Do(Dictionary<string, object> request)
    {
        var window = new IntPtr(Number(request, "window"));
        switch (Text(request, "do"))
        {
            case "apps": return Apps();
            case "windows": return Windows();
            case "open": Open(Text(request, "app")); return true;
            case "close": PostMessage(window, WM_CLOSE, IntPtr.Zero, IntPtr.Zero); return true;
            case "isOpen": return IsOpen(window);
            case "type": TypeText(window, Text(request, "text")); return true;
            case "press": Press(window, Strings(request, "keys")); return true;
            case "find": return Find(window, Text(request, "name"));
            case "click": Click(window, (int)Number(request, "token")); return true;
            case "media": Media(Text(request, "key"), (int)Number(request, "times")); return true;
            case "lock": LockWorkStation(); return true;
            default: throw new Problem("unknown");
        }
    }

    static void Check()
    {
        lock (Canceled) if (Canceled.Contains(running)) throw new Problem("canceled");
    }

    static string Text(Dictionary<string, object> from, string name)
    {
        object value;
        return from.TryGetValue(name, out value) && value != null ? value.ToString() : "";
    }

    static long Number(Dictionary<string, object> from, string name)
    {
        object value;
        return from.TryGetValue(name, out value) && value != null ? Convert.ToInt64(value) : 0;
    }

    static string[] Strings(Dictionary<string, object> from, string name)
    {
        object value;
        var list = from.TryGetValue(name, out value) ? value as System.Collections.IEnumerable : null;
        return list == null ? new string[0] : list.Cast<object>().Select(item => item.ToString()).ToArray();
    }

    // Apps -------------------------------------------------------------------------------------

    /// <summary>Everything in the Start menu, both ordinary programs and Microsoft Store apps.</summary>
    static object Apps()
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        var apps = new List<object>();
        foreach (dynamic item in shell.NameSpace("shell:AppsFolder").Items())
        {
            apps.Add(new { name = (string)item.Name, id = (string)item.Path });
        }
        return apps;
    }

    static void Open(string id)
    {
        LetNewWindowsComeForward();
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
        dynamic item = shell.NameSpace("shell:AppsFolder").ParseName(id);
        if (item == null) throw new Problem("no-app");
        item.InvokeVerb("open");
    }

    // Windows ----------------------------------------------------------------------------------

    /// <summary>The windows a person would say are open, front to back, without JARVIS's own.</summary>
    static List<object> Windows()
    {
        var windows = new List<object>();
        EnumWindows((window, unused) =>
        {
            uint process;
            GetWindowThreadProcessId(window, out process);
            if (process == jarvis || process == 0 || !IsWindowVisible(window)) return true;
            int cloaked;
            if (DwmGetWindowAttribute(window, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
            if ((GetWindowLong(window, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) != 0) return true;
            var title = Read(window, GetWindowText);
            var kind = Read(window, GetClassName);
            if (title == "" || kind == "Progman" || kind == "WorkerW" || kind == "Shell_TrayWnd") return true;
            string file = "", app = "";
            try
            {
                using (var owner = Process.GetProcessById((int)process))
                {
                    file = owner.ProcessName;
                    try { app = owner.MainModule.FileVersionInfo.FileDescription ?? ""; }
                    catch { /* Programs run as administrator do not say. */ }
                }
            }
            catch { return true; }
            // Store apps all run inside this program, so their title says more.
            if (file == "ApplicationFrameHost" || app.Trim() == "") app = file == "ApplicationFrameHost" ? title : file;
            windows.Add(new { handle = window.ToInt64(), app = app.Trim(), file, title, minimized = IsIconic(window) });
            return true;
        }, IntPtr.Zero);
        return windows;
    }

    delegate int Reader(IntPtr window, StringBuilder into, int size);

    static string Read(IntPtr window, Reader reader)
    {
        var text = new StringBuilder(512);
        reader(window, text, text.Capacity);
        return text.ToString();
    }

    /// <summary>Windows only lets a program change which window is in front right after it has seen input.</summary>
    static void LetNewWindowsComeForward()
    {
        Key(VK_MENU, false);
        Key(VK_MENU, true);
        AllowSetForegroundWindow(ASFW_ANY);
    }

    /// <summary>A window that is closing is hidden first, and still exists for a moment.</summary>
    static bool IsOpen(IntPtr window)
    {
        return IsWindow(window) && IsWindowVisible(window);
    }

    static void BringForward(IntPtr window)
    {
        if (!IsOpen(window)) throw new Problem("window-gone");
        if (RunsAsAdministrator(window)) throw new Problem("administrator");
        if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
        for (var attempt = 0; attempt < 10; attempt++)
        {
            if (InFront(window))
            {
                Thread.Sleep(60);
                if (InFront(window) && IsOpen(window)) return;
            }
            if (!IsOpen(window)) throw new Problem("window-gone");
            LetNewWindowsComeForward();
            SetForegroundWindow(window);
            Thread.Sleep(80);
        }
        throw new Problem("not-in-front");
    }

    /// <summary>A message box belongs to the window that opened it, so it counts as the same window.</summary>
    static bool InFront(IntPtr window)
    {
        var front = GetForegroundWindow();
        return front == window || GetAncestor(front, GA_ROOTOWNER) == window;
    }

    /// <summary>Windows silently drops input to such programs, so say so instead of pretending.</summary>
    static bool RunsAsAdministrator(IntPtr window)
    {
        uint process;
        GetWindowThreadProcessId(window, out process);
        bool theirs, ours;
        return Elevated(process, out theirs) ? theirs && Elevated((uint)Process.GetCurrentProcess().Id, out ours) && !ours : true;
    }

    static bool Elevated(uint process, out bool elevated)
    {
        elevated = false;
        var handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process);
        if (handle == IntPtr.Zero) return false;
        var token = IntPtr.Zero;
        try
        {
            if (!OpenProcessToken(handle, TOKEN_QUERY, out token)) return false;
            int value, size;
            if (!GetTokenInformation(token, TokenElevation, out value, 4, out size)) return false;
            elevated = value != 0;
            return true;
        }
        finally
        {
            if (token != IntPtr.Zero) CloseHandle(token);
            CloseHandle(handle);
        }
    }

    // Keyboard ---------------------------------------------------------------------------------

    static void TypeText(IntPtr window, string text)
    {
        BringForward(window);
        RefusePasswordBox();
        var front = GetForegroundWindow();
        text = text.Replace("\r\n", "\n");
        for (var i = 0; i < text.Length; i++)
        {
            var letter = text[i];
            Check();
            // Never carry on into a window that came up in the meantime.
            if (GetForegroundWindow() != front) throw new Problem("interrupted");
            if (letter == '\n') Tap(VK_RETURN);
            else if (letter == '\t') Tap(VK_TAB);
            // An emoji is made of two halves that have to arrive together.
            else if (char.IsHighSurrogate(letter) && i + 1 < text.Length) Send(Letter(letter).Concat(Letter(text[++i])).ToArray());
            else Send(Letter(letter));
            Thread.Sleep(6);
        }
    }

    static KEYBDINPUT[] Letter(char letter)
    {
        return new[]
        {
            new KEYBDINPUT { wScan = letter, dwFlags = KEYEVENTF_UNICODE },
            new KEYBDINPUT { wScan = letter, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP }
        };
    }

    static void RefusePasswordBox()
    {
        bool secret;
        try { secret = AutomationElement.FocusedElement != null && AutomationElement.FocusedElement.Current.IsPassword; }
        catch (ElementNotAvailableException) { return; }
        if (secret) throw new Problem("password-box");
    }

    static void Press(IntPtr window, string[] keys)
    {
        var codes = keys.Select(KeyCode).ToArray();
        BringForward(window);
        Check();
        foreach (var code in codes) Key(code, false);
        foreach (var code in codes.Reverse()) Key(code, true);
    }

    static ushort KeyCode(string name)
    {
        if (name.Length == 1 && (char.IsDigit(name[0]) || (name[0] >= 'a' && name[0] <= 'z'))) return char.ToUpperInvariant(name[0]);
        switch (name)
        {
            case "ctrl": return 0x11;
            case "shift": return 0x10;
            case "alt": return VK_MENU;
            case "enter": return VK_RETURN;
            case "tab": return VK_TAB;
            case "escape": return 0x1B;
            case "space": return 0x20;
            case "backspace": return 0x08;
            case "pageup": return 0x21;
            case "pagedown": return 0x22;
            case "end": return 0x23;
            case "home": return 0x24;
            case "left": return 0x25;
            case "up": return 0x26;
            case "right": return 0x27;
            case "down": return 0x28;
            case "f5": return 0x74;
            case "f11": return 0x7A;
            default: throw new Problem("unknown-key");
        }
    }

    static void Media(string name, int times)
    {
        ushort code;
        switch (name)
        {
            case "mute": code = 0xAD; break;
            case "down": code = 0xAE; break;
            case "up": code = 0xAF; break;
            case "next": code = 0xB0; break;
            case "previous": code = 0xB1; break;
            case "play": code = 0xB3; break;
            default: throw new Problem("unknown-key");
        }
        for (var i = 0; i < Math.Max(1, Math.Min(50, times)); i++) Tap(code);
    }

    static void Tap(ushort code)
    {
        Key(code, false);
        Key(code, true);
    }

    static void Key(ushort code, bool up)
    {
        // These keys share a code with the number pad, and have to say which one they are.
        var extended = (code >= 0x21 && code <= 0x28) || code >= 0xAD;
        Send(new KEYBDINPUT { wVk = code, dwFlags = (up ? KEYEVENTF_KEYUP : 0) | (extended ? KEYEVENTF_EXTENDEDKEY : 0) });
    }

    static void Send(params KEYBDINPUT[] keys)
    {
        var inputs = keys.Select(key => new INPUT { type = INPUT_KEYBOARD, data = new INPUTDATA { key = key } }).ToArray();
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) != inputs.Length) throw new Problem("blocked");
    }

    // Clicking ---------------------------------------------------------------------------------

    static readonly ControlType[] Clickable =
    {
        ControlType.Button, ControlType.Hyperlink, ControlType.MenuItem, ControlType.TabItem, ControlType.ListItem,
        ControlType.CheckBox, ControlType.RadioButton, ControlType.ComboBox, ControlType.Edit, ControlType.SplitButton,
        ControlType.TreeItem, ControlType.DataItem
    };

    class Match
    {
        public AutomationElement Element;
        public string Name;
        public System.Windows.Rect Place;
        public int Score;
    }

    /// <summary>Look for one thing to click by the name that screen readers would read out.</summary>
    static object Find(IntPtr window, string wanted)
    {
        if (!IsOpen(window)) throw new Problem("window-gone");
        var plain = Plain(wanted);
        if (plain == "") throw new Problem("not-found");
        var matches = new List<Match>();
        // Browsers only start describing their pages once somebody asks.
        for (var attempt = 0; attempt < 3 && matches.Count == 0; attempt++)
        {
            if (attempt > 0) Thread.Sleep(700);
            Check();
            matches = Matches(window, plain);
        }
        if (matches.Count == 0) throw new Problem("not-found");
        var best = matches.Max(match => match.Score);
        var top = new List<Match>();
        foreach (var match in matches.Where(match => match.Score == best))
        {
            // A link and the picture inside it are one thing to a person.
            if (!top.Any(other => other.Place.IntersectsWith(match.Place))) top.Add(match);
        }
        if (top.Count > 1) throw new Problem("several");
        found = top[0].Element;
        foundName = top[0].Name;
        return new { token = ++foundToken, name = foundName };
    }

    static List<Match> Matches(IntPtr window, string plain)
    {
        var cache = new CacheRequest();
        cache.Add(AutomationElement.NameProperty);
        cache.Add(AutomationElement.BoundingRectangleProperty);
        var matches = new List<Match>();
        using (cache.Activate())
        {
            var condition = new AndCondition(
                new PropertyCondition(AutomationElement.IsOffscreenProperty, false),
                new PropertyCondition(AutomationElement.IsEnabledProperty, true),
                new OrCondition(Clickable.Select(type => (Condition)new PropertyCondition(AutomationElement.ControlTypeProperty, type)).ToArray()));
            foreach (AutomationElement element in AutomationElement.FromHandle(window).FindAll(TreeScope.Descendants, condition))
            {
                var name = Plain(element.Cached.Name);
                var score = name == "" ? 0 : name == plain ? 3 : name.StartsWith(plain + " ") ? 2 : (" " + name + " ").Contains(" " + plain + " ") ? 1 : 0;
                if (score > 0 && !element.Cached.BoundingRectangle.IsEmpty)
                {
                    matches.Add(new Match { Element = element, Name = element.Cached.Name.Trim(), Place = element.Cached.BoundingRectangle, Score = score });
                }
            }
        }
        return matches;
    }

    static string Plain(string text)
    {
        var letters = (text ?? "").ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) ? c : ' ').ToArray();
        return string.Join(" ", new string(letters).Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries));
    }

    static void Click(IntPtr window, int token)
    {
        if (found == null || token != foundToken) throw new Problem("not-found");
        var element = found;
        BringForward(window);
        Check();
        try
        {
            // The page may have changed while JARVIS was asking.
            if (element.Current.Name.Trim() != foundName || element.Current.IsOffscreen || !element.Current.IsEnabled) throw new Problem("changed");
        }
        catch (ElementNotAvailableException) { throw new Problem("changed"); }
        found = null;

        object pattern;
        Action act = null;
        if (element.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) act = ((InvokePattern)pattern).Invoke;
        else if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern)) act = ((SelectionItemPattern)pattern).Select;
        else if (element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern)) act = ((TogglePattern)pattern).Toggle;
        else if (element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pattern)) act = ((ExpandCollapsePattern)pattern).Expand;
        else if (element.Current.IsKeyboardFocusable) act = element.SetFocus;
        if (act == null)
        {
            ClickWithMouse(window, element);
            return;
        }
        // A button that opens a message box does not answer until the box is closed.
        Exception failure = null;
        var click = new Thread(() => { try { act(); } catch (Exception error) { failure = error; } }) { IsBackground = true };
        click.Start();
        if (click.Join(2500) && failure != null) throw new Problem("changed");
    }

    static void ClickWithMouse(IntPtr window, AutomationElement element)
    {
        System.Windows.Point point;
        if (!element.TryGetClickablePoint(out point)) throw new Problem("changed");
        var at = new POINT { x = (int)point.X, y = (int)point.Y };
        if (GetAncestor(WindowFromPoint(at), GA_ROOT) != window) throw new Problem("covered");
        SetCursorPos(at.x, at.y);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, IntPtr.Zero);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, IntPtr.Zero);
    }

    // Windows itself ---------------------------------------------------------------------------

    const uint WM_CLOSE = 0x10, INPUT_KEYBOARD = 1, KEYEVENTF_EXTENDEDKEY = 1, KEYEVENTF_KEYUP = 2, KEYEVENTF_UNICODE = 4;
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, TOKEN_QUERY = 8, GA_ROOT = 2, GA_ROOTOWNER = 3;
    const uint MOUSEEVENTF_LEFTDOWN = 2, MOUSEEVENTF_LEFTUP = 4;
    const ushort VK_MENU = 0x12, VK_RETURN = 0x0D, VK_TAB = 0x09;
    const int DWMWA_CLOAKED = 14, GWL_EXSTYLE = -20, WS_EX_TOOLWINDOW = 0x80, SW_RESTORE = 9, TokenElevation = 20, ASFW_ANY = -1;

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int x; public int y; }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

    /// <summary>Windows checks the size, which is set by the largest kind: the mouse.</summary>
    [StructLayout(LayoutKind.Explicit)]
    struct INPUTDATA { [FieldOffset(0)] public KEYBDINPUT key; [FieldOffset(0)] public MOUSEINPUT mouse; }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public INPUTDATA data; }

    delegate bool WindowVisitor(IntPtr window, IntPtr unused);

    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visitor, IntPtr unused);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int process);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint which);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, IntPtr extra);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern bool LockWorkStation();
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int kind, out int value, int size, out int needed);
}
