<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

<!-- The request for the snapcraft forum's store-requests category (https://forum.snapcraft.io/c/store-requests/19), drafted for the
project's owner to post (docs/proposals/oneCompilerEveryPlatform.md, recommendation 24). Not posted by anyone else, and not by CI. Each
paragraph is one line, as the forum shows it. -->

# konjugate: auto-connect joystick, alsa, removable-media and password-manager-service; browser-support with allow-sandbox

Hello. Konjugate (https://snapcraft.io/konjugate, source at https://github.com/zenineasa/Konjugate, MPL-2.0) is a desktop application for building engineering simulations and digital twins as graphs of components. Its snap moves from classic to **strict** confinement with this revision: the C++ compiler (Zig) and the Python it runs people's programs with are now inside the snap, so it no longer needs the host's toolchains, which was the reason for the classic request in topic 54041. We would like to withdraw that request and ask for the following for the strict snap instead.

## Auto-connection

- **joystick**: people steer a running simulation by hand with a gamepad or a joystick (a throttle, a steering wheel, an excavator's two sticks), bound to a model's parameters in the app (https://github.com/zenineasa/Konjugate/blob/master/docs/proposals/humanInputBinding.md). The app reads them through Chromium's Gamepad API; without the plug it sees no gamepad at all.
- **alsa**: the same steering with MIDI controllers (faders and knobs), which Chromium's Web MIDI reads through the ALSA sequencer. The app plays no sound and does not use audio-playback or audio-record.
- **removable-media**: simulation recordings, exported FMUs (Functional Mock-up Units) and data logs are often moved on USB drives between a lab's computers and the person's own; the file chooser's portal covers a single chosen file, not opening a folder of recordings on a drive.
- **password-manager-service**: the app keeps the API keys of the AI assistant providers a person signs in to in the system keyring through Electron's safeStorage, rather than in a file in their home folder.

Until these are granted, the app tells a person how to connect each plug at the point it matters (for example "In the snap, allow Konjugate to read gamepads: Settings › Apps › Konjugate, or snap connect konjugate:joystick in a terminal" while waiting for a control), and everything else works.

## browser-support with allow-sandbox: true

Konjugate is an Electron application. With allow-sandbox granted, Chromium's own sandbox runs under AppArmor's user-namespace mediation, as it does in the other Electron snaps that have it. Until then its launcher starts Electron with --no-sandbox when the snap cannot create a user namespace (it tries `unshare --user` first), the snap's confinement being the boundary; nothing else depends on it.

## How it is checked

Every release builds the strict snap, installs it with `snap install --dangerous` on Ubuntu 24.04 (x86-64 and arm64) with these plugs connected, and runs inside its confinement: a model with a C++ program built by the snap's Zig and loaded in-process, an FMU exported and run, a Python program importing NumPy installed into the snap's own environment, and the application started headless. The manifest is at https://github.com/zenineasa/Konjugate/blob/master/distribution/snap/snapcraft.yaml.

Thank you for considering it.
