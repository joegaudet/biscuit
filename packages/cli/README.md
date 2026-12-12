# @biscuit-ts/cli

Copy the source of a Biscuit connector or an Ember component into your app, and update it: the
`add` command of shadcn/ui, for Biscuit.

```bash
npx @biscuit-ts/cli add notion
```

This command writes the source of the Notion connector into `app/biscuit/notion/`. Then it
installs the npm packages that the copy imports, for example `@biscuit-ts/core`. You own the
copy. Change it as necessary, then give it to `createBiscuit` in place of the npm connector.

This package is not on npm yet. It comes with the next release of Biscuit. Until then, build the
repo and run the CLI from it:

```bash
pnpm install && pnpm build
node packages/cli/bin/biscuit.mjs add notion --cwd ../my-app
```

## The parts

`biscuit list` shows the names.

| Part                                                                        | What `add` copies                                                                                                                                 |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `github`, `slack`, `linear`, `notion`                                       | The service connector, with its generated actions. `github` also copies `github-base`.                                                            |
| `github-base`                                                               | The GitHub connector with no REST action: auth, sync, webhooks, references, rate limits and the two GraphQL actions. 9 files.                     |
| `benchdog`, `kiln`, `lumberyard`                                            | The connectors for Workbench apps. `kiln` imports `@biscuit-ts/github` from npm.                                                                  |
| `approval-card`, `approvals`, `connect`, `sync-status`, `records`, `fields` | The Ember components of `@biscuit-ts/ember`, with the service, the resources and the helpers that they import.                                    |
| `marquetry`                                                                 | The Marquetry catalog entries, the cards, the tool components and the prompt of `@biscuit-ts/marquetry`. It imports `@biscuit-ts/ember` from npm. |

Each connector goes in a folder of its own: `app/biscuit/<connector>/`. The Ember components go
in `app/biscuit/ember/`, and the Marquetry part goes in `app/biscuit/marquetry/`. A copy keeps
the folder layout of the package, so the relative imports of the copies stay correct.

The copies of `github`, `slack`, `linear` and `notion` are large. They hold the actions that
`@biscuit-ts/codegen` wrote from the schema of the service: 25,000 to 58,000 lines. To own only
the hand-written part of GitHub, copy `github-base`, and import the REST actions that you need
from npm:

```ts
import { githubConnector } from './app/biscuit/github/base.ts'
import { actions as issues } from '@biscuit-ts/github/actions/issues'
import { actions as pulls } from '@biscuit-ts/github/actions/pulls'

export const github = githubConnector({ actions: [...issues, ...pulls] })
```

The runtime packages (`core`, `store`, `server`, `worker`, `tools`, `mcp`) stay npm packages.
The CLI does not copy `codegen`, `test-support`, `ical`, `dovetail` or `millwork`.

## What the copies need

- **TypeScript.** The copies are `.ts` and `.gts` files. The relative imports of a connector end
  in `.js`, as TypeScript writes them. Compile the copies with `tsc`, or run them with a tool
  that maps `.js` to `.ts`, for example `tsx` or a bundler. `node` alone does not run them.
- **The folder.** The connectors run in the web process and the worker, and Node imports them
  from any folder. The Ember components must be in `app/` for a classic Ember build. Thus the
  default folder is `app/biscuit`. For a server that keeps its code in `src/`, give
  `--path src/biscuit` to the first `add`.
- **Two apps.** When the server and the Ember app are two packages, run `add` in each one, or
  use `--cwd`. Each package gets its own `biscuit.json`.
- **The `biscuit` service.** A copy of `approval-card`, `approvals`, `connect` or `sync-status`
  uses the `biscuit` service. Install `@biscuit-ts/ember`, or make `app/services/biscuit.ts`
  export your copy:

  ```ts
  export { default } from '../biscuit/ember/services/biscuit.ts'
  ```

- **The styles.** The components use the class names of `@biscuit-ts/ember/styles/biscuit.css`.
  Import it, or style the class names yourself.

## Commands

```bash
biscuit add [parts...] [options]
biscuit list
```

| Option          | Short | What it does                                                                      |
| --------------- | ----- | --------------------------------------------------------------------------------- |
| `--yes`         | `-y`  | Do not ask. Files that you changed stay as they are.                              |
| `--overwrite`   | `-o`  | Overwrite the files that exist                                                    |
| `--cwd <cwd>`   | `-c`  | The folder of your app (default: the current folder)                              |
| `--all`         | `-a`  | Add all the parts                                                                 |
| `--path <path>` | `-p`  | The folder of the copies (default: the path in `biscuit.json`, or `app/biscuit`)  |
| `--silent`      | `-s`  | Show no output                                                                    |
| `--dry-run`     |       | Show the changes, and write nothing                                               |
| `--diff [path]` |       | Show the diffs: the first five changed files, or the named file. Writes nothing   |
| `--view [path]` |       | Show the files of this version: the first five, or the named file. Writes nothing |

The first `add` writes `biscuit.json`: the path of the copies, and a hash of each file that it
wrote. Later commands read it. Commit it with the copies.

`biscuit --version` shows the version. `--help` shows the usage.

## Update the copies

Run `add` again with the version that you want. A copy that you did not change gets the new
version. For a connector, that includes the generated actions. The CLI never overwrites a copy
that you changed without a question:

```bash
npx @biscuit-ts/cli@latest add notion --dry-run                # the files that change
npx @biscuit-ts/cli@latest add notion --diff connector.ts      # the change to one file
npx @biscuit-ts/cli@latest add notion --overwrite              # use the new version
```

The guide page [Copy the source](https://ember-workbench.dev/biscuit/guide/#/copy) has the
details.
