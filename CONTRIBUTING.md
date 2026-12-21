# Contributing to Konjugate

Ideas, discussions and contributions are welcome. This page says how to report a problem, what a pull request needs and the one formal step: the Contributor Copyright Assignment Agreement. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md), and [GOVERNANCE.md](GOVERNANCE.md) says how decisions are made.

## Reporting bugs and asking for features

Report a bug or ask for a feature in [GitHub issues](https://github.com/zenineasa/Konjugate/issues). For a bug, say which version and platform you use, what you did, what you expected and what happened instead; an example project that shows it helps most. Report a security vulnerability privately as [SECURITY.md](SECURITY.md) describes, not in an issue.

## What a pull request needs

- **Tests.** A change in behaviour comes with a test that shows it: a bug fix with a test that fails without the fix, a new feature with tests of what it does. JavaScript unit tests live in `tests/` and run with `npm test`; the engine's C++ tests run with `npm run test:engine`; changes to the windows are covered by the interaction suite (`npm run test:interaction`). [Development setup](docs/developmentSetup.md) describes each suite.
- **Passing checks.** Run `npm test` and `npm run test:engine` before you open the pull request. A change to code export, FMU export or the engine's numerics also runs `npm run test:release`.
- **No new warnings.** The engine builds with `-Wall -Wextra -Wpedantic` (or `/W4` with MSVC); a pull request adds no new compiler warnings, and none from CodeQL.
- **Style.** Follow [Coding style](docs/codingStyle.md): each source file starts with its copyright line, and documentation and interface text use plain English, without em dashes. Where it says nothing, follow the code around your change. `npm test` checks the parts a test can check.
- **Documentation.** A change that users or add-on developers would notice updates the matching page in `docs/`.

## Small tasks to start with

Issues labelled [good first issue](https://github.com/zenineasa/Konjugate/labels/good%20first%20issue) are small and self-contained: a change in one or two files, with the place to start named in the issue. Translating the interface or the README into your language, or checking a translation marked as not yet reviewed, is another good start ([Translating](docs/translating.md)). Say in the issue that you are taking it, so two people do not do the same work.

## How a pull request is reviewed

The maintainer reviews every pull request before it is merged, usually within a week. The review checks:

- **That it is worth having.** It fits the [roadmap](docs/roadmap.md), or fixes a real problem, and does not make another part worse. A larger change has been discussed in an issue first, as [GOVERNANCE.md](GOVERNANCE.md) describes.
- **That it is correct.** The code does what the pull request says, including at the edges: empty input, a project saved by an older version, the web edition and each platform.
- **That it is tested.** Its tests fail without the change and pass with it, and the checks on the pull request pass: the unit and engine tests (`.github/workflows/tests.yml`), CodeQL and the CLA check.
- **That it is safe.** Nothing crosses a trust boundary in [Assurance case](docs/assuranceCase.md) without being checked: input from a project file, an add-on, the network or a window is validated, and no secret ends up in a file or a log.
- **That it reads well.** It follows [Coding style](docs/codingStyle.md), and documentation that users would notice is updated.

A pull request is accepted when all of these hold and every check passes. Review comments are answered in the pull request; a change the reviewer asks for is made there, and the pull request is reviewed again. The maintainer's own changes go to `master` directly and are checked by the same tests and CodeQL on every push.

## The CLA

Konjugate is licensed under the Mozilla Public License 2.0, and the copyright in everything published in this repository is held by its owner, Zenin Easa Panthakkalakath. To keep it that way, everyone who contributes signs the [Contributor Copyright Assignment Agreement](CLA.md) (the "CLA"), which assigns the copyright in their contributions to the owner. The CLA also gives you a license back to keep using your own work, and it only covers what you actually own. Please read it; it is short.

## How to sign

1. Open a pull request as usual.
2. A bot checks the pull request and, if anyone on it has not signed, comments with the signing instructions and shows a failing `CLA` check.
3. Post the sentence from that comment, exactly as written, as a comment on your pull request: `I have read the Konjugate CLA v1.0 and I hereby sign it.`
4. The check turns green within a minute. You never need to sign again for future pull requests unless the CLA changes. If the check does not update, comment `recheck`.

No account, email or paperwork beyond your GitHub account is needed, and the check must pass before a pull request can be merged.

## Before you sign

- Only sign if you wrote the contribution yourself and are free to assign it. If your employer, school or a client may own it, get their written permission first, or do not contribute.
- If your contribution includes anything you did not write (code copied from elsewhere, generated material), say so in the pull request and name the source and its license. Material under a license that is incompatible with the Mozilla Public License 2.0 cannot be accepted.
- Every commit on the pull request must be authored with an email address that is linked to your GitHub account, because that account is what signs. Otherwise the check fails and asks you to fix it.

## Records and versions

Signatures are recorded in the `cla-signatures` branch of this repository, in `signatures/cla-v<version>.json`, with your GitHub account, the date, the pull request and a hash of the CLA text you signed. The CLA states its version at the top; if it changes materially, the version is raised and contributors are asked to sign the new one on their next pull request, while earlier signatures stay on record against the version they signed.

## Add-ons

Add-ons and plugins that live in their own repositories are not part of this repository and are not covered by the CLA; their authors choose their own terms.
