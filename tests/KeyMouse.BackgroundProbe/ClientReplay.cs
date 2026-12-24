using System.Diagnostics;
using System.Text.Json;

namespace KeyMouse.BackgroundProbe;

// Interactive opt-in: both windows belong to the probe, so changing focus tests HWND rather than PID.
internal static class ClientReplay
{
    internal static int Run(string cli)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        using var target = new Form { Text = $"KeyMouse client replay {Environment.ProcessId}", StartPosition = FormStartPosition.CenterScreen };
        using var other = new Form { Text = "KeyMouse witness", StartPosition = FormStartPosition.CenterScreen };
        using var button = new Button { Dock = DockStyle.Fill, Text = "Click target" };
        target.Controls.Add(button);
        int clicks = 0, result = 1;
        button.Click += (_, _) => clicks++;
        var initial = Cursor.Position;
        string flow = Path.Combine(Path.GetTempPath(), $"keymouse-{Guid.NewGuid():N}.json");
        target.Shown += async (_, _) =>
        {
            try
            {
                var point = new Point(40, 40);
                File.WriteAllText(flow, JsonSerializer.Serialize(new { format = "keymouse-flow", version = 1,
                    steps = new[] { new { type = "click", target = new { process = Process.GetCurrentProcess().ProcessName, title = target.Text }, at = new { x = point.X, y = point.Y } } } }));
                other.Show();
                foreach (var (front, dry) in new[] { (other, false), (target, true), (target, false) })
                {
                    front.Activate();
                    await Task.Delay(150);
                    if (Desktop.GetForegroundWindow() != front.Handle) throw new DesktopChanged("cannot foreground the probe window");
                    var before = target.PointToScreen(new Point(80, 80));
                    Cursor.Position = before;
                    int expectedClicks = clicks + (dry ? 0 : 1);
                    var info = new ProcessStartInfo(cli) { UseShellExecute = false, CreateNoWindow = true,
                        RedirectStandardError = true, RedirectStandardOutput = true };
                    info.ArgumentList.Add("run"); info.ArgumentList.Add(flow);
                    if (dry) info.ArgumentList.Add("--dry-run");
                    using var p = Process.Start(info)!;
                    var output = p.StandardOutput.ReadToEndAsync(); var error = p.StandardError.ReadToEndAsync();
                    try { await p.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(20)); }
                    catch (TimeoutException) { p.Kill(); throw; }
                    if (p.ExitCode != 0) throw new InvalidOperationException(await output + await error);
                    await Task.Delay(150);
                    var expected = front == target && !dry ? target.PointToScreen(point) : before;
                    if (Desktop.GetForegroundWindow() != front.Handle || Cursor.Position != expected || clicks != expectedClicks)
                        throw new InvalidOperationException($"unexpected result: cursor={Cursor.Position} expected={expected}, clicks={clicks} expected={expectedClicks}");
                    Console.WriteLine($"PASS client click: foreground={front == target}, dry={dry}, clicks={clicks}");
                }
                result = 0;
            }
            catch (Exception e) { Console.Error.WriteLine(e.Message); }
            finally { Cursor.Position = initial; File.Delete(flow); other.Close(); target.Close(); }
        };
        Application.Run(target);
        return result;
    }
}
