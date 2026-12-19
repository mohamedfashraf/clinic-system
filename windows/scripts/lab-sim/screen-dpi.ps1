# The real pixels per inch of the screen at a point (x y in screen pixels), from the screen's own size (EDID).
# Used by the lab's "real size" button (main.cjs). Prints one number, e.g. 81.
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class LabDpi {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int x; public int y; }
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(P p, uint f);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr m, int t, out uint x, out uint y);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[LabDpi]::SetProcessDPIAware() | Out-Null
$p = New-Object LabDpi+P
$p.x = [int]$args[0]
$p.y = [int]$args[1]
$x = 0; $y = 0
# 2 = MDT_RAW_DPI: the screen's real density, not the Windows scaling setting.
[LabDpi]::GetDpiForMonitor([LabDpi]::MonitorFromPoint($p, 2), 2, [ref]$x, [ref]$y) | Out-Null
"$x"
