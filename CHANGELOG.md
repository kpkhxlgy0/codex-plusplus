# Changelog

All notable changes to codex-plusplus are documented here.

This project uses semver for the installer, runtime, SDK, and published CLI package. Tweak authors should also use semver release tags so the manager can compare installed and available versions.

## 1.0.17

- Update `plist` to 6.0.1 to resolve a high-severity npm advisory. The installer now rejects blank files and non-dictionary values before writing macOS app metadata. [Full release notes](docs/releases/1.0.17.md)

## 1.0.16

- Fix the Windows Codex++ shortcut failing to open when the Microsoft Store package registers both App and Skydive for the same executable. [Full release notes](docs/releases/1.0.16.md)

## 1.0.15

- Restore Config, Tweaks, Tweak Store, and registered tweak pages in the redesigned Codex Settings sidebar. [Full release notes](docs/releases/1.0.15.md)

## 1.0.13

- Restore Config, Tweaks, Tweak Store, and registered tweak pages when Codex opens full-screen Settings from inside the app or from the system menu.
- Restore the menu when Settings reopens or loads its sidebar controls late, including in a background window. [Full release notes](docs/releases/1.0.13.md)

## 1.0.12

- Chat updates no longer trigger Settings sidebar searches or layout reads while Settings is closed.
- Keep Config, Tweaks, and Tweak Store available when Settings opens, reopens, or changes pages. [Full release notes](docs/releases/1.0.12.md)

## 1.0.11

- Restore Config, Tweaks, Tweak Store, and registered tweak pages in the Codex Settings dialog.
- Update three production dependencies used by the installer and updater. [Full release notes](docs/releases/1.0.11.md)

## 1.0.9

Release notes: [docs/releases/1.0.9.md](docs/releases/1.0.9.md)

- Keep Codex++ navigation inside Settings when home-page chat titles contain native Settings labels.
- Clear injected Settings groups, active pages, and registered tweak resources when leaving Settings, while restoring native content and selection.
- Cover exact visible labels, main-navigation rejection, route changes, and delayed cleanup with Settings regressions.

## 1.0.8

Release notes: [docs/releases/1.0.8.md](docs/releases/1.0.8.md)

- Install directly from an existing local source tree when running its PowerShell or Bash script, rebuilding local changes without downloading a replacement.
- Keep piped online installs on the GitHub download path while protecting existing Git checkouts, linked destinations, unrelated directories, and previous-installation backups.
- Preserve local lockfiles on dependency failures, relative installer arguments, and the invoking user's build ownership under sudo.
- Protect local checkouts and backup directories from manual and automatic source replacement while keeping application repair available.
- Make the watcher opt-in with `--watcher`; default installs do not enable it, and `--no-watcher` remains supported.

## 1.0.7

Release notes: [docs/releases/1.0.7.md](docs/releases/1.0.7.md)

- Ignore Git metadata and dependency trees in development tweak links without suppressing source or manifest reloads.
- Handle Windows and POSIX separators and prune ignored directory entries.

## 1.0.6

Release notes: [docs/releases/1.0.6.md](docs/releases/1.0.6.md)

### Fixed

- Honor `CODEX_HOME` when syncing tweak-managed MCP servers into the Codex configuration.
- Keep the default `~/.codex/config.toml` path when `CODEX_HOME` is unset or empty.

### Tests

- Added regressions for custom, unset, and empty `CODEX_HOME` values.

## 1.0.5

Release notes: [docs/releases/1.0.5.md](docs/releases/1.0.5.md)

### Fixed

- Restore Codex++ Settings content placement after the Codex Desktop 26.924 layout changes, including native content and sidebar remounts.
- Match native sidebar selection and switch styles, and restore General when returning from a Codex++ page.

### Tests

- Added regressions for content targeting, remount cleanup, selection restoration, switch colors, and pending save callbacks.

## 1.0.4

Release notes: [docs/releases/1.0.4.md](docs/releases/1.0.4.md)

### Fixed

- Launch Windows Store mirrors with the matching registered package identity, fixing ChatGPT startup failures after updates.
- Refresh managed launchers even when repair finds an intact patch, and resolve the current Store version within the same package family.
- Preserve launch arguments, scope PowerShell execution-policy bypass to the child process, tolerate inaccessible Desktop shortcuts, and clean up the launcher on uninstall.

### Tests

- Added Windows installer and launcher regressions for repeatability, exact package matching, argument forwarding, execution policy, stale state, and Store updates.

## 1.0.3

Release notes: [docs/releases/1.0.3.md](docs/releases/1.0.3.md)

### Fixed

- Stopped Settings navigation from repeatedly removing and reinserting Codex++ groups in native fade-mask scrollers. Sidebar selection and cleanup now share the same overlay exclusions.
- Removed file-sized I/O amplification after runtime logs reach their 10 MiB cap. Trimming retains a bounded tail and leaves room for subsequent appends.
- Fixed Windows ASAR path handling in bridge diagnostics and corrected Windows compatibility in the MCP path and Linux executable-mode tests.

### Tests

- Added DOM and MutationObserver regressions for stable navigation, genuine sidebar remounts, and composer overlay exclusion.
- Added log retention and byte-I/O regressions for repeated appends to a full log.

## 0.1.7

Release notes: [docs/releases/0.1.7.md](docs/releases/0.1.7.md)

### Changed

- Updated Settings sidebar injection for the current Codex Desktop Settings UI by scoring known Settings navigation labels instead of depending on the old `Back to app` label.
- Added a solid blue sidebar update pill that opens the Codex++ GitHub Releases page directly.
- Added a Tweak Store sidebar badge showing how many installed tweaks have newer approved versions available.
- Improved self-update command execution diagnostics by capturing stdout/stderr tails when dependency install, build, or repair commands fail.
- Made local macOS signing identity export/import use a generated PKCS#12 password and redact that secret from command failures.
- Documented the safe-mode exit command in CLI help and kept blank `codexplusplus` invocations mapped to help output.

### Fixed

- Fixed Windows installs against Codex builds whose main-process window-services factory has reordered or quoted object properties.
- Fixed Windows uninstall cleanup so Codex++ removes Explorer context-menu entries it created.
- Fixed uninstall cleanup on installs that were previously run with elevated permissions by repairing ownership before removing runtime files.
- Kept macOS signing ad-hoc by default and added `--local` as an opt-in stable local signing identity for install and repair.
- Added detailed window-services hook diagnostics that report scanned candidate bundles, matched fingerprints, parser errors, and nearby source snippets when Codex changes its internals again.
- Broadened recovered Vite main-bundle scanning to include `main.js` and `main.*.js` layouts.
- Retried and best-effort cleaned temporary unpacked asar directories after patching.
- Removed Codex startup/composer performance patching from the installer.

## 0.1.5

Release notes: [docs/releases/0.1.5.md](docs/releases/0.1.5.md)

### Added

- Added the reviewed Tweak Store with pinned approved commits.
- Added Tweak Store platform compatibility labels.
- Added store card icons and version badges showing installed and latest approved versions.

### Changed

- Tweak Store approval now relies on store icons instead of screenshot submissions.
- Updated Bennett's UI Improvements in the store registry to `0.1.5`.
- Changed macOS repair guidance to direct users to `codexplusplus repair` from Terminal when the background watcher is blocked.

### Fixed

- Made the auto-repair watcher run Codex++ self-update and app repair as separate steps, then open a Terminal repair fallback when macOS blocks background app modification.

## 0.1.4

Release notes: [docs/releases/0.1.4.md](docs/releases/0.1.4.md)

### Added

- Added Microsoft Store / WindowsApps Codex detection and patch support.
- Added Bun global install support with a first-run bootstrap command.
- Added dedicated macOS App Management permission alerts with an Open Settings action.

### Changed

- Improved auto-repair watcher retries after Codex updates and reduced repair checks to a 5-minute interval.
- Kept Codex++ release checks throttled to hourly while allowing app repair checks to run more often.
- Made Codex.app settle detection depend only on patch-critical inputs.
- Made blank `codexplusplus` invocations show help instead of a command error.

### Fixed

- Fixed Windows install dependency execution by using `npm.cmd`.
- Fixed Windows Store installs by mirroring locked app resources into a writable managed location.
- Fixed Windows renderer tweak settings.
- Fixed Homebrew command wrappers, executable permissions, reinstall conflicts, and formula tests after self-update.
- Fixed macOS App Management alert text and guidance.

## 0.1.3

Release notes: [docs/releases/0.1.3.md](docs/releases/0.1.3.md)

### Added

- Added hourly Codex++ self-update checks through the watcher.
- Added automatic Codex++ runtime download/build/repair when a newer Codex++ release is available.
- Added restart prompts when Codex is open and needs to reload a freshly updated Codex++ runtime.
- Added visible Codex update mode status while the official Codex updater is running.
- Added Codex beta app metadata support for watcher health checks and repair state.
- Added Markdown rendering for latest Codex++ release notes in Settings.
- Added GitHub issue links to unexpected CLI failure output.

### Changed

- Made Codex update repair alerts faster, clearer, and Codex-branded on macOS.
- Capped Codex++ runtime, loader, and watcher logs at 10 MB.
- Removed bundled example tweak sources from the Codex++ release package. Default tweaks now come from their own release channels.
- Updated the Codex++ Config subtitle to show the installed Codex++ version.
- Fixed Homebrew install instructions.

### Fixed

- Fixed negated installer flags such as `--no-default-tweaks`.
- Fixed the repair flow to avoid unnecessary re-signing when the patch is already intact.
- Fixed Codex beta metadata detection so beta installs report watcher health correctly.

## 0.1.2

Release notes: [docs/releases/0.1.2.md](docs/releases/0.1.2.md)

### Fixed

- Fixed enabling a previously disabled `scope: "main"` or `scope: "both"` tweak from Settings so the main-process half starts immediately instead of requiring Force Reload or an app restart.
- Fixed disabling a main-process tweak from Settings so loaded main-side tweak state is stopped before renderer hosts reload.
- Fixed macOS update self-repair after Codex changed its minified window-services startup shape in version `26.429.20946`, and moved that patcher to a more resilient fingerprint-based hook.
- Fixed the launchd watcher writing unusable TypeScript source paths such as `src/cli.js`, and refreshed it with modern `launchctl bootstrap` registration.

### Added

- Added `create-tweak`, `dev`, `validate-tweak`, and `safe-mode` installer commands for local tweak development and recovery.
- Added manifest validation helpers, permissions metadata, and optional tweak-provided MCP server declarations to the SDK.
- Added automatic Codex MCP config sync for enabled tweaks with `manifest.mcp`.
- Added an Auto-Repair Watcher health card to the Codex++ Config page.
- Added regression tests for tweak enable/disable reload behavior, tweak discovery, and tweak storage.
- Added CI coverage for tests and builds.
- Added macOS system alerts when update repair fails, a GitHub issue report action, and a post-update restart prompt when Codex is already open without Codex++ loaded.

## 0.1.1

### Added

- Added a native Codex window bridge for main-scope tweaks.
- Tweaks can now create Codex-registered chat windows for routes such as `/local/<conversation-id>`, which enables split-screen chat tweaks to render the real Codex chat UI instead of transcript clones or unregistered BrowserViews.
- The installer now exposes Codex's internal window services to the Codex++ runtime during asar patching.
- Added `codexplusplus` as the preferred CLI command, while keeping `codex-plusplus` as an alias.
- Added `codexplusplus update` / `codexplusplus self-update` to refresh Codex++ from GitHub source, rebuild it, and run `repair`.
- Added `codexplusplus update-codex` for macOS Sparkle updates. It restores a signed Codex.app before the official updater runs, then lets the watcher reapply Codex++ after Codex restarts.
- Added a native Windows PowerShell bootstrap script, `install.ps1`.
- Added `update.sh` and `update.ps1` helper scripts for users whose shell does not yet have `codexplusplus` on PATH.
- Added Homebrew formula scaffolding and Bun/global-install metadata so `codexplusplus` can be installed as a normal command.

### Fixed

- Fixed the GitHub source installer failing on clean machines when `npm ci` rejects an out-of-sync workspace lockfile.
- The source installer now installs dependencies with `npm ci --workspaces --include-workspace-root --ignore-scripts`.
- If the downloaded lockfile is stale, the installer now removes only that temporary lockfile and falls back to `npm install --workspaces --include-workspace-root --ignore-scripts`.
- Fixed fallback installs missing workspace dependencies such as `electron`, `chokidar`, or `@codex-plusplus/sdk`.
- Fixed Windows install preflight using the macOS-only `Contents` bundle path.
- Expanded Windows app discovery to cover common Squirrel and Electron install locations.
- Hardened Windows scheduled-task repair command quoting.
- Improved installer prerequisite and failure messages with human-readable `[!]` errors.

### Changed

- Source bootstrap installs local CLI shims into a writable PATH directory when possible, so users can run `codexplusplus repair`, `codexplusplus status`, and `codexplusplus update` after the first install.
- macOS installs now preserve a signed Codex.app backup when available, which supports safer official Codex updates.
- Settings injection now hides Codex++ settings surfaces more cleanly when leaving settings.

## 0.1.0

- Initial alpha release.
- One-command GitHub installer via `install.sh`; no npm package or `npx` dependency.
- Runtime-loaded local tweaks with Settings integration.
- App-update repair watcher for re-patching Codex after app updates, using the locally installed CLI.
- Codex++ release checks through GitHub Releases.
- Default tweak seeding from Bennett UI Improvements and Custom Keyboard Shortcuts GitHub release channels, with `--no-default-tweaks`.
- Review-only tweak update checks via required `githubRepo` manifest metadata.
- In-app tweak manager with enable/disable, config, release links, and maintenance actions.
