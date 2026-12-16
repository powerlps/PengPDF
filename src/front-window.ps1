# 프린터 [속성] 창을 PengPDF 창 앞으로: 창을 찾아 PengPDF 창이 "주인"이 되게 하고(늘 주인 위에 뜬다) 앞으로 가져온다.
# 환경 변수: PENGPDF_PID(속성 창을 띄운 rundll32), PENGPDF_TITLE(프린터 이름, 창 제목에 들어 있음), PENGPDF_OWNER(PengPDF 창 HWND)
# 찾으면 "ok", 못 찾으면 "none" 을 출력한다.
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class PengFront {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  const int GWLP_HWNDPARENT = -8;

  public static IntPtr Find(uint pid, string title) {
    IntPtr byPid = IntPtr.Zero, byTitle = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      uint p; GetWindowThreadProcessId(h, out p);
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      string t = sb.ToString();
      if (p == pid && t.Length > 0 && byPid == IntPtr.Zero) byPid = h;
      if (title.Length > 0 && t.Contains(title) && !t.Contains("PengPDF") && byTitle == IntPtr.Zero) byTitle = h;
      return true;
    }, IntPtr.Zero);
    return byPid != IntPtr.Zero ? byPid : byTitle;
  }

  public static void Front(IntPtr h, IntPtr owner) {
    if (owner != IntPtr.Zero) SetWindowLongPtr(h, GWLP_HWNDPARENT, owner);
    if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
    BringWindowToTop(h);
    SetForegroundWindow(h);
  }
}
'@
$owner = [IntPtr][Int64]$env:PENGPDF_OWNER
for ($k = 0; $k -lt 100; $k++) {  # 최대 15초 기다림 (드라이버 창은 늦게 뜰 수 있다)
  $h = [PengFront]::Find([uint32]$env:PENGPDF_PID, [string]$env:PENGPDF_TITLE)
  if ($h -ne [IntPtr]::Zero) {
    Start-Sleep -Milliseconds 150  # 창이 다 만들어진 뒤에
    [PengFront]::Front($h, $owner)
    'ok'
    exit
  }
  Start-Sleep -Milliseconds 150
}
'none'
