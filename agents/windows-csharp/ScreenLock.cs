using System.Runtime.InteropServices;

namespace CyberDeck.Agent;

/// <summary>
/// Real Windows screen locking via Win32 LockWorkStation().
///
/// Honest limitations (documented, never faked):
///  * Unlocking programmatically requires credentials the agent must NEVER
///    hold. On kiosk machines configured with auto-logon, the attendant
///    unlocks locally; the agent reports unlock_failure truthfully.
///  * LockWorkStation returns immediately; it does not wait for the lock
///    screen to appear (Windows provides no such API).
/// </summary>
public static class ScreenLock
{
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool LockWorkStation();

    [DllImport("user32.dll")]
    private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    [StructLayout(LayoutKind.Sequential)]
    private struct LASTINPUTINFO
    {
        public uint cbSize;
        public uint dwTime;
    }

    /// <summary>Lock the session. Returns (ok, mechanism).</summary>
    public static (bool Ok, string Mechanism) Lock()
    {
        try
        {
            return LockWorkStation()
                ? (true, "LockWorkStation")
                : (false, $"win32_error_{Marshal.GetLastWin32Error()}");
        }
        catch (DllNotFoundException)
        {
            return (false, "not_windows");
        }
    }

    /// <summary>
    /// Unlock is deliberately unimplemented: no password injection, no
    /// token replay. Returns failure so the platform shows the truth.
    /// </summary>
    public static (bool Ok, string Mechanism) Unlock()
        => (false, "manual_unlock_required");

    /// <summary>Milliseconds since the last physical input (idle time).</summary>
    public static uint IdleMilliseconds()
    {
        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>() };
        return GetLastInputInfo(ref info)
            ? Environment.TickCount - info.dwTime
            : 0;
    }
}
