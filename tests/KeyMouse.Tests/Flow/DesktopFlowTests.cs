namespace KeyMouse.Tests;

/// <summary>Exercise live flow control and OCR coordinates with a private desktop fixture, never Windows input.</summary>
internal static class DesktopFlowTests
{
    private sealed class Fixture : IFlowDesktop
    {
        internal Func<CancellationToken, string>? OnRead;
        internal bool Available = true;
        internal string Label = "OK";
        internal int Reads, Validations;
        internal bool RestoreSeen;

        public WindowResolution Resolve(WindowSelector selector, bool allowRestore)
        {
            RestoreSeen |= allowRestore;
            var result = new WindowResolution();
            if (Available && selector.ProcessName == "fixture")
                result.Usable.Add(new WindowInfo { Handle = (IntPtr)13 });
            return result;
        }

        public bool IsFront(string process) => process == "fixture";
        public (int X, int Y)? WindowOrigin(WindowInfo window) => (100, 200);
        public void Validate(WindowInfo? window, bool windowSpace, (int X, int Y, int W, int H) rect) => Validations++;

        public (string Text, double? Confidence, LineInfo[] Lines) Read(
            WindowInfo? window, bool windowSpace, (int X, int Y, int W, int H) rect, CancellationToken token)
        {
            Interlocked.Increment(ref Reads);
            string label = OnRead?.Invoke(token) ?? Label;
            return (label, 99, [new LineInfo("0", label, [2, 4, 6, 8], [new WordInfo(label, 99, [2, 4, 6, 8])])]);
        }
    }

    internal static void Run()
    {
        using var quiet = CommandOutput.Redirect(TextWriter.Null, TextWriter.Null);
        string path = Path.GetTempFileName();
        try
        {
            foreach (string space in new[] { "screen", "window", "client" })
            {
                var desktop = new Fixture();
                File.WriteAllText(path, $$"""{"format":"keymouse-flow","version":1,"allowRestore":true,"steps":[{"type":"click-text","text":"OK","target":{"process":"fixture"},"region":{"space":"{{space}}","x":10,"y":20,"width":32,"height":32},"confirm":1}]}""");
                FlowStep? click = null;
                bool restore = false;
                int exit = FlowRunner.Run([path], new(), (step, allow) =>
                {
                    click = step;
                    restore = allow;
                    return 0;
                }, desktop);
                Harness.Check($"{space} OCR click uses matched box centre, correct target and restore", exit == 0 && click?.At is { } at && restore && desktop.Reads == 1 &&
                    at.X == (space == "window" ? 115 : 15) && at.Y == (space == "window" ? 228 : 28) && at.Space == (space == "client" ? "client" : "screen") &&
                    (space == "screen" ? click.Target == null : click.Target?.Process == "fixture" && desktop.RestoreSeen == (space == "window")));

                desktop.Reads = desktop.Validations = 0;
                click = null;
                exit = FlowRunner.Run([path, "--dry-run"], new(), (_, _) => throw new Exception("dry OCR clicked"), desktop);
                Harness.Check($"{space} dry OCR validates without reading or clicking", exit == 0 && desktop.Reads == 0 && desktop.Validations == 1);
            }

            File.WriteAllText(path, FlowRun.Flow("""[{"type":"click-text","text":"OK","target":{"process":"fixture"},"region":{"x":0,"y":0,"width":30,"height":30},"confirm":2,"intervalMs":100}]"""));
            foreach (bool partial in new[] { false, true })
            {
                var desktop = new Fixture();
                int sent = 0;
                int exit = FlowRunner.Run([path, "--retry", "1", "--retry-delay", "0"], new(), (_, _) =>
                {
                    if (partial) ExecutionMode.NoteInjected(1);
                    return ++sent == 1 ? 4 : 0;
                }, desktop);
                Harness.Check($"OCR retry partial={partial}: confirm afresh or stop", partial
                    ? exit == 4 && sent == 1 && desktop.Reads == 2
                    : exit == 0 && sent == 2 && desktop.Reads == 4);
            }

            File.WriteAllText(path, FlowRun.Flow("""[{"type":"read-text","into":"answer","target":{"process":"fixture"},"region":{"x":0,"y":0,"width":30,"height":30}}]"""));
            var missing = new Fixture { Available = false };
            Harness.Check("lost target returns 4 before reading or dispatching", FlowRunner.Run([path], new(), (_, _) => throw new Exception("unexpected input"), missing) == 4 && missing.Reads == 0);

            RecognitionDeadlines(path);
        }
        finally
        {
            File.Delete(path);
        }
    }

    private static void RecognitionDeadlines(string path)
    {
        const string region = """{"space":"screen","width":30,"height":30}""";
        const string next = """{"type":"key","combo":"b","delayMs":0}""";
        string Step(string kind, int total, int single) =>
            $$"""{"type":"{{kind}}","text":"OK","region":{{region}},"delayMs":0,"timeoutMs":{{total}},"attemptTimeoutMs":{{single}},"intervalMs":100,{{(kind == "read-text" ? "\"into\":\"answer\"" : "\"confirm\":1")}}}""";

        (int Code, List<FlowStep> Sent, string Log) Run(string step, Fixture desktop, string following = next)
        {
            File.WriteAllText(path, FlowRun.Flow($"[{step},{following}]"));
            var sent = new List<FlowStep>();
            using var output = new StringWriter();
            using var capture = CommandOutput.Redirect(output, output);
            int code = FlowRunner.Run([path, "--keep-going", "--retry", "2", "--retry-delay", "0"], new(),
                (action, _) =>
                {
                    sent.Add(action);
                    return 0;
                }, desktop);
            return (code, sent, output.ToString());
        }

        foreach (string kind in new[] { "wait-text", "click-text", "read-text" })
        {
            var release = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            using var finished = new ManualResetEventSlim();
            CancellationToken observed = default;
            var desktop = new Fixture
            {
                OnRead = token =>
                {
                    observed = token;
                    release.Task.GetAwaiter().GetResult();
                    finished.Set();
                    return "OK";
                },
            };
            var playback = Task.Run(() => Run(Step(kind, 5000, 180), desktop));
            bool stopped;
            try
            {
                stopped = playback.Wait(2500);
            }
            finally
            {
                release.TrySetResult(true);
            }
            var result = playback.GetAwaiter().GetResult();
            Harness.Check($"{kind}: silent request stops flow; late success cannot click/type or be retried", stopped && finished.Wait(1000) && observed.IsCancellationRequested &&
                result.Code == 3 && result.Sent.Count == 0 && result.Log.Contains("单次识字等待超时") && desktop.Reads == 1, result.Log);
        }

        int calls = 0, active = 0, overlapping = 0;
        string ReadWithTransientFailure(CancellationToken token)
        {
            if (Interlocked.Increment(ref active) != 1)
                Interlocked.Increment(ref overlapping);
            try
            {
                Task.Delay(120, token).GetAwaiter().GetResult();
                return Interlocked.Increment(ref calls) switch
                {
                    1 => throw new CommandFailure(6, "识别暂不可用"),
                    2 => "busy",
                    _ => "OK",
                };
            }
            finally
            {
                Interlocked.Decrement(ref active);
            }
        }

        var retrying = new Fixture { OnRead = ReadWithTransientFailure };
        var resultAfterRetry = Run(Step("wait-text", 5000, 1500), retrying);
        Harness.Check("OCR retries returned error/mismatch serially and dispatch only after success", resultAfterRetry.Code == 0 && resultAfterRetry.Sent.Count == 1 && calls == 3 && overlapping == 0 && active == 0);

        var misses = new Fixture { Label = "busy" };
        resultAfterRetry = Run(Step("wait-text", 450, 1500), misses);
        Harness.Check("OCR retries share one total budget despite --keep-going/--retry", resultAfterRetry.Code == 3 && resultAfterRetry.Sent.Count == 0 &&
            resultAfterRetry.Log.Contains("操作总超时（450 ms）") && misses.Reads is >= 2 and <= 5);

        var slow = new Fixture
        {
            OnRead = token =>
            {
                Task.Delay(Timeout.Infinite, token).GetAwaiter().GetResult();
                return "OK";
            },
        };
        var total = Run(Step("wait-text", 150, 2000), slow);
        Harness.Check("operation can expire during its very first outstanding request", total.Code == 3 && total.Sent.Count == 0 && total.Log.Contains("操作总超时（150 ms）") && slow.Reads == 1);

        var read = new Fixture();
        read.OnRead = _ => read.Reads == 1 ? "busy" : "OK";
        var stored = Run(Step("read-text", 5000, 1500), read, """{"type":"type","text":"{{answer}}","delayMs":0}""");
        Harness.Check("read-text with a filter retries OCR, then exports only the matched text", stored.Code == 0 && stored.Sent.Single().Text == "OK" && read.Reads == 2);

        var blank = new Fixture();
        blank.OnRead = _ => blank.Reads == 1 ? " " : "ready";
        var raw = Run($$"""{"type":"read-text","into":"answer","region":{{region}},"delayMs":0,"timeoutMs":4000,"intervalMs":100}""", blank,
            """{"type":"type","text":"{{answer}}","delayMs":0}""");
        Harness.Check("unfiltered read-text retries a blank frame before publishing a value", raw.Code == 0 && blank.Reads == 2 && raw.Sent.Single().Text == "ready", raw.Log);

        var once = new Fixture { Label = "OK" };
        var one = Run(Step("click-text", 0, 1000), once);
        Harness.Check("legacy zero total still permits exactly one bounded successful sample", one.Code == 0 && once.Reads == 1 && one.Sent.Select(s => s.Type).SequenceEqual(["click", "key"]));

        foreach (bool expression in new[] { false, true })
        {
            string guard = expression
                ? $$"""{"type":"if","cond":"text(\"OK\")","probe":{"region":{{region}},"attemptTimeoutMs":150},"steps":[{"type":"key","combo":"a","delayMs":0}],"delayMs":0}"""
                : $$"""{"type":"key","combo":"a","when":{"region":{{region}},"text":"OK","timeoutMs":0,"attemptTimeoutMs":150,"confirm":1,"else":"skip"},"delayMs":0}""";
            var negative = Run(guard, new Fixture { Label = "busy" });
            Harness.Check($"expression={expression}: a completed negative guard can still skip", negative.Code == 0 && negative.Sent.Single().Combo == "b", negative.Log);
            var timed = Run(guard, slow);
            Harness.Check($"expression={expression}: an unanswered guard cannot skip or evaluate as false", timed.Code == 3 && timed.Sent.Count == 0 && timed.Log.Contains("单次识字等待超时"), timed.Log);
        }
    }
}
