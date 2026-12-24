using System.Diagnostics;
using System.Runtime.InteropServices;
using BackgroundUIA;

namespace KeyMouse.Input;

/// <summary>Read-only, bounded control-tree inspection. No patterns, focus changes or input.</summary>
internal static class WindowObservation
{
    internal sealed record Control(string Path, string Name, string AutomationId, int Type, bool Enabled, bool Focused);
    internal sealed record Result(Control[] Controls, bool Truncated, string? Warning);

    internal static Result Read(nint handle, uint processId)
    {
        var controls = new List<Control>();
        var timer = Stopwatch.StartNew();
        bool truncated = false;
        try
        {
            var client = (IUIAutomation2)new CUIAutomation8();
            client.AutoSetFocus = 0;
            client.ConnectionTimeout = 500;
            client.TransactionTimeout = 500;
            var root = client.ElementFromHandle(handle);
            if (root.CurrentProcessId != processId) return new([], false, "窗口归属已变化，请重新采集");
            var walker = client.ControlViewWalker;
            void Visit(IUIAutomationElement parent, string prefix, int depth)
            {
                if (depth > 12 || controls.Count >= 256 || timer.ElapsedMilliseconds >= 2000) { truncated = true; return; }
                var child = walker.GetFirstChildElement(parent);
                int index = 0;
                while (child != null)
                {
                    if (controls.Count >= 256 || timer.ElapsedMilliseconds >= 2000) { truncated = true; return; }
                    string path = prefix + "." + ++index;
                    // Do not inspect password fields or another process's embedded subtree.
                    if (child.CurrentProcessId == processId && child.CurrentIsPassword == 0 && child.CurrentIsOffscreen == 0)
                    {
                        string name = child.CurrentName ?? "", id = child.CurrentAutomationId ?? "";
                        controls.Add(new(path, name[..Math.Min(name.Length, 256)], id[..Math.Min(id.Length, 128)],
                            child.CurrentControlType, child.CurrentIsEnabled != 0, child.CurrentHasKeyboardFocus != 0));
                        Visit(child, path, depth + 1);
                    }
                    child = walker.GetNextSiblingElement(child);
                }
            }
            Visit(root, "window", 0);
            return new(controls.ToArray(), truncated, null);
        }
        catch (Exception ex) when (ex is COMException or InvalidCastException or UnauthorizedAccessException)
        {
            return new(controls.ToArray(), true, "控件树未完整读取，保留截图与已读控件");
        }
    }
}
