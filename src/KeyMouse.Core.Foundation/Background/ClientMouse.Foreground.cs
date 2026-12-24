using W = KeyMouse.Windowing.NativeWindow;

namespace KeyMouse.Input;

internal static partial class ClientMouse
{
    private static int ExecuteForeground(FlowStep s, WindowInfo root, FlowPoint start, FlowPoint end, string button)
    {
        NativeInput.ValidateButton(button);
        if (s.Type == "wheel" && s.Axis is not (null or "vertical" or "horizontal"))
            throw new CommandFailure(2, "未知滚轮方向。");

        void CheckFocus()
        {
            if (!WindowFocus.IsForeground(root.Handle) || !W.IsWindowEnabled(root.Handle) ||
                W.GetWindowThreadProcessId(root.Handle, out var pid) == 0 || pid != root.ProcessId)
                throw new CommandFailure(4, "客户区目标已失去前台或不可用，动作已中止。");
        }
        W.POINT ScreenPoint(FlowPoint point)
        {
            CheckFocus();
            var pt = Translate(root.Handle, 0, point);
            CommandTarget.RequirePointBelongsToTarget(root, pt.X, pt.Y, s.Type);
            return pt;
        }
        void Move(FlowPoint point)
        {
            var pt = ScreenPoint(point);
            NativeInput.MoveTo(pt.X, pt.Y);
        }

        ScreenPoint(end);
        if (ExecutionMode.DryRun) { ScreenPoint(start); ExecutionMode.NoteSuppressed(1); return 0; }
        Move(start);
        var expected = ScreenPoint(start);
        if (NativeInput.GetCursor() != (expected.X, expected.Y))
            throw new CommandFailure(4, "鼠标已偏离目标落点，动作已中止。");

        var held = ExecutionMode.ClientButtons;
        switch (s.Type)
        {
            case "move": break;
            case "wheel": NativeInput.Wheel(s.Delta ?? 120, s.Axis == "horizontal"); break;
            case "mousedown":
                NativeInput.ButtonDown(button);
                if (held != null) held[button] = new(root.Handle, root.ProcessId, 0, () => NativeInput.ButtonUp(button));
                break;
            case "mouseup": NativeInput.ButtonUp(button); held?.Remove(button); break;
            case "click": NativeInput.Click(button, 1, 0); break;
            default:
                NativeInput.ButtonDown(button);
                try { WhilePressed(s, start, end, Move, CheckFocus); }
                finally { NativeInput.ButtonUp(button); }
                break;
        }
        CommandOutput.Out.WriteLine($"前台 {s.Type}：已在目标客户区执行鼠标输入。");
        return 0;
    }
}
