---
title: Publish a plugin
description: Prepare a Ganger plugin and share it through npm or Git.
nav: Publishing
order: 45
category: Plugins
---

# Publish a plugin

Start with a working [plugin project](index.md). Prepare its listing, then publish it on npm
or push it to a Git repository. Ganger has no public plugin registry; users install your plugin
from its npm package, its Git source, or a registry they run themselves.

1. Prepare your [listing page](#your-listing-page) and, for a visual plugin, an
   [interface image](#icons-and-screenshots).
2. [Publish on npm](#publish-on-npm) or [share through Git](#share-through-github-or-git).

For a private plugin, use [direct Git installation](#share-through-github-or-git) or
[private npm packages](#private-npm-packages).

## Your listing page

Put `OVERVIEW.md` beside `ganger-plugin.json` and include it in the published package. Ganger
shows it on the plugin's page. The scaffold already includes it in `files`.

Explain these points in order, using headings only when they help:

1. What the plugin does.
2. How it works, when that is not obvious.
3. Setup: settings, accounts, tokens, external tools, supported operating systems and Ganger versions.
4. Useful capabilities, settings, data access, permissions and limitations.

Describe where data goes, including prompts and tool results sent to agent providers. Local storage
does not mean data stays on the host. If the plugin downloads or installs software while running,
explain what it installs and its source, and require explicit user confirmation before the download.
This applies to activation and connection tests too; declining must leave the software uninstalled.

Use plain factual language and sentence case. Omit marketing, unsupported claims, badges,
changelogs, contributing and license sections, and implementation details that do not help someone
choose the plugin. The listing already provides plugin installation instructions.

Leave `ganger plugin add`, `npm install` and `npm i` out of the overview, including development or
setup examples. Link to your README for those commands.

Also supply a one-sentence description: use `package.json`'s `description` for npm or the manifest's
`description` for Git.

### Other languages

Listings show in English and Simplified Chinese. English is required and translations are optional.
Add a translated `name` and `description` to `ganger-plugin.json`, keyed by language tag:

```json
{
  "id": "review-tools",
  "name": "Review tools",
  "description": "Reviews changes before merge",
  "translations": {
    "zh-CN": { "name": "审查工具", "description": "在合并前审查改动" }
  }
}
```

Each field is optional, and a missing one shows the English text. A registry checks
`translations` when it lists the plugin: keys are canonical language tags other than `en`, and
each value sets only `name` or `description`, as non-empty strings. Ganger itself does not read
`translations`, so a mistake there fails listing, not installation.

To translate the overview, publish a complete copy named for the language next to `OVERVIEW.md`,
such as `OVERVIEW.zh-CN.md`. The scaffold's `files` list already includes `OVERVIEW.*.md`. A
registry reads `OVERVIEW.<tag>.md` as a translation when the tag is a canonical language tag with a
two- or three-letter language code, other than `en`. It ignores other names, such as
`OVERVIEW.backup.md` or `OVERVIEW.zh-cn.md`. A three-letter name such as `OVERVIEW.old.md` counts as
a language, so do not use one for a non-translation. Readers in that language see the
translation; others see the English overview with a notice. The overview rules above apply to
translations, so update them when `OVERVIEW.md` changes.

## Icons and screenshots

Themes, panels and other visual plugin interfaces need at least one image showing the current
interface. Use sample data and hide private details. An icon alone does not meet this requirement;
plugins without their own visual interface do not need screenshots.

Declare local images in `ganger-plugin.json` before publishing:

```json
{
  "id": "review-tools",
  "name": "Review tools",
  "description": "Reviews changes before merge",
  "icon": "assets/icon.png",
  "media": ["assets/screenshot.png"],
  "requirements": { "ganger": ">=0.11.0" }
}
```

Create the referenced files and include `assets/` in `package.json`'s `files` list for npm.
Paths are relative to the manifest, use forward slashes and stay inside the plugin directory.
These metadata fields require Ganger 0.11.0 or later.

| Field   | Listing behavior                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`  | Optional display name; defaults to a humanized plugin ID.                                                                                                           |
| `icon`  | Optional package-relative PNG. Provider registration icons have a separate [SVG contract](reference.md#providers).                                       |
| `media` | Package-relative paths or public HTTPS URLs. Images: PNG, JPG, JPEG, WebP or GIF. Videos: MP4 or WebM. The first image is the card thumbnail; videos supplement it. |

Public media URLs need a supported file extension, matched case-insensitively, and must return
HTTP 200 with the corresponding image or video content type. SVG and extensionless attachment
URLs are not accepted as listing media.

## Publish on npm

### 1. Set package identity

Use an npm scope you can publish to and authenticate with `npm login`. From your plugin directory,
replace `@acme` and the repository below with your own values:

```bash
npm pkg set name=@acme/ganger-review version=1.0.0
npm pkg delete private
npm pkg set repository.type=git repository.url=git+https://github.com/acme/ganger-review.git
```

### 2. Lock installed dependencies

Keep Ganger's host libraries and type-only dependencies in `devDependencies`. Add other runtime
libraries to `dependencies`. For reproducible installs, every installed dependency tree needs a lock
with exact versions, resolved sources and integrity, including transitive dependencies.

For an npm package with installed runtime dependencies, update its lock without running lifecycle
scripts, then create the publishable lock:

```bash
npm install --package-lock-only --ignore-scripts
npm shrinkwrap
```

`npm shrinkwrap` converts `package-lock.json` into `npm-shrinkwrap.json`. npm publishes the shrinkwrap
at the package root; it does not publish `package-lock.json`. A repository-only lock or exact direct
version does not lock the dependency tree installed by your users.

Plugins using only host libraries and development dependencies need no runtime lock unless a
preparation command installs those dependencies. You can also bundle a library and remove the
runtime dependency declaration. See [preparation and additional setup](#plugins-with-a-build-step)
if your plugin installs a separate tree.

### 3. Check the package and publish

Generate any required files before checking the package; the dry run skips packing scripts.

```bash
npm run typecheck
npm pack --dry-run --ignore-scripts
```

Check the file list contains `ganger-plugin.json`, at least one runtime entry, every imported local
module, any overview and assets you declared, and the shrinkwrap when required. Repository-only import aliases
and files outside the package do not reach users. The scaffold includes the entries and `client/`,
`server/` and `shared/`; add other asset directories to `files`.

Confirm any declared preparation command succeeds with the Node/npm versions you support;
an out-of-sync or incompatible lockfile still blocks installation.

Publish the checked version:

```bash
npm publish --access public
```

On a test daemon, install that exact published version and exercise its contributions:

```bash
ganger plugin install npm:@acme/ganger-review@1.0.0
ganger plugin ls
```

Require `running` with no error.

## Share through GitHub or Git

Push your plugin to a Git repository the daemon can reach. Include its manifest, runtime entries,
imported files and listing assets.

If preparation installs runtime npm dependencies, commit a synchronized `package-lock.json` and
add this command to `ganger-plugin.json`:

```json
{
  "build": [["npm", "ci", "--omit=dev", "--ignore-scripts"]]
}
```

`npm ci` consumes the committed lock and fails if it disagrees with `package.json`. `--omit=dev`
excludes development tools and `--ignore-scripts` suppresses dependency lifecycle scripts.
The daemon needs npm on its command path. Plugins using only host libraries need no preparation
command. See [preparation](#plugins-with-a-build-step) for generated files or explicit scripts.

Users install directly from Git:

```bash
ganger plugin add git:acme/ganger-review
ganger plugin add git:acme/monorepo:plugins/review
```

Use `--ref` to select a branch, tag or commit for the initial installation. Direct installation
also supports private repositories and other Git hosts when the daemon has access; see
[plugin sources](reference.md#plugin-sources).

## Plugins with a build step

Ganger compiles TypeScript, so an ordinary plugin needs no separate publication build.
Keep generated modules in their runtime directory and host-provided modules external.

Ganger suppresses npm lifecycle scripts during package acquisition. Commands explicitly declared in
manifest `build` still run, including scripts they invoke. Explain the purpose of those commands
and keep their inputs locked and inspectable. Remove Git-only dependency-install commands from
npm manifests when npm already installs the production dependencies.

Later setup that installs another dependency tree needs its own complete lock, even if your plugin
has a development lockfile. For npm setup, ship the runtime manifest and lock together and use
`npm ci`. For Python setup, ship a requirements file containing exact versions and SHA-256 hashes
for all transitive packages, then install it with:

```bash
python -m pip install --require-hashes -r requirements-documents.txt
```

This command rejects unpinned or unhashed dependencies. Runtime installation also needs the
[confirmation and disclosure](#your-listing-page) described above.

## Private npm packages

:::example[Publish a private package with GitHub Packages]

You can publish a company plugin to GitHub Packages. Follow the npm steps above, using your
organization's scope, and replace the publish command with:

```bash
npm publish --registry=https://npm.pkg.github.com
```

[Configure GitHub authentication and package access](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry)
before publishing.

To install the plugin, configure npm **on the daemon host, as the user running Ganger**:

1. Add your organization's registry to `~/.npmrc`:

   ```ini
   @acme:registry=https://npm.pkg.github.com
   ```

2. Log in with your GitHub username and a personal access token (classic) as the password.
   The token needs `read:packages` and access to the package.

   ```bash
   npm login --scope=@acme --auth-type=legacy --registry=https://npm.pkg.github.com
   ```

3. Install the plugin:

   ```bash
   ganger plugin install npm:@acme/ganger-review
   ```

Ganger uses the host's npm registry settings and credentials for installation and updates.
In the app, enter only the source identifier.

:::
