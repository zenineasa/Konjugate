<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->

# Third-party notices

Konjugate may distribute the following third-party software with its native
simulation engine.

## METIS 5.1.0

METIS is used for graph partitioning.

Copyright 1995–2013, Regents of the University of Minnesota

METIS is licensed under the Apache License, Version 2.0. Its upstream notice
is reproduced in `thirdPartyLicenses/metis.txt` and the complete license is
available in `thirdPartyLicenses/apache2.txt`.

Konjugate does not modify METIS source code. On macOS, the distributed
library's dynamic-loader install name may be adjusted solely so the library
can be loaded from the application bundle.

## GKlib (bundled with METIS)

Copyright 1995–2018, Regents of the University of Minnesota

GKlib is licensed under the Apache License, Version 2.0. Its upstream notice
is reproduced in `thirdPartyLicenses/gklib.txt` and the complete license is
available in `thirdPartyLicenses/apache2.txt`.

## Boost.PropertyTree 1.91.0 (and its transitive Boost components)

Copyright Boost.org and individual Boost contributors.

Used for parsing and representing the JSON project document. Every Boost
component this pulls in transitively is licensed under the Boost Software
License, Version 1.0, reproduced in full in
`thirdPartyLicenses/boostSoftwareLicense1.0.txt`.

## Eigen 5.0.1

Copyright Eigen contributors.

Konjugate includes only Eigen's core dense linear algebra headers
(`Eigen/Dense`), used for causal-inference matrix computations. That core is
licensed under the Mozilla Public License, Version 2.0 — the same license as
Konjugate itself. See the repository's own `LICENSE` file for the complete
text; no separate copy is reproduced here. (Eigen's source distribution also
bundles a small number of files under other MPL2-compatible licenses for
optional modules Konjugate does not include; those do not apply here.)

## NLopt 2.11.0

Copyright (c) 2007-2024 Massachusetts Institute of Technology

Used for the derivative-free and gradient-based optimization backends behind
digital-twin parameter tuning. NLopt optionally bundles Luksan-derived
algorithms under the LGPL; Konjugate's build explicitly excludes that
optional feature (`vcpkg.json` requests plain `nlopt`, without the `luksan`
feature), so the library as distributed here is licensed under the plain MIT
License. Its upstream notice, which documents both cases, is reproduced in
`thirdPartyLicenses/nlopt.txt`.

## OpenSSL 3.6.3

Copyright The OpenSSL Project Authors.

Linked into the engine, which checks signatures and digests with its
libcrypto (the release's signed manifest, toolchain archives, kept FMUs).
OpenSSL is licensed under the Apache License, Version 2.0, available in
`thirdPartyLicenses/apache2.txt`.

## Protocol Buffers 6.33.4

Copyright 2008 Google Inc.

Used for the engine report and streaming-event wire formats
(`protocol/engineProtocol.proto`). Licensed under a BSD-3-Clause variant,
reproduced in `thirdPartyLicenses/protobuf.txt`.

## Abseil 20260107.1 (transitive dependency of Protocol Buffers)

Copyright The Abseil Authors.

Not declared directly in `vcpkg.json` — pulled in transitively by protobuf.
Licensed under the Apache License, Version 2.0, available in
`thirdPartyLicenses/apache2.txt`.

## utf8_range 6.33.4 (transitive dependency of Protocol Buffers)

Copyright (c) 2019 Yibo Cai, Copyright 2022 Google LLC

Not declared directly in `vcpkg.json` — pulled in transitively by protobuf.
Licensed under the MIT License, reproduced in
`thirdPartyLicenses/utf8Range.txt`.

## zlib 1.3.2

Copyright (C) 1995-2026 Jean-loup Gailly and Mark Adler

Used for project file compression. Licensed under the zlib License,
reproduced in `thirdPartyLicenses/zlib.txt`.

## Zstandard (zstd) 1.5.7

Copyright (c) Meta Platforms, Inc. and affiliates.

Used by the engine to unpack Konjugate's toolchain archives. Licensed
under the BSD License, reproduced in `thirdPartyLicenses/zstd.txt`.


## Reference FMUs 0.0.42 (Dahlquist and Feedthrough)

The tutorial "Take a model out as an FMU and back" puts two of the FMI
standard's own example FMUs, Dahlquist and Feedthrough (FMI 3.0), in the
person's library to connect them. They are shipped in
`examples/tutorialFmus/`.

Copyright 2026, Modelica Association Project "FMI".

The Reference FMUs are licensed under the 2-Clause BSD license, reproduced in
`thirdPartyLicenses/referenceFmus.txt` and beside the FMUs.

Konjugate does not modify their sources or binaries; the archives it ships
leave out the binaries for platforms Konjugate does not run on (WebAssembly
and 32-bit Windows).

## FMI 2.0.4 and FMI 3.0 headers

`engine/include/fmiStandard/` holds the FMI standard's own C headers (`fmi2Functions.h`, `fmi2FunctionTypes.h` and `fmi2TypesPlatform.h` of FMI 2.0.4; `fmi3Functions.h`, `fmi3FunctionTypes.h` and `fmi3PlatformTypes.h` of FMI 3.0), which an FMU carrying its sources is compiled against when Konjugate builds it on this computer, as FMI 3.0.2 §2.5.1.3 asks of an importer.

Copyright (C) 2008-2011 MODELISAR consortium, 2012-2026 Modelica Association Project "FMI".

They are licensed under the 2-Clause BSD License, reproduced at the top of each header. Konjugate does not modify them.

## PidController.fmu (OpenModelica 1.27.1, Modelica Standard Library 4.1.0)

The example `examples/pidController` ships `PidController.fmu`, made by OpenModelica 1.27.1 from Konjugate's model `PidController.mo`, which is drawn from the Modelica Standard Library 4.1.0's blocks, and keeps it inside `HeatedRoomPid.kjt` beside it. The FMU carries, in its sources and compiled into its binaries, OpenModelica's simulation runtime (offered by its files under the BSD 3-Clause licence, AGPL 3 or the OSMC Public License 1.8 at the recipient's choice, and taken here under the BSD 3-Clause licence), the FMI 2.0 headers (BSD 2-Clause), CLAPACK and BLAS routines (BSD 3-Clause), f2c runtime routines (the AT&T, Lucent and Bellcore notice), cminpack (the Minpack licence) and uthash (BSD). Each licence is reproduced in `thirdPartyLicenses/pidControllerFmu.txt`, with the Modelica Standard Library's (BSD 3-Clause, Modelica Association). How the FMU was made, with the image digest, library version, compilers and the FMU's SHA-256, is in `examples/pidController/README.md`.

## Konjugate's Python: CPython 3.14.10 (python-build-standalone 20261201)

Konjugate's installers carry a relocatable build of CPython from python-build-standalone (Astral), trimmed (no Tcl/Tk, `tkinter`, IDLE, test suites or manual pages, and on Linux no `_dbm` module, so no Berkeley DB), packed as an archive and unpacked into Konjugate's data folder the first time a Python program runs. Konjugate does not modify the files it keeps. The notices below cover what that Python contains; packages a person installs into Konjugate's Python environment later come from PyPI under their own licences and are not distributed by Konjugate.

- **CPython 3.14.10**: Copyright © 2001 Python Software Foundation; All Rights Reserved. Licensed under the Python Software Foundation License Version 2 (with the earlier BeOpen, CNRI and CWI licences it carries). The complete text is in `thirdPartyLicenses/python/cpython.txt`, and in the Python itself as `lib/python3.14/LICENSE.txt` (`Lib/LICENSE.txt` on Windows).
- **pip 26.3**: Copyright © 2008-present The pip developers. MIT License, in `thirdPartyLicenses/python/pip.txt`. pip vendors other packages, each under its own licence (MIT, Apache-2.0, BSD); their notices are kept inside the Python, in `site-packages/pip/_vendor/`.
- **OpenSSL 3.5.10**: Apache License, Version 2.0, in `thirdPartyLicenses/python/openssl.txt` and `thirdPartyLicenses/apache2.txt`.
- **SQLite 3.54.1**: public domain, `thirdPartyLicenses/python/sqlite.txt`.
- **libffi**: MIT License, `thirdPartyLicenses/python/libffi.txt`.
- **Expat 2.11.0**: MIT License, `thirdPartyLicenses/python/expat.txt`.
- **mpdecimal 4.0.0**: BSD-2-Clause, `thirdPartyLicenses/python/mpdecimal.txt`.
- **XZ Utils (liblzma)**: 0BSD, `thirdPartyLicenses/python/liblzma.txt`.
- **bzip2**: bzip2-1.0.6 licence, `thirdPartyLicenses/python/bzip2.txt`.
- **zlib** and **zlib-ng**: zlib License, `thirdPartyLicenses/python/zlib.txt` and `thirdPartyLicenses/python/zlibNg.txt`.
- **Zstandard**: BSD-3-Clause, `thirdPartyLicenses/python/zstd.txt`.
- **libedit** (macOS and Linux): BSD-3-Clause, `thirdPartyLicenses/python/libedit.txt`.
- **ncurses** (macOS and Linux): X11 licence, `thirdPartyLicenses/python/ncurses.txt`.
- **libuuid** (Linux): BSD-3-Clause, `thirdPartyLicenses/python/libuuid.txt`.

Each component is in the Python only on the platforms whose build uses it. python-build-standalone's own build scripts (Mozilla Public License 2.0) are not part of what is shipped.

## Zig 0.17.1 (Konjugate's compiler)

Copyright (c) Zig contributors.

Konjugate carries Zig, trimmed to what it builds with, as its own C and C++ compiler (docs/proposals/oneCompilerEveryPlatform.md). Zig, its standard library and its compiler_rt are licensed under the MIT License, reproduced in `thirdPartyLicenses/zig.txt`. Parts of compiler_rt are ported from LLVM's compiler-rt (below) and from musl, whose MIT License is reproduced in `thirdPartyLicenses/musl.txt`.

## LLVM, Clang and LLD (inside the Zig executable); libc++, libc++abi and libunwind

Copyright the LLVM Project contributors.

Licensed under the Apache License, Version 2.0 with LLVM Exceptions, reproduced in `thirdPartyLicenses/llvm.txt` (libc++'s copy; libc++abi's and libunwind's differ only in naming their own library). Zig's release carries no licence file for the LLVM inside its executable; this is it. By the LLVM Exceptions, the parts of libc++, libc++abi, libunwind and compiler-rt that a program built with them contains need no notice.

## mingw-w64 (the Windows C runtime Zig builds against)

Copyright (c) 2009 - 2013 by the mingw-w64 project, and the authors named in its files.

Licensed under the Zope Public License 2.1, with parts in the public domain or under BSD-style and MIT licences, reproduced in `thirdPartyLicenses/mingwW64.txt` together with the notices of gdtoa (Lucent Technologies) and winpthreads, which a Windows binary built by Zig may contain.

## The GNU C Library's headers and ABI lists

Copyright the Free Software Foundation and the authors named in its files.

Zig carries glibc's headers and lists of its symbols, never the library itself: what it builds for Linux links the computer's own glibc. Licensed under the GNU Lesser General Public License 2.1 or later, reproduced in `thirdPartyLicenses/lgpl2.1.txt`, with the further notices of `thirdPartyLicenses/glibc.txt` (glibc's own LICENSES file).

## macOS headers and libSystem stubs

Copyright Apple Inc. and the authors named in its files.

Zig carries the macOS headers and a text stub of libSystem so it can build for macOS without Xcode. Each header carries its own licence, most the Apple Public Source License 2.0, reproduced in `thirdPartyLicenses/apsl2.txt`, others BSD-style or Apache 2.0; none is modified.

Four of them carry Apple's copyright line but no licence text of their own, and come from Apple's open-source releases, whose repositories carry the Apple Public Source License 2.0 at their root ([xnu](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/APPLE_LICENSE), [Libc](https://github.com/apple-oss-distributions/Libc/blob/Libc-1752.120.2/APPLE_LICENSE)): `arm/_limits.h`, `arm/signal.h` and `arm/_types.h` are xnu's [`bsd/arm/_limits.h`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/arm/_limits.h), [`bsd/arm/signal.h`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/arm/signal.h) and [`bsd/arm/_types.h`](https://github.com/apple-oss-distributions/xnu/blob/xnu-12377.121.6/bsd/arm/_types.h) (the last as xnu installs it, its kernel-only lines removed), and `stdint.h` is Libc's [`include/stdint.h`](https://github.com/apple-oss-distributions/Libc/blob/Libc-1752.120.2/include/stdint.h).
