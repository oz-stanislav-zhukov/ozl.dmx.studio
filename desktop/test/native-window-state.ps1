param([Parameter(Mandatory=$true)][int]$RootPid, [Parameter(Mandatory=$true)][string]$ProfilePath, [string]$Desktop)
if ($Desktop -and $Desktop -notmatch '^OzlStudioQA_[0-9a-f]{32}$') { throw 'Invalid private test desktop' }
$ErrorActionPreference='Stop'
$profile=[IO.Path]::GetFullPath($ProfilePath)
if (-not ([IO.Path]::GetFileName($profile).StartsWith('ozl-native-window-test-'))) { throw 'Not an isolated test profile' }
# Only instances of this studio, then only the process started by this smoke test.
$matches=@(Get-CimInstance Win32_Process -Filter "Name='ozl.dmx.studio.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine.Contains('--studio-profile=') -and $_.CommandLine.IndexOf($profile,[StringComparison]::OrdinalIgnoreCase) -ge 0
})
$ownedPids=@()
foreach($candidate in $matches) {
  $pidToCheck=$candidate.ProcessId
  for($depth=0;$depth -lt 5 -and $pidToCheck -gt 0;$depth++) {
    if ($pidToCheck -eq $RootPid) { $ownedPids+=([int]$candidate.ProcessId); break }
    $parentInfo=Get-CimInstance Win32_Process -Filter "ProcessId=$pidToCheck"
    if (-not $parentInfo) { break }; $pidToCheck=$parentInfo.ParentProcessId
  }
}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class OzlWindowState {
  private delegate bool Visit(IntPtr hwnd, IntPtr unused);
  [DllImport("user32.dll")] private static extern bool EnumWindows(Visit visit, IntPtr unused);
  [DllImport("user32.dll")] private static extern bool EnumDesktopWindows(IntPtr desktop, Visit visit, IntPtr unused);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  private static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] private static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint id);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder name, int max);
  public static IntPtr FindOwn(int id, string desktop) {
    IntPtr found = IntPtr.Zero;
    Visit search = delegate(IntPtr h, IntPtr ignored) {
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (owner != (uint)id) return true;
      var cls=new StringBuilder(90); var title=new StringBuilder(130);
      GetClassName(h,cls,cls.Capacity); GetWindowText(h,title,title.Capacity);
      var branded = title.ToString()=="Engine Studio" || title.ToString()=="ozl.dmx.studio";
      if(cls.ToString().StartsWith("Chrome_WidgetWin_") && branded) { found=h; return false; }
      return true;
    };
    if (String.IsNullOrEmpty(desktop)) {
      EnumWindows(search,IntPtr.Zero);
    } else {
      IntPtr hDesk=OpenDesktopW(desktop,0,false,0x0041);
      if(hDesk==IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(),"Open test desktop");
      try { EnumDesktopWindows(hDesk,search,IntPtr.Zero); }
      finally { CloseDesktop(hDesk); }
    }
    return found;
  }
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int state);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
}
"@
$handle=[IntPtr]::Zero
foreach($id in $ownedPids) {
  $handle=[OzlWindowState]::FindOwn($id,$Desktop)
  if($handle -ne [IntPtr]::Zero){break}
}
if($handle -eq [IntPtr]::Zero){throw ('No title window for verified test process (matches '+$matches.Count+', owned '+$ownedPids.Count+')')}
if ($Desktop) {
  # The bounds test above has matched the app HWND and its exact process on our
  # private desktop. The renderer's Window Controls Overlay is independently
  # asserted in CDP. Don't switch input desktops to run interactive placement.
  'verified own Chromium window on inactive QA desktop (placement not exercised)'
  exit 0
}
foreach ($entry in @(@(3,'maximized'),@(9,'restored'),@(6,'minimized'),@(9,'restored'))) {
  [void][OzlWindowState]::ShowWindowAsync($handle,[int]$entry[0])
  $ok=$false
  for($n=0;$n -lt 20;$n++) {
    Start-Sleep -Milliseconds 35
    $z=[OzlWindowState]::IsZoomed($handle); $i=[OzlWindowState]::IsIconic($handle)
    $ok=switch ($entry[1]) { 'maximized' {$z -and -not $i}; 'minimized' {$i}; default {-not $z -and -not $i} }
    if($ok){break}
  }
  if(-not $ok){throw ('Native state failed: '+$entry[1])}
}
'maximized, restored, minimized, restored'
