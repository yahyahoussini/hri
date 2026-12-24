; HRI's Windows installer (NSIS 3). Built by build.mjs, which passes VERSION, APPDIR, ICON, OUTFILE, SIZE_KB and FILELIST.
;
;   - For the person who runs it, with no administrator password: the program goes to
;     %LOCALAPPDATA%\Programs\HRI, the shop's data to %APPDATA%\HRI (kept on every update and on removal).
;   - A hri-config.json beside the setup file (the seller's contact, his public key) is copied beside HRI.exe.
;   - HRI-Setup.exe /S installs with no window. /D=C:\folder, last, chooses the folder.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"

!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\HRI"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define APPID "ma.hri.caisse"

Name "HRI"
OutFile "${OUTFILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\HRI"
InstallDirRegKey HKCU "Software\HRI" "InstallDir"
!ifdef QUICK
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
  SetCompressorDictSize 64
!endif
ManifestDPIAware true
BrandingText "HRI ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "HRI"
VIAddVersionKey "FileDescription" "HRI Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "HRI"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "Software\HRI"
!define MUI_LANGDLL_REGISTRY_VALUENAME "SetupLanguage"
!define MUI_FINISHPAGE_RUN "$INSTDIR\HRI.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"
!insertmacro MUI_LANGUAGE "Arabic"
!insertmacro MUI_LANGUAGE "English"

LangString S_MAIN ${LANG_FRENCH} "HRI (obligatoire)"
LangString S_MAIN ${LANG_ARABIC} "HRI (إجباري)"
LangString S_MAIN ${LANG_ENGLISH} "HRI (required)"
LangString S_DESK ${LANG_FRENCH} "Icône sur le bureau"
LangString S_DESK ${LANG_ARABIC} "أيقونة على سطح المكتب"
LangString S_DESK ${LANG_ENGLISH} "Desktop icon"
LangString S_AUTO ${LANG_FRENCH} "Ouvrir HRI au démarrage de Windows"
LangString S_AUTO ${LANG_ARABIC} "فتح HRI عند تشغيل ويندوز"
LangString S_AUTO ${LANG_ENGLISH} "Open HRI when Windows starts"
LangString T_OLD ${LANG_FRENCH} "HRI demande Windows 10 ou 11 en 64 bits."
LangString T_OLD ${LANG_ARABIC} "يتطلب HRI ويندوز 10 أو 11 بنظام 64 بت."
LangString T_OLD ${LANG_ENGLISH} "HRI needs 64-bit Windows 10 or 11."
LangString T_OPEN ${LANG_FRENCH} "HRI est ouvert. Fermez sa fenêtre, puis cliquez sur Réessayer."
LangString T_OPEN ${LANG_ARABIC} "برنامج HRI مفتوح. أغلق نافذته ثم اضغط إعادة المحاولة."
LangString T_OPEN ${LANG_ENGLISH} "HRI is open. Close its window, then click Retry."
LangString T_KEPT ${LANG_FRENCH} "HRI est désinstallé. Les données du magasin sont gardées sur cet ordinateur, dans :$\r$\n$APPDATA\HRI"
LangString T_KEPT ${LANG_ARABIC} "تمت إزالة HRI. بيانات المتجر محفوظة على هذا الحاسوب في:$\r$\n$APPDATA\HRI"
LangString T_KEPT ${LANG_ENGLISH} "HRI is uninstalled. The shop's data is kept on this computer, in:$\r$\n$APPDATA\HRI"

; The program must be closed: Windows does not replace a file in use. Its .exe cannot be opened for writing while it runs.
!macro WaitClosed un
Function ${un}WaitClosed
  again:
  IfFileExists "$INSTDIR\HRI.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\HRI.exe" a
  IfErrors open
  FileClose $0
  Goto done
  open:
  IfSilent 0 ask
    SetErrorLevel 5
    Abort
  ask:
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(T_OPEN)" IDRETRY again
  SetErrorLevel 5
  Abort
  done:
FunctionEnd
!macroend
!insertmacro WaitClosed ""
!insertmacro WaitClosed "un."

Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "$(T_OLD)" /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
FunctionEnd

Function un.onInit
  !insertmacro MUI_UNGETLANGUAGE
FunctionEnd

Section "$(S_MAIN)" SecMain
  SectionIn RO
  Call WaitClosed
  SetOutPath "$INSTDIR"
  ; The folder holds only the program: an older version's files go first, the seller's settings file stays.
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${APPDIR}\*.*"
  IfFileExists "$EXEDIR\hri-config.json" 0 +2
    CopyFiles /SILENT "$EXEDIR\hri-config.json" "$INSTDIR\hri-config.json"
  CreateShortCut "$SMPROGRAMS\HRI.lnk" "$INSTDIR\HRI.exe"
  WriteUninstaller "$INSTDIR\Uninstall HRI.exe"
  WriteRegStr HKCU "Software\HRI" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "HRI"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\HRI.exe"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "HRI"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall HRI.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall HRI.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
SectionEnd

Section "$(S_DESK)" SecDesk
  CreateShortCut "$DESKTOP\HRI.lnk" "$INSTDIR\HRI.exe"
SectionEnd

; Same entry as the switch in Réglages › Appareils (Electron names it after the program's id), so the two agree.
Section /o "$(S_AUTO)" SecAuto
  WriteRegStr HKCU "${RUNKEY}" "${APPID}" '"$INSTDIR\HRI.exe"'
SectionEnd

Section "Uninstall"
  Call un.WaitClosed
  Delete "$DESKTOP\HRI.lnk"
  Delete "$SMPROGRAMS\HRI.lnk"
  DeleteRegValue HKCU "${RUNKEY}" "${APPID}"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\HRI"
  ; Only what the installer put there, file by file (uninstall-files.nsh, made by build.mjs): should somebody have
  ; chosen a folder that already held other things, those stay.
  !include "${FILELIST}"
  Delete "$INSTDIR\hri-config.json"
  Delete "$INSTDIR\Uninstall HRI.exe"
  RMDir "$INSTDIR"
  MessageBox MB_OK|MB_ICONINFORMATION "$(T_KEPT)" /SD IDOK
SectionEnd
