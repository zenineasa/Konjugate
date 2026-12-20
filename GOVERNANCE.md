<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Governance

Konjugate is run by a single maintainer, who makes the final decision on what goes into it and when it is released. This page says how decisions are made, who does what and how that changes as the project grows.

## Roles

| Role | Who | Responsibilities |
| :--- | :--- | :--- |
| Maintainer | Zenin Easa Panthakkalakath ([@zenineasa](https://github.com/zenineasa)) | Sets the direction ([Roadmap](docs/roadmap.md)). Reviews and merges pull requests. Answers issues. Cuts releases. Responds to vulnerability reports as [SECURITY.md](SECURITY.md) describes. Enforces the [Code of Conduct](CODE_OF_CONDUCT.md). Holds the repository's administrator rights, the signing keys, the domains and the store accounts. |
| Contributor | Anyone whose pull request is merged | Follows [CONTRIBUTING.md](CONTRIBUTING.md): tests with every change, the [coding style](docs/codingStyle.md) and a signed contributor licence agreement ([CLA.md](CLA.md)). |
| Translator | Anyone who translates the app or the README | Keeps a language's text faithful to the English, as [Translating](docs/translating.md) describes. A language is marked as not yet reviewed until a fluent speaker has signed it off. |
| Reporter | Anyone who opens an issue or reports a vulnerability | Describes the problem so it can be reproduced. Keeps a vulnerability private until its fix is released. |
| Add-on author | Anyone who publishes an add-on, plugin or toolbox | Maintains it in its own repository and answers its own issues. Konjugate's maintainer decides only what the app itself accepts, such as a registry prefix ([Package registry](docs/registry.md)). |

## How decisions are made

- **Everyday changes** (fixes, small features, documentation) are decided in the issue or pull request that proposes them. The maintainer accepts a change that fits the roadmap, has tests and passes the checks.
- **Larger changes** (a new file format version, a new kind of program, a change to an add-on interface) are written up first as a proposal in [docs/proposals/](docs/proposals/), discussed in an issue and then built. A proposal records what was decided and why, so the reasoning stays with the code.
- **Compatibility** is kept by default: a project file saved by an older version opens in a newer one, and a change to an interface that add-ons use comes with a new interface version rather than a silent change.
- **Disagreements** are discussed in the issue or pull request. The maintainer decides, and says why.

## Releases

The maintainer tags a version (`vMAJOR.MINOR.PATCH`, [Semantic Versioning](https://semver.org)). The release workflow then builds every platform, runs the release checks and publishes the release with its notes. A security fix is released as soon as it is ready.

## Changing this document

This page changes through a pull request like any other, decided by the maintainer. When the project gains more maintainers, this page will say how they are chosen and how they decide together.
