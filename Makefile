# Copyright © 2026-2027 Zenin Easa Panthakkalakath

dmgBackgroundPng := assets/dmgBackground.png
iconDir := assets/icons
pngDir := $(iconDir)/png
pngSizes := 16 24 32 48 64 128 256 512 1024
pngIcons := $(addprefix $(pngDir)/,$(addsuffix .png,$(pngSizes)))
appName := Konjugate
appId := com.konjugate
# Reverse-DNS desktop-file/AppStream id -- Flatpak and AppStream both require the .desktop file's
# basename (and, conventionally, its Icon= value) to equal this exactly.
desktopId := com.konjugate.Konjugate
appVersion := $(shell node -p "require('./package.json').version")
packageDir := out/package
releaseDir := out/release
msixDir := out/msix
enginePackageDir := out/packageResources/engine
ifeq ($(OS),Windows_NT)
	hostSystem := Windows
	ifeq ($(PROCESSOR_ARCHITEW6432),AMD64)
		hostMachine := x86_64
	else ifeq ($(PROCESSOR_ARCHITEW6432),ARM64)
		hostMachine := arm64
	else ifeq ($(PROCESSOR_ARCHITECTURE),AMD64)
		hostMachine := x86_64
	else ifeq ($(PROCESSOR_ARCHITECTURE),ARM64)
		hostMachine := arm64
	else
		hostMachine := $(PROCESSOR_ARCHITECTURE)
	endif
else
	hostSystem := $(shell uname -s)
	hostMachine := $(shell uname -m)
endif
# macOS signing and notarization (docs/releasePackaging.md, "Signing (macOS)"): a Developer ID Application identity, as
# `security find-identity -v -p codesigning` names it, and either a notarytool keychain profile or an App Store Connect API key
# (the .p8 file, its key id and the team's issuer id). All empty: the app is signed ad hoc and not notarized.
macSignIdentity ?=
appleNotaryProfile ?=
appleNotaryKey ?=
appleNotaryKeyId ?=
appleNotaryIssuer ?=
# Embedded into the AppImage so AppImageUpdate and similar tools can find newer releases; the
# glob has to keep matching the .zsync file distributableLinux publishes next to the AppImage.
# Set it to empty to build an AppImage without update information (and without needing zsyncmake).
appImageUpdateInformation ?= gh-releases-zsync|zenineasa|Konjugate|latest|$(appName)-*-$(appImageArch).AppImage.zsync

.DEFAULT_GOAL := build

ifeq ($(hostMachine),x86_64)
	hostArch := x64
	appImageArch := x86_64
else ifeq ($(hostMachine),AMD64)
	hostArch := x64
	appImageArch := x86_64
else ifeq ($(hostMachine),amd64)
	hostArch := x64
	appImageArch := x86_64
else ifeq ($(hostMachine),ARM64)
	hostArch := arm64
	appImageArch := aarch64
else ifeq ($(hostMachine),aarch64)
	hostArch := arm64
	appImageArch := aarch64
else ifeq ($(hostMachine),arm64)
	hostArch := arm64
	appImageArch := aarch64
else ifeq ($(hostMachine),x86)
	hostArch := ia32
	appImageArch := i686
else ifeq ($(hostMachine),i386)
	hostArch := ia32
	appImageArch := i686
else ifeq ($(hostMachine),i486)
	hostArch := ia32
	appImageArch := i686
else ifeq ($(hostMachine),i586)
	hostArch := ia32
	appImageArch := i686
else ifeq ($(hostMachine),i686)
	hostArch := ia32
	appImageArch := i686
else ifeq ($(hostMachine),ia32)
	hostArch := ia32
	appImageArch := i686
else
	hostArch := $(hostMachine)
	appImageArch := $(hostMachine)
endif
# AppImage naming convention: no platform in the name (every AppImage is for Linux), and the
# architecture spelled the way `uname -m` does -- e.g. Konjugate-1.0.0-x86_64.AppImage.
appImageName := $(appName)-$(appVersion)-$(appImageArch).AppImage

ifeq ($(hostSystem),Darwin)
	hostPlatform := darwin
	export MACOSX_DEPLOYMENT_TARGET ?= 15.0
else ifeq ($(hostSystem),Linux)
	hostPlatform := linux
else ifeq ($(hostSystem),Windows)
	hostPlatform := win32
else ifneq (,$(filter MINGW% MSYS% CYGWIN%,$(hostSystem)))
	hostPlatform := win32
else
	hostPlatform := unsupported
endif

ifeq ($(OS),Windows_NT)
	RM := node -e "const fs=require('fs'); for (const p of process.argv.slice(1)) fs.rmSync(p, {recursive: true, force: true});"
	RM_F := node -e "const fs=require('fs'); for (const p of process.argv.slice(1)) fs.rmSync(p, {force: true});"
	MKDIR := node -e "const fs=require('fs'); fs.mkdirSync(process.argv[1], {recursive: true});"
	CP := node -e "const fs=require('fs'); fs.copyFileSync(process.argv[1], process.argv[2]);"
	CP_R := node -e "const fs=require('fs'); fs.cpSync(process.argv[1], process.argv[2], {recursive: true});"
	PYTHON := python
else
	RM := rm -rf
	RM_F := rm -f
	MKDIR := mkdir -p
	CP := cp
	CP_R := cp -R
	PYTHON := python3
endif

.PHONY: \
	icons iconsPng iconsWindows iconsMacos iconsWeb \
	engine \
	installDependencies checkPackaging packageApp packageMacos packageWindows packageLinux \
	distributable distributableMacos distributableWindows distributableWindowsPortable distributableWindowsMsix distributableLinux distributableLinuxDeb createDeb \
	verifyPackagedEngine verifyPackagedCli verifyPackagedInteraction verifyPackage \
	engineArchive verifyEngineArchive engineWheel verifyEngineWheel \
	build cleanPackage clean

build: icons
	@$(MAKE) distributable

icons: iconsPng iconsWindows iconsWeb

ifeq ($(hostPlatform),darwin)
icons: iconsMacos
endif

# The PNGs rendered from SVG (assets/icons/png, appleTouchIcon.png, msix/ and assets/dmgBackground.png) are committed, so no
# build needs rsvg-convert (librsvg), whose Homebrew packages no longer come prebuilt for Intel Macs. After changing
# assets/icon.svg or assets/dmgBackground.svg, render them again with rsvg-convert at the sizes their file names give
# (dmgBackground.png at 1400x900, then sips --setProperty dpiWidth 144 --setProperty dpiHeight 144 so Finder treats it
# as retina) and commit them.
iconsPng: $(pngIcons) $(iconDir)/app.png

$(iconDir)/app.png: $(pngDir)/512.png
	$(CP) $< $@

iconsWindows: $(iconDir)/app.ico

$(iconDir)/app.ico: $(pngIcons) scripts/pngToIco.py
	$(PYTHON) scripts/pngToIco.py \
		$(pngDir)/16.png \
		$(pngDir)/24.png \
		$(pngDir)/32.png \
		$(pngDir)/48.png \
		$(pngDir)/64.png \
		$(pngDir)/128.png \
		$(pngDir)/256.png \
		--output $@

iconsMacos: $(iconDir)/app.icns

$(iconDir)/app.icns: $(pngIcons) scripts/pngToIcns.mjs
	node scripts/pngToIcns.mjs \
		--icons=$(pngDir) \
		--output=$@

iconsWeb: $(iconDir)/favicon.ico $(iconDir)/favicon16.png $(iconDir)/favicon32.png $(iconDir)/appleTouchIcon.png

$(iconDir)/favicon.ico: $(pngIcons) scripts/pngToIco.py
	$(PYTHON) scripts/pngToIco.py \
		$(pngDir)/16.png \
		$(pngDir)/32.png \
		$(pngDir)/48.png \
		--output $@

$(iconDir)/favicon16.png: $(pngDir)/16.png
	$(CP) $< $@

$(iconDir)/favicon32.png: $(pngDir)/32.png
	$(CP) $< $@

installDependencies:
	@node -e "try { require('@electron/packager'); } catch (e) { const fs = require('fs'); const cmd = fs.existsSync('package-lock.json') ? 'npm ci' : 'npm install'; require('child_process').execSync(cmd, { stdio: 'inherit' }); }"

checkPackaging: installDependencies
	@node -e "try { require('@electron/packager'); } catch (e) { console.error('Electron Packager installation failed.'); process.exit(1); }"

engine: installDependencies
	node scripts/setupDevelopment.mjs
	node scripts/buildEngine.mjs --install

# Experimental web build (docs/proposals/webEdition.md) -- entirely separate from the desktop
# `engine` target above and never a dependency of it, since ordinary desktop development has no
# use for a WASM toolchain.
setupWeb: installDependencies
	node scripts/setupWebBuild.mjs

buildWeb: setupWeb
	node scripts/buildWebEngine.mjs

buildWebThreads: setupWeb
	node scripts/buildWebEngine.mjs threads

buildWebShell: buildWeb
	node scripts/buildWebShell.mjs

buildWebShellThreads: buildWebThreads
	node scripts/buildWebShell.mjs threads

serveWebShell:
	node scripts/serveWebShell.mjs

serveWebShellThreads:
	node scripts/serveWebShell.mjs threads

packageApp:
ifeq ($(hostPlatform),darwin)
	@$(MAKE) packageMacos
else ifeq ($(hostPlatform),win32)
	@$(MAKE) packageWindows
else ifeq ($(hostPlatform),linux)
	@$(MAKE) packageLinux
else
	@echo "Unsupported packaging host: $(hostSystem)"
	@exit 1
endif

verifyPackagedEngine: packageApp
	node scripts/testPackagedEngine.mjs

# The command-line tests (tests/cliMode.e2e.mjs, `--cli mcp` among them) with the packaged app's own executable.
verifyPackagedCli: packageApp
	node scripts/testPackagedCli.mjs

# Packages the app again with the --interaction-test runner bundled in (scripts/bundlePackagedApp.mjs),
# which a package for users leaves out, so run it after anything that ships out/package. The variable is
# given on make's command line, which puts it in the recipes' environment on every shell, cmd.exe included.
verifyPackagedInteraction:
	$(MAKE) packageApp KONJUGATE_PACKAGE_INTERACTION_TESTS=1
	node scripts/runPackagedInteractionTests.mjs

verifyPackage: verifyPackagedEngine verifyPackagedCli verifyPackagedInteraction

packageMacos: checkPackaging iconsMacos engine
	node scripts/packageElectron.mjs darwin $(hostArch) $(appVersion) $(iconDir)/app.icns $(appName) $(appId)
	node scripts/checkThirdPartyNoticeCoverage.mjs
	node scripts/verifyPackagingNotices.mjs \
		$(packageDir)/$(appName)-darwin-$(hostArch)/$(appName).app/Contents/Resources
	node scripts/verifyPackagedRegistry.mjs $(packageDir)/$(appName)-darwin-$(hostArch)/$(appName).app/Contents/Resources

packageWindows: checkPackaging iconsWindows engine
	node scripts/packageElectron.mjs win32 $(hostArch) $(appVersion) $(iconDir)/app.ico $(appName)
	node scripts/checkThirdPartyNoticeCoverage.mjs
	node scripts/verifyPackagingNotices.mjs \
		$(packageDir)/$(appName)-win32-$(hostArch)/resources
	node scripts/verifyPackagedRegistry.mjs $(packageDir)/$(appName)-win32-$(hostArch)/resources

packageLinux: checkPackaging iconsPng engine
	node scripts/packageElectron.mjs linux $(hostArch) $(appVersion) $(iconDir)/app.png $(appName)
	node scripts/checkThirdPartyNoticeCoverage.mjs
	node scripts/verifyPackagingNotices.mjs \
		$(packageDir)/$(appName)-linux-$(hostArch)/resources
	node scripts/verifyPackagedRegistry.mjs $(packageDir)/$(appName)-linux-$(hostArch)/resources

distributable:
ifeq ($(hostPlatform),darwin)
	@$(MAKE) distributableMacos
else ifeq ($(hostPlatform),win32)
	@$(MAKE) distributableWindows
else ifeq ($(hostPlatform),linux)
	@$(MAKE) distributableLinux
else
	@echo "Unsupported distribution host: $(hostSystem)"
	@exit 1
endif

# The engine on its own (docs/proposals/engineCommandLine.md, stage 6): konjugate-engine-<version>-<platform>.tar.gz (.zip on Windows) in
# out/release, from the engine `make engine` installs (scripts/packEngineArchive.mjs). On macOS it is signed with macSignIdentity and
# notarized with the same App Store Connect key or keychain profile as the app when they are set, and signed ad hoc when they are not.
engineArchive: engine
	node scripts/packEngineArchive.mjs --version $(appVersion) \
		$(if $(and $(filter Darwin,$(hostSystem)),$(strip $(macSignIdentity))),--mac-sign-identity "$(macSignIdentity)") \
		$(if $(and $(filter Darwin,$(hostSystem)),$(strip $(macSignIdentity)),$(strip $(appleNotaryKey))),--notary-key "$(appleNotaryKey)" --notary-key-id "$(appleNotaryKeyId)" --notary-issuer "$(appleNotaryIssuer)") \
		$(if $(and $(filter Darwin,$(hostSystem)),$(strip $(macSignIdentity)),$(strip $(appleNotaryProfile)),$(if $(strip $(appleNotaryKey)),,x)),--notary-profile "$(appleNotaryProfile)")
	node scripts/verifyPackagingNotices.mjs --engine-archive out/engineArchive/konjugate-engine-$(appVersion)-$(hostPlatform)-$(hostArch)

# The archive unpacked into a fresh folder and run with no Node and no app (scripts/smokeTestEngineArchive.sh). On macOS and Linux programs and
# FMUs too, built with the computer's C++ compiler and Python from the system's own folders; Windows has none there (MSVC and MinGW are found
# from a Developer Command Prompt's PATH, which the check leaves out), so it runs the plain example only.
verifyEngineArchive:
	bash scripts/smokeTestEngineArchive.sh out/release/konjugate-engine-$(appVersion)-$(hostPlatform)-$(hostArch)$(if $(filter win32,$(hostPlatform)),.zip,.tar.gz) \
		--projects . $(if $(filter win32,$(hostPlatform)),,--programs --fmus) $(if $(and $(filter Darwin,$(hostSystem)),$(strip $(macSignIdentity))),--developer-id)

# The pip package (docs/proposals/engineCommandLine.md, stage 8): konjugate-<version>-py3-none-<tag>.whl in out/wheels, the Python API with the
# engine engineArchive staged, signed as it is (scripts/packEngineWheel.mjs), its notices, licence and RECORD checked. Run engineArchive first:
# not a prerequisite, so the release packs (and notarizes) the engine once.
engineWheel:
	node scripts/packEngineWheel.mjs --version $(appVersion)
	node scripts/verifyPackagingNotices.mjs --wheel out/wheels/konjugate-$(appVersion)-py3-none-*.whl

# The wheel installed into a fresh virtual environment with no index, and the package's tests run against it (scripts/smokeTestEngineWheel.sh).
verifyEngineWheel:
	bash scripts/smokeTestEngineWheel.sh out/wheels/konjugate-$(appVersion)-py3-none-*.whl --projects . --python $(PYTHON)

# Konjugate's own toolchains (docs/proposals/oneCompilerEveryPlatform.md, Part D): every pin in src/toolchainPins.mjs for this computer,
# fetched, checked, trimmed and packed into out/packageResources/toolchains, which scripts/packageElectron.mjs then carries. Not part of
# `distributable`: the release runs it when the repository variable SHIP_KONJUGATE_TOOLCHAINS is 'true'.
.PHONY: toolchains
toolchains:
	node scripts/packToolchains.mjs --all $(if $(and $(filter Darwin,$(hostSystem)),$(strip $(macSignIdentity))),--mac-sign-identity "$(macSignIdentity)")

# Staples a notarization ticket, tried again on failure (the ticket comes over the network): five tries, 20 s apart.
# In a subshell, so a last failure only fails the command (and a fallback after || still runs), not the whole recipe line.
staple = ( for attempt in 1 2 3 4 5; do xcrun stapler staple "$(1)" && exit 0; [ $$attempt = 5 ] || { echo "Stapling failed; trying again in 20 s."; sleep 20; }; done; exit 1 )

distributableMacos: packageMacos $(iconDir)/app.icns $(dmgBackgroundPng)
	@command -v create-dmg >/dev/null 2>&1 || { echo "create-dmg is required to create a DMG (brew install create-dmg)."; exit 1; }
	@mkdir -p $(releaseDir)/dmg
	rm -rf $(releaseDir)/dmg/$(appName).app $(releaseDir)/dmg/Applications
	cp -R $(packageDir)/$(appName)-darwin-$(hostArch)/$(appName).app $(releaseDir)/dmg/
ifneq ($(strip $(macSignIdentity)),)
	# Every piece of code inside out, with the hardened runtime, a timestamp and its own entitlements (the engine's lets it load the
	# programs and FMUs built on the person's computer).
	node scripts/signMacApp.mjs $(releaseDir)/dmg/$(appName).app --identity "$(macSignIdentity)"
else
	for f in $(releaseDir)/dmg/$(appName).app/Contents/Resources/engine/konjugateEngine \
	         $(releaseDir)/dmg/$(appName).app/Contents/Resources/engine/libmetis.dylib; do \
		[ -f "$$f" ] && codesign --force --sign - "$$f"; \
	done; true
	codesign \
		--deep \
		--force \
		--sign - \
		$(releaseDir)/dmg/$(appName).app
endif
	# A valid signature, ad hoc or Developer ID (codesign -dv describes the two differently, so its output is not read).
	codesign --verify --strict $(releaseDir)/dmg/$(appName).app/Contents/Resources/engine/konjugateEngine \
		|| { echo "konjugateEngine is not signed inside the packaged app."; exit 1; }
	@if [ -f $(releaseDir)/dmg/$(appName).app/Contents/Resources/engine/libmetis.dylib ]; then \
		codesign --verify --strict $(releaseDir)/dmg/$(appName).app/Contents/Resources/engine/libmetis.dylib \
			|| { echo "libmetis.dylib is not signed inside the packaged app."; exit 1; }; \
	fi
	rm -f $(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg
	create-dmg \
		--volname "$(appName)" \
		--volicon $(iconDir)/app.icns \
		--background $(dmgBackgroundPng) \
		--window-size 700 450 \
		--icon-size 128 \
		--icon "$(appName).app" 190 240 \
		--hide-extension "$(appName).app" \
		--app-drop-link 510 240 \
		--no-internet-enable \
		--format UDZO \
		$(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg \
		$(releaseDir)/dmg
ifneq ($(strip $(macSignIdentity)),)
	codesign --force --timestamp --sign "$(macSignIdentity)" $(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg
endif
ifneq ($(strip $(appleNotaryProfile)$(appleNotaryKey)),)
	@test -n "$(macSignIdentity)" || { echo "macSignIdentity is required when notarizing."; exit 1; }
	# Notarized as one DMG, which covers the app inside it; the ticket is stapled to the DMG, so it opens without a network check.
	xcrun notarytool submit \
		$(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg \
		$(if $(strip $(appleNotaryKey)),--key "$(appleNotaryKey)" --key-id "$(appleNotaryKeyId)" --issuer "$(appleNotaryIssuer)",--keychain-profile "$(appleNotaryProfile)") \
		--wait
	# The stapler fetches the ticket from Apple's servers: a network fault on the build machine (the v3.0.4 release's Intel build could
	# not resolve api.apple-cloudkit.com once, after notarization was accepted) is tried again, five times in all, 20 s apart.
	$(call staple,$(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg)
	xcrun stapler validate $(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg
	spctl --assess --type open --context context:primary-signature --verbose=2 $(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg
	# The ZIP a copy installed from the DMG updates itself from (docs/proposals/autoUpdates.md, macOS): the same app, its own ticket
	# stapled so it opens without a network check. Notarizing the DMG recorded the app's code too; if Apple has no ticket for it alone,
	# the ZIP is submitted by itself. ditto keeps the signature, extended attributes and symbolic links as codesign left them.
	rm -f $(releaseDir)/$(appName)-$(appVersion)-macos-$(hostArch).zip
	$(call staple,$(releaseDir)/dmg/$(appName).app) || { 		ditto -c -k --sequesterRsrc --keepParent $(releaseDir)/dmg/$(appName).app $(releaseDir)/$(appName)-$(appVersion)-macos-$(hostArch).zip && 		xcrun notarytool submit $(releaseDir)/$(appName)-$(appVersion)-macos-$(hostArch).zip \
			$(if $(strip $(appleNotaryKey)),--key "$(appleNotaryKey)" --key-id "$(appleNotaryKeyId)" --issuer "$(appleNotaryIssuer)",--keychain-profile "$(appleNotaryProfile)") --wait && 		$(call staple,$(releaseDir)/dmg/$(appName).app); }
	xcrun stapler validate $(releaseDir)/dmg/$(appName).app
	spctl --assess --type execute --verbose=2 $(releaseDir)/dmg/$(appName).app
	rm -f $(releaseDir)/$(appName)-$(appVersion)-macos-$(hostArch).zip
	ditto -c -k --sequesterRsrc --keepParent $(releaseDir)/dmg/$(appName).app $(releaseDir)/$(appName)-$(appVersion)-macos-$(hostArch).zip
	@echo "Created $(releaseDir)/$(appName)-$(appVersion)-macos-$(hostArch).zip"
endif
	rm -rf $(releaseDir)/dmg
	@echo "Created $(releaseDir)/$(appName)-$(appVersion)-$(hostArch).dmg"

distributableWindows: packageWindows
	@where makensis >nul 2>nul || (echo makensis is required to create the Windows installer - please install NSIS. && exit 1)
	@$(MKDIR) $(releaseDir)
	makensis \
		-DAPP_NAME=$(appName) \
		-DAPP_VERSION=$(appVersion) \
		-DAPP_ID=$(appId) \
		-DSOURCE_DIR=$(packageDir)/$(appName)-win32-$(hostArch) \
		-DICON_PATH=$(iconDir)/app.ico \
		-DLICENSE_PATH=LICENSE \
		-DOUTPUT_FILE=$(releaseDir)/$(appName)-$(appVersion)-$(hostArch)-setup.exe \
		packaging/windows/installer.nsi
	@echo "Created $(releaseDir)/$(appName)-$(appVersion)-$(hostArch)-setup.exe"

distributableWindowsPortable: packageWindows
	@$(MKDIR) $(releaseDir)
	$(PYTHON) scripts/createZip.py \
		$(packageDir)/$(appName)-win32-$(hostArch) \
		$(releaseDir)/$(appName)-$(appVersion)-windows-$(hostArch).zip
	@echo "Created $(releaseDir)/$(appName)-$(appVersion)-windows-$(hostArch).zip"

# Unsigned MSIX for the Microsoft Store (spike) -- see scripts/createMsixPackage.mjs. Not part of
# `distributable`: it needs Partner Center identity values to be Store-ready.
distributableWindowsMsix: packageWindows
	node scripts/createMsixPackage.mjs $(packageDir)/$(appName)-win32-$(hostArch) $(msixDir)/$(appName)-$(appVersion)-$(hostArch).msix $(hostArch)

distributableLinux: packageLinux
	@command -v appimagetool >/dev/null 2>&1 || { echo "appimagetool is required to create an AppImage."; exit 1; }
	rm -rf $(releaseDir)/$(appName).AppDir
	@mkdir -p $(releaseDir)/$(appName).AppDir/usr/lib/konjugate
	cp -R $(packageDir)/$(appName)-linux-$(hostArch)/. $(releaseDir)/$(appName).AppDir/usr/lib/konjugate/
	cp packaging/linux/AppRun $(releaseDir)/$(appName).AppDir/AppRun
	cp packaging/linux/$(desktopId).desktop $(releaseDir)/$(appName).AppDir/$(desktopId).desktop
	cp $(iconDir)/app.png $(releaseDir)/$(appName).AppDir/$(desktopId).png
	cp $(iconDir)/app.png $(releaseDir)/$(appName).AppDir/.DirIcon
	@$(MKDIR) $(releaseDir)/$(appName).AppDir/usr/share/metainfo
	cp packaging/linux/$(desktopId).metainfo.xml $(releaseDir)/$(appName).AppDir/usr/share/metainfo/$(desktopId).metainfo.xml
	@# The committed file's own <release>/screenshot tag are only ever a last-known-good snapshot --
	@# this always overwrites them with the version actually being packaged right now and today's
	@# date, so the copy embedded in the AppImage can never go stale the way it did once already
	@# (see distribution/snap/snapcraft.yaml's adopt-info/override-pull comment: a hardcoded version
	@# there went stale within one release too). The screenshot URL specifically needs an
	@# already-pushed tag to resolve, which this build is guaranteed to have -- release.yml only
	@# reaches this step after the triggering tag push.
	sed -i \
		-e 's#<release version="[^"]*" date="[^"]*" />#<release version="$(appVersion)" date="$(shell date +%Y-%m-%d)" />#' \
		-e 's#\(raw\.githubusercontent\.com/zenineasa/Konjugate/\)v[0-9.]*\(/\)#\1v$(appVersion)\2#' \
		$(releaseDir)/$(appName).AppDir/usr/share/metainfo/$(desktopId).metainfo.xml
	chmod +x $(releaseDir)/$(appName).AppDir/AppRun
ifneq ($(strip $(appImageUpdateInformation)),)
	rm -f $(appImageName).zsync $(releaseDir)/$(appImageName).zsync
	ARCH=$(appImageArch) appimagetool \
		--updateinformation "$(appImageUpdateInformation)" \
		$(releaseDir)/$(appName).AppDir \
		$(releaseDir)/$(appImageName)
	@# zsyncmake writes the .zsync into the working directory, not next to the AppImage.
	@if [ -f $(appImageName).zsync ]; then mv $(appImageName).zsync $(releaseDir)/; fi
	@test -f $(releaseDir)/$(appImageName).zsync || { echo "appimagetool did not produce $(appImageName).zsync - install zsyncmake (the zsync package), or set appImageUpdateInformation= to skip update information."; exit 1; }
else
	ARCH=$(appImageArch) appimagetool \
		$(releaseDir)/$(appName).AppDir \
		$(releaseDir)/$(appImageName)
endif
	rm -rf $(releaseDir)/$(appName).AppDir
	@echo "Created $(releaseDir)/$(appImageName)"
	@$(MAKE) createDeb

# The .deb for Debian and Ubuntu, wrapped from the same package folder as the AppImage. Needs dpkg-deb.
distributableLinuxDeb: packageLinux
	@$(MAKE) createDeb

# Only the wrapping, for distributableLinux, which has just packaged the app itself.
createDeb:
	@command -v dpkg-deb >/dev/null 2>&1 || { echo "dpkg-deb is required to create a .deb (install dpkg-dev, or build on Debian or Ubuntu)."; exit 1; }
	node scripts/createDebPackage.mjs $(packageDir)/$(appName)-linux-$(hostArch) $(releaseDir) $(hostArch)

cleanPackage:
	$(RM) $(packageDir) $(releaseDir)

cleanVCPKG:
	$(RM) .tools/vcpkg/buildtrees
	$(RM) .tools/vcpkg/packages

cleanWorkspace:
	$(RM) node_modules
	$(RM) package-lock.json
	$(RM) out
	$(RM) scripts/__pycache__

clean: cleanPackage cleanVCPKG cleanWorkspace
