; WSL 에서 만들 때: 제거 프로그램을 wine 대신 Windows 에서 직접 만들므로 출력 경로를 Windows 경로로 (tools/build.sh 가 지정)
!ifdef BUILD_UNINSTALLER
  !undef UNINSTALLER_OUT_FILE
  !define UNINSTALLER_OUT_FILE "$%PENGPDF_UNINSTALLER_OUT%"
!endif

; Windows "기본 앱" 설정 화면에 PengPDF 가 나오도록 등록 (기본 앱 지정 자체는 사용자가 한다)
!macro customInstall
  WriteRegStr SHCTX "Software\PengPDF\Capabilities" "ApplicationName" "PengPDF"
  WriteRegStr SHCTX "Software\PengPDF\Capabilities" "ApplicationDescription" "PDF 보기·인쇄·쪽 편집"
  WriteRegStr SHCTX "Software\PengPDF\Capabilities" "ApplicationIcon" "$INSTDIR\PengPDF.exe,0"
  WriteRegStr SHCTX "Software\PengPDF\Capabilities\FileAssociations" ".pdf" "PengPDF.Document"
  WriteRegStr SHCTX "Software\RegisteredApplications" "PengPDF" "Software\PengPDF\Capabilities"
  WriteRegStr SHCTX "Software\Classes\Applications\PengPDF.exe\SupportedTypes" ".pdf" ""
  WriteRegStr SHCTX "Software\Classes\Applications\PengPDF.exe" "FriendlyAppName" "PengPDF"
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\RegisteredApplications" "PengPDF"
  DeleteRegKey SHCTX "Software\PengPDF\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\PengPDF"
  DeleteRegKey SHCTX "Software\Classes\Applications\PengPDF.exe"
!macroend
