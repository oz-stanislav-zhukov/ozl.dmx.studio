[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$Executable,
  [Parameter(Mandatory=$true)][string]$ProfilePath,
  [Parameter(Mandatory=$true)][string]$Desktop,
  [Parameter(Mandatory=$true)][ValidateRange(1024,65535)][int]$DebugPort
)
$ErrorActionPreference='Stop'
$exe=(Resolve-Path -LiteralPath $Executable).Path
$ownProfile=(Resolve-Path -LiteralPath $ProfilePath).Path
$temp=(Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\')
if ([IO.Path]::GetFileName($exe) -ine 'ozl.dmx.studio.exe' -or
    -not (Test-Path -LiteralPath (Join-Path ([IO.Path]::GetDirectoryName($exe)) 'resources\app.asar')) -or
    [IO.Path]::GetDirectoryName($ownProfile) -ine $temp -or
    [IO.Path]::GetFileName($ownProfile) -notmatch '^ozl-native-window-test-[A-Za-z0-9]+$' -or
    $Desktop -notmatch '^OzlStudioQA_[0-9a-f]{32}$') { throw 'Expected own unpacked studio and disposable profile' }
$config=Get-Content -Raw -LiteralPath (Join-Path $ownProfile 'connection.json') | ConvertFrom-Json
if ($config.host -cne '127.0.0.1' -or $config.sshPort -ne 1 -or $config.consoleEnabled -ne $false -or
    $config.webAddress -notmatch '^127\.0\.0\.1:[1-9][0-9]{3,4}$') { throw 'Native window test must use a private localhost fixture' }

# Create a desktop object within the current window station but never call
# SwitchDesktop. Only this exact test process is enrolled in the cleanup job.
Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class OzlPrivateWindow {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct Startup {
        public int cb;
        public string lpReserved, lpDesktop, lpTitle;
        public uint x, y, xSize, ySize, xCount, yCount, fill, flags;
        public ushort show, reserved;
        public IntPtr reservedPtr, stdin, stdout, stderr;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo {
        public IntPtr process, thread;
        public uint pid, tid;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct JobLimits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minWorkingSet, maxWorkingSet;
        public uint activeProcessLimit;
        public UIntPtr affinity;
        public uint priorityClass, schedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct JobEx {
        public JobLimits limits;
        public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes;
        public UIntPtr processMemory, jobMemory, peakProcessMemory, peakJobMemory;
    }

    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr sa);
    [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool CreateProcessW(string image, StringBuilder command, IntPtr p, IntPtr t, bool inherit,
        uint flags, IntPtr environment, string folder, ref Startup startup, out ProcessInfo created);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern IntPtr CreateJobObjectW(IntPtr attrs, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool SetInformationJobObject(IntPtr job, int kind, ref JobEx limits, uint length);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern uint WaitForSingleObject(IntPtr handle, uint ms);
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll")] private static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);

    private static void Check(bool ok, string stage) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), stage);
    }

    private static string Quote(string input) {
        if (input.IndexOfAny(new [] { (char)34, (char)0 }) >= 0 || input.EndsWith(((char)92).ToString()))
            throw new ArgumentException("Unexpected test argument");
        return (char)34 + input + (char)34;
    }

    public static int Run(string exe, string profile, string name, string debugPort) {
        IntPtr desk = CreateDesktopW(name, IntPtr.Zero, IntPtr.Zero, 0, 0x01ff, IntPtr.Zero);
        Check(desk != IntPtr.Zero, "Cannot create the test desktop");
        IntPtr job = IntPtr.Zero;
        ProcessInfo pi = new ProcessInfo();
        bool enrolled = false;
        try {
            job = CreateJobObjectW(IntPtr.Zero, null);
            Check(job != IntPtr.Zero, "Cannot create the test process job");
            JobEx limits = new JobEx();
            limits.limits.flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(JobEx))), "Cannot scope test cleanup");
            Startup s = new Startup();
            s.cb = Marshal.SizeOf(typeof(Startup));
            s.lpDesktop = name;
            var cmd = new StringBuilder(Quote(exe) + " " + Quote("--studio-profile=" + profile) + " " +
                Quote("--user-data-dir=" + profile) + " --remote-debugging-address=127.0.0.1 --remote-debugging-port=" + debugPort +
                " --disable-background-networking --disable-background-timer-throttling --disable-renderer-backgrounding" +
                " --disable-backgrounding-occluded-windows");
            Check(CreateProcessW(exe, cmd, IntPtr.Zero, IntPtr.Zero, false, 0x08000004, IntPtr.Zero,
                  System.IO.Path.GetDirectoryName(exe), ref s, out pi), "Cannot launch the studio on the test desktop");
            enrolled = AssignProcessToJobObject(job, pi.process);
            Check(enrolled, "Test process could not be isolated");
            Check(ResumeThread(pi.thread) != 0xffffffff, "Cannot start the test process");
            uint wait = WaitForSingleObject(pi.process, 95000);
            if (wait == 258) throw new TimeoutException("Native studio test window did not exit");
            Check(wait == 0, "Cannot wait for the studio process");
            uint code;
            Check(GetExitCodeProcess(pi.process, out code), "Cannot read the studio exit status");
            return (int)code;
        } finally {
            if (!enrolled && pi.process != IntPtr.Zero) TerminateProcess(pi.process, 5);
            if (job != IntPtr.Zero) CloseHandle(job);
            if (pi.thread != IntPtr.Zero) CloseHandle(pi.thread);
            if (pi.process != IntPtr.Zero) CloseHandle(pi.process);
            CloseDesktop(desk);
        }
    }
}
"@
exit [OzlPrivateWindow]::Run($exe,$ownProfile,$Desktop,[string]$DebugPort)
