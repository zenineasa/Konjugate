; Copyright © 2026 Zenin Easa Panthakkalakath
;
; NSIS installer for Konjugate. Parameters are supplied by the Makefile via
; /D command-line defines rather than hard-coded here:
;   APP_NAME, APP_VERSION, APP_ID, SOURCE_DIR, ICON_PATH, LICENSE_PATH,
;   OUTPUT_FILE

!ifndef APP_NAME
  !error "APP_NAME must be defined"
!endif
!ifndef APP_VERSION
  !error "APP_VERSION must be defined"
!endif
!ifndef APP_ID
  !error "APP_ID must be defined"
!endif
!ifndef SOURCE_DIR
  !error "SOURCE_DIR must be defined (packaged application directory)"
!endif
!ifndef ICON_PATH
  !error "ICON_PATH must be defined (.ico file)"
!endif
!ifndef LICENSE_PATH
  !error "LICENSE_PATH must be defined"
!endif
!ifndef OUTPUT_FILE
  !error "OUTPUT_FILE must be defined"
!endif

!cd "../.."

!include "MUI2.nsh"

Name "${APP_NAME}"
OutFile "${OUTPUT_FILE}"
Unicode true
; Solid compression requires NSIS to map the complete Electron payload and has
; repeatedly failed on GitHub's Windows runner while processing app.asar.
; Per-file LZMA avoids that large mmap while retaining compression.
SetCompressor lzma
RequestExecutionLevel admin

InstallDir "$PROGRAMFILES64\${APP_NAME}"
InstallDirRegKey HKLM "Software\${APP_ID}" "InstallDir"

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Zenin Easa Panthakkalakath"

!define MUI_ICON "${ICON_PATH}"
!define MUI_UNICON "${ICON_PATH}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_NAME}.exe"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${LICENSE_PATH}"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"
; The uninstaller's name has the app's in it: the install folder is on PATH (below), where a plain Uninstall.exe would be a command
; named "uninstall" in every shell.
!define UNINSTALLER "Uninstall ${APP_NAME}.exe"
!define POWERSHELL "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"

Section "-Application" SecApp
  SetRegView 64
  SetShellVarContext all
  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*"

  WriteRegStr HKLM "Software\${APP_ID}" "InstallDir" "$INSTDIR"
  Delete "$INSTDIR\Uninstall.exe" ; an earlier version's uninstaller, before it was named for the app
  WriteUninstaller "$INSTDIR\${UNINSTALLER}"

  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_NAME}.exe"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk" "$INSTDIR\${UNINSTALLER}"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_NAME}.exe"

  WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "Publisher" "Zenin Easa Panthakkalakath"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_NAME}.exe"
  WriteRegStr HKLM "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\${UNINSTALLER}"'
  WriteRegStr HKLM "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTALL_KEY}" "NoRepair" 1

  ; Associates .kjt with a Konjugate ProgID so double-clicking a project file opens it.
  WriteRegStr HKCR ".kjt" "" "${APP_ID}.Project"
  WriteRegStr HKCR "${APP_ID}.Project" "" "${APP_NAME} Project"
  WriteRegStr HKCR "${APP_ID}.Project\DefaultIcon" "" "$INSTDIR\resources\kjt.ico"
  WriteRegStr HKCR "${APP_ID}.Project\shell\open\command" "" '"$INSTDIR\${APP_NAME}.exe" "%1"'

  ; Konjugate's packages, add-ons (.kja) and engine plugins (.kjp; src/fileTypes.mjs): its own, as .kjt is. Opened, one is offered for
  ; installing with the review Extensions > Install package... shows.
  WriteRegStr HKCR ".kja" "" "${APP_ID}.Addon"
  WriteRegStr HKCR "${APP_ID}.Addon" "" "Konjugate Add-on"
  WriteRegStr HKCR "${APP_ID}.Addon\DefaultIcon" "" "$INSTDIR\resources\kja.ico"
  WriteRegStr HKCR "${APP_ID}.Addon\shell\open\command" "" '"$INSTDIR\${APP_NAME}.exe" "%1"'
  WriteRegStr HKCR ".kjp" "" "${APP_ID}.Plugin"
  WriteRegStr HKCR "${APP_ID}.Plugin" "" "Konjugate Plugin"
  WriteRegStr HKCR "${APP_ID}.Plugin\DefaultIcon" "" "$INSTDIR\resources\kjp.ico"
  WriteRegStr HKCR "${APP_ID}.Plugin\shell\open\command" "" '"$INSTDIR\${APP_NAME}.exe" "%1"'

  ; SSP and FMU files (src/fileTypes.mjs): Konjugate is one of the programs that opens them (Open with), and takes an extension as its
  ; default only when no program has it; which program opens them stays the person's choice, in Windows' Default apps, which
  ; Settings > General opens at Konjugate's page (registered below under RegisteredApplications).
  WriteRegStr HKCR "${APP_ID}.Ssp" "" "SSP system"
  WriteRegStr HKCR "${APP_ID}.Ssp\DefaultIcon" "" "$INSTDIR\resources\ssp.ico"
  WriteRegStr HKCR "${APP_ID}.Ssp\shell\open\command" "" '"$INSTDIR\${APP_NAME}.exe" "%1"'
  WriteRegStr HKCR ".ssp\OpenWithProgids" "${APP_ID}.Ssp" ""
  ReadRegStr $0 HKCR ".ssp" ""
  StrCmp $0 "" 0 +2
    WriteRegStr HKCR ".ssp" "" "${APP_ID}.Ssp"
  WriteRegStr HKCR "${APP_ID}.Fmu" "" "Functional Mock-up Unit"
  WriteRegStr HKCR "${APP_ID}.Fmu\DefaultIcon" "" "$INSTDIR\resources\fmu.ico"
  WriteRegStr HKCR "${APP_ID}.Fmu\shell\open\command" "" '"$INSTDIR\${APP_NAME}.exe" "%1"'
  WriteRegStr HKCR ".fmu\OpenWithProgids" "${APP_ID}.Fmu" ""
  ReadRegStr $0 HKCR ".fmu" ""
  StrCmp $0 "" 0 +2
    WriteRegStr HKCR ".fmu" "" "${APP_ID}.Fmu"
  WriteRegStr HKLM "Software\${APP_ID}\Capabilities" "ApplicationName" "${APP_NAME}"
  WriteRegStr HKLM "Software\${APP_ID}\Capabilities" "ApplicationDescription" "Graph-native engineering simulation"
  WriteRegStr HKLM "Software\${APP_ID}\Capabilities\FileAssociations" ".kjt" "${APP_ID}.Project"
  WriteRegStr HKLM "Software\${APP_ID}\Capabilities\FileAssociations" ".ssp" "${APP_ID}.Ssp"
  WriteRegStr HKLM "Software\${APP_ID}\Capabilities\FileAssociations" ".fmu" "${APP_ID}.Fmu"
  WriteRegStr HKLM "Software\RegisteredApplications" "${APP_NAME}" "Software\${APP_ID}\Capabilities"

  ; "Open this example" links, konjugate://open?example=... (docs/proposals/openExampleLinks.md): the URL reaches the app as its
  ; argument, at launch or in the second instance the running one hears from.
  WriteRegStr HKCR "konjugate" "" "URL:Konjugate"
  WriteRegStr HKCR "konjugate" "URL Protocol" ""
  WriteRegStr HKCR "konjugate\DefaultIcon" "" "$INSTDIR\${APP_NAME}.exe,0"
  WriteRegStr HKCR "konjugate\shell\open\command" "" '"$INSTDIR\${APP_NAME}.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)' ; SHCNE_ASSOCCHANGED, SHCNF_IDLIST

  ; `konjugate` on PATH, as Homebrew, apt, the snap and the Microsoft Store give it: the command line (docs/engineCli.md) and the MCP
  ; server an AI agent's client starts as `konjugate --cli mcp`, which Claude's plugin for Konjugate names by that command alone. The
  ; folder goes on the machine's PATH, as this install is for every user; packaging/windows/konjugatePath.ps1 says why it is a script.
  ; A failure is reported in the details and does not stop the install: the app works without it.
  InitPluginsDir
  File "/oname=$PLUGINSDIR\konjugatePath.ps1" "packaging\windows\konjugatePath.ps1"
  nsExec::ExecToLog '"${POWERSHELL}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\konjugatePath.ps1" -Add -Folder "$INSTDIR"'
  Pop $0
  StrCmp $0 "0" +2
    DetailPrint "Konjugate's folder could not be put on PATH ($0); start it by its full path, $INSTDIR\${APP_NAME}.exe."
SectionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext all
  InitPluginsDir
  File "/oname=$PLUGINSDIR\konjugatePath.ps1" "packaging\windows\konjugatePath.ps1"
  nsExec::ExecToLog '"${POWERSHELL}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\konjugatePath.ps1" -Remove -Folder "$INSTDIR"'
  Pop $0
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  DeleteRegKey HKLM "${UNINSTALL_KEY}"
  DeleteRegKey HKLM "Software\${APP_ID}"

  DeleteRegKey HKCR "${APP_ID}.Project"
  ; Only reclaim .kjt itself if it still points at this app -- another app may have taken it over.
  ReadRegStr $0 HKCR ".kjt" ""
  StrCmp $0 "${APP_ID}.Project" 0 +2
    DeleteRegKey HKCR ".kjt"
  ; Konjugate's packages: their ProgIDs, and each extension only while it still names Konjugate's.
  DeleteRegKey HKCR "${APP_ID}.Addon"
  ReadRegStr $0 HKCR ".kja" ""
  StrCmp $0 "${APP_ID}.Addon" 0 +2
    DeleteRegKey HKCR ".kja"
  DeleteRegKey HKCR "${APP_ID}.Plugin"
  ReadRegStr $0 HKCR ".kjp" ""
  StrCmp $0 "${APP_ID}.Plugin" 0 +2
    DeleteRegKey HKCR ".kjp"
  ; SSP and FMU files: Konjugate's ProgIDs and Open with entries go; an extension itself only while it still names Konjugate's ProgID.
  DeleteRegValue HKLM "Software\RegisteredApplications" "${APP_NAME}"
  DeleteRegKey HKCR "${APP_ID}.Ssp"
  DeleteRegValue HKCR ".ssp\OpenWithProgids" "${APP_ID}.Ssp"
  ReadRegStr $0 HKCR ".ssp" ""
  StrCmp $0 "${APP_ID}.Ssp" 0 +2
    WriteRegStr HKCR ".ssp" "" ""
  DeleteRegKey HKCR "${APP_ID}.Fmu"
  DeleteRegValue HKCR ".fmu\OpenWithProgids" "${APP_ID}.Fmu"
  ReadRegStr $0 HKCR ".fmu" ""
  StrCmp $0 "${APP_ID}.Fmu" 0 +2
    WriteRegStr HKCR ".fmu" "" ""
  ; The same for konjugate:// links: only while they still open this copy.
  ReadRegStr $0 HKCR "konjugate\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\${APP_NAME}.exe" "%1"' 0 +2
    DeleteRegKey HKCR "konjugate"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
SectionEnd
