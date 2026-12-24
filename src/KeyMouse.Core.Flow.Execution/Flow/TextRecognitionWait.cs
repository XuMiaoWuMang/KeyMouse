using System.Diagnostics;

namespace KeyMouse.Flow;

// A recognition deadline is terminal even when the flow requests --retry or --keep-going.
internal sealed class TextRecognitionTimeout(string message) : CommandFailure(3, message);

internal sealed record TextSample(WindowInfo? Window, string Text, double? Confidence, LineInfo[] Lines);

/// <summary>One monotonic budget for a text operation, including captures, confirmations and retry delays.</summary>
internal sealed class TextRecognitionWait(int timeoutMs, int attemptTimeoutMs, int stepIndex)
{
    internal const int DefaultAttemptMs = 10_000;
    private readonly Stopwatch clock = Stopwatch.StartNew();
    internal long ElapsedMs => clock.ElapsedMilliseconds;
    internal string Description => $"单次最多 {attemptTimeoutMs} ms，" + (timeoutMs == 0 ? "只取一次样" : $"整步最多 {timeoutMs} ms");
    internal string Limit => timeoutMs == 0 ? "单次取样" : $"识字操作总超时（{timeoutMs} ms）";

    internal void CheckOperation()
    {
        if (timeoutMs > 0 && ElapsedMs >= timeoutMs) throw new TextRecognitionTimeout(Limit);
    }

    // A zero total is the v1 spelling of "one sample", not an unbounded poll.
    internal bool RetryAfter(int intervalMs)
    {
        if (timeoutMs == 0) return false;
        long next = Math.Min(timeoutMs, ElapsedMs + intervalMs);
        while (true)
        {
            Execution.BetweenSteps(stepIndex);
            long left = next - ElapsedMs;
            if (left <= 0) return ElapsedMs < timeoutMs;
            Thread.Sleep((int)Math.Min(left, 25));
        }
    }

    // Only observations run off-thread. A late capture/inference cannot write a variable or send input.
    internal TextSample? Sample(IFlowDesktop desktop, WindowSelector selector, FlowRegion region, bool allowRestore)
    {
        Execution.BetweenSteps(stepIndex);
        long start = ElapsedMs;
        long attemptEnd = start + attemptTimeoutMs;
        bool totalFirst = timeoutMs > 0 && timeoutMs <= attemptEnd;
        long end = totalFirst ? timeoutMs : attemptEnd;
        if (start >= end) throw new TextRecognitionTimeout(Limit);
        var cancellation = new CancellationTokenSource((int)(end - start));
        var token = cancellation.Token;
        var response = Task.Run(async () =>
        {
            bool windowSpace = region.Space == FlowSpace.Window;
            WindowInfo? window = null;
            if (region.Space != FlowSpace.Screen)
            {
                var resolution = windowSpace ? desktop.Resolve(selector, allowRestore) : desktop.ResolveClient(selector);
                if (resolution.Usable.Count == 0) return null;
                window = resolution.Usable[0];
            }
            token.ThrowIfCancellationRequested();
            var (text, confidence, lines) = desktop.Read(window, windowSpace, region.Rect(), token);
            return new TextSample(window, text, confidence, lines);
        }, token);

        try
        {
            Task[] pending = [response];
            while (true)
            {
                Execution.BetweenSteps(stepIndex);
                long left = end - ElapsedMs;
                if (left <= 0 || token.IsCancellationRequested) throw TimedOut();
                if (response.IsCompleted) return response.GetAwaiter().GetResult();
                Task.WaitAny(pending, (int)Math.Min(left, 25));
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested && !Execution.Cancelled)
        {
            throw TimedOut();
        }
        finally
        {
            if (response.IsCompleted)
            {
                _ = response.Exception;
                cancellation.Dispose();
            }
            else
            {
                // Don't run a native/HTTP cancellation callback on the playback thread. Keep its token
                // alive and observe any eventual fault even if the capture returns well after playback.
                _ = Task.WhenAll(response, cancellation.CancelAsync()).ContinueWith(done =>
                {
                    _ = done.Exception;
                    cancellation.Dispose();
                }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            }
        }

        TextRecognitionTimeout TimedOut() => new(totalFirst ? $"{Limit}，未及时收到本轮识字结果" : $"单次识字等待超时（{attemptTimeoutMs} ms 未返回）");
    }
}
