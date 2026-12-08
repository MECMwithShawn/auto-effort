using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

// The Windows desktop host requires an executable. Keep the app-server pipes
// binary by letting the child inherit the handles directly.
internal static class Shim
{
    [StructLayout(LayoutKind.Sequential)]
    private struct JobLimits
    {
        public long PerProcessTime, PerJobTime;
        public uint Flags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JobLimits limits, int length);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public int Size;
        public IntPtr Reserved, Desktop, Title;
        public int X, Y, Width, Height, XChars, YChars, Fill, Flags;
        public short Show, ReservedSize;
        public IntPtr ReservedBytes, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcess(string app, StringBuilder args, IntPtr processAttributes,
        IntPtr threadAttributes, bool inherit, uint flags, IntPtr env, string cwd,
        ref StartupInfo startup, out ProcessInfo process);
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out int code);

    private static IntPtr Inherit(int which)
    {
        IntPtr handle = GetStdHandle(which);
        if (handle != IntPtr.Zero && handle != new IntPtr(-1) && !SetHandleInformation(handle, 1, 1))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        return handle;
    }

    private static void JoinJob()
    {
        // The shim alone owns this non-inheritable handle until process exit.
        // Joining before spawn also covers a desktop kill during child startup.
        const int ExtendedLimitInformation = 9;
        const uint KillOnJobClose = 0x2000;
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        JobLimits limits = new JobLimits { Flags = KillOnJobClose };
        if (job == IntPtr.Zero ||
            !SetInformationJobObject(job, ExtendedLimitInformation, ref limits, Marshal.SizeOf(limits)) ||
            !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle))
            throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    // Double backslashes before a literal quote or the closing delimiter.
    private static void AppendArgument(StringBuilder line, string value)
    {
        if (line.Length != 0) line.Append(' ');
        line.Append('"');
        int slashes = 0;
        foreach (char ch in value)
        {
            if (ch == '\\') { slashes++; continue; }
            line.Append('\\', ch == '"' ? 2 * slashes + 1 : slashes);
            line.Append(ch);
            slashes = 0;
        }
        line.Append('\\', 2 * slashes).Append('"');
    }

    private static int Main(string[] args)
    {
        try
        {
            string node = Environment.GetEnvironmentVariable("AUTO_EFFORT_NODE");
            string cli = Environment.GetEnvironmentVariable("AUTO_EFFORT_CLI");
            string script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime.cjs");
            if (!File.Exists(cli)) throw new FileNotFoundException("Missing bundled CLI (AUTO_EFFORT_CLI).");
            bool relay = File.Exists(node) && File.Exists(script);
            string app = relay ? node : cli;
            var line = new StringBuilder();
            AppendArgument(line, app);
            if (relay) AppendArgument(line, script);
            foreach (string arg in args) AppendArgument(line, arg);
            if (!relay)
            {
                Environment.SetEnvironmentVariable("CODEX_CLI_PATH", null);
                Environment.SetEnvironmentVariable("CODEX_APP_RUNTIME_CLI_PATH", cli);
            }
            JoinJob();
            const int UseStdHandles = 0x100;
            const uint NoWindow = 0x08000000;
            var startup = new StartupInfo {
                Size = Marshal.SizeOf(typeof(StartupInfo)), Flags = UseStdHandles,
                Input = Inherit(-10), Output = Inherit(-11), Error = Inherit(-12)
            };
            ProcessInfo child;
            int code;
            if (!CreateProcess(app, line, IntPtr.Zero, IntPtr.Zero, true, NoWindow,
                IntPtr.Zero, null, ref startup, out child) ||
                WaitForSingleObject(child.Process, uint.MaxValue) != 0 ||
                !GetExitCodeProcess(child.Process, out code))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            return code;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("Auto Effort launcher: " + error.Message);
            return 1;
        }
    }
}
