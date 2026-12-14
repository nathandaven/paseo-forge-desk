# Paseo Forge

Work with issues, pull requests, and milestones on Forgejo, Gitea, and GitHub.com inside a Paseo workspace. Add Forge to the Explorer on the right, or open it in a middle tab. Narrow panels and phones use a single-column reader, and a wide panel shows the list and details side by side.

![A Paseo workspace with project docs and the Forge issue discussion side by side](assets/desktop-sidebar.webp)

[Desktop PR diff](assets/desktop-diff.webp) · [Phone issue](assets/mobile-issue.webp) · [Phone PR conversation and merge](assets/mobile-pull.webp) · [Commit list](assets/mobile-commits.webp) · [Phone line-by-line diff](assets/mobile-diff.webp)

## Install

Paseo 0.16.0 or later is required. Install a plugin from a Git source on the machine that runs the **Paseo daemon**:

```sh
paseo plugin install https://github.com/nathandaven/paseo-forge-desk.git
paseo plugin ls forge-desk
```

When the status is `running`, open the workspace Explorer and choose **＋ → Forge**. To place it in the middle, use the workspace's new tab menu. Update an existing Git install with `paseo plugin update forge-desk`.

## Connect GitHub for the first time

1. Open **Settings → Plugins → Installed → Forge**. The first open starts at Add server.
2. Choose **GitHub** as the service type. The URL fills in as `https://github.com`. Leave the connection name empty to use `github`, or enter another name when adding a second GitHub identity.
3. Paste a **GitHub access token** that can reach the target repositories. Choose **Verify connection**, confirm the account shown, then **Save**. If the daemon user already signed in to GitHub.com with `gh auth login`, the token may be left empty.
4. Open a workspace with a GitHub remote. The plugin prefers `origin`. To browse another repository, open the repository menu at the top and choose **Search other repositories**. The same menu switches between matched direct submodules or redetects Git remotes after a change.

Verification checks the account identity. With a fine-grained personal access token, choose the right resource owner and target repositories on GitHub, then grant these repository permissions as needed. Organization approval and protected branch rules still apply.

| Feature                                                         | Suggested GitHub repository permission                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| View issues, PRs, files, and commits                            | Issues, Pull requests, Contents: Read                                    |
| Create or close issues, manage comments and milestones          | Issues: Read and write                                                   |
| Submit PR reviews, change PR state                              | Pull requests: Read and write                                            |
| Merge PRs, clean up same-repository source branches after merge | Contents: Read and write. The daemon needs Git for source branch cleanup |
| View Actions runs, jobs, and logs                               | Actions: Read                                                            |
| Trigger, cancel, or rerun workflows                             | Actions: Read and write                                                  |
| View CI checks                                                  | Checks and Commit statuses: Read                                         |

[GitHub token settings](https://github.com/settings/personal-access-tokens) · [GitHub REST permission reference](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)

## Connect Forgejo or Gitea

Add a server on the same settings page. Choose the actual service type, enter a connection name (for example `team`), the instance root URL (for example `https://git.example.org`), and an access token issued by that instance. Verify and save. The instance URL may include a deployment subpath. Leave out the repository path and API suffix. Editing an existing connection with an empty token keeps the current credential. Configured servers can be verified, edited, or deleted individually.

When the daemon has `FORGEJO_HOST` or `FORGEJO_URL` and `FORGEJO_TOKEN`, Forge creates a Forgejo server for it automatically. `FORGEJO_USERNAME` becomes the connection name when it is set. The server appears in settings and works without a saved token. The access token field also accepts an environment variable name, so entering `FORGEJO_TOKEN` stores `tokenEnv` and keeps the secret out of the config file. The settings row shows which variable a server uses.

The daemon stores credentials in `~/.config/forge-desk/connections.json`. Files written by the plugin use mode `0600`, and tokens written directly into the file are plain text. Set `FORGE_DESK_CONFIG` to use another config file, or use `tokenEnv` to reference an environment variable visible to the daemon process:

```json
{
  "connections": [
    {
      "id": "team",
      "kind": "forgejo",
      "url": "https://git.example.org",
      "tokenEnv": "FORGE_DESK_TEAM_TOKEN"
    }
  ]
}
```

## Actions

The **Actions** tab on a repository page lists workflow runs by page. Open a run to see job and step states, and expand a job to see its latest log. A running detail refreshes every 5 seconds, and an expanded log every 10 seconds. GitHub sometimes provides logs only after a job finishes. The panel shows the last 300 lines or 32,000 characters, and the run detail links to the full log on the web.

With write access you can cancel or rerun a run. You can also trigger a workflow that supports `workflow_dispatch` by entering its file, branch or tag, and optional inputs. Forgejo needs the instance's Actions runs and jobs API, Actions enabled on the repository, and a token with the matching permissions. The run, log, and control endpoints were checked against Forgejo 17. Older Forgejo versions and different Gitea versions may offer only part of the API.

## Unread updates

A small dot on the right of a list row means the current account has unread notifications on that issue or PR. While the list is visible, it syncs the repository's 50 most recent unread notifications about once a minute, and you can also refresh by hand. The notification scope follows the account's watch, participation, and mention settings on the server. Opening an issue or PR with an unread dot syncs its read state asynchronously when details appear. The dot disappears after a successful sync, stays on failure, and retries the next time the item opens. Forgejo/Gitea tokens need permission to read notifications, and syncing read state needs write permission. GitHub's repository notifications endpoint needs credentials that support notifications, such as a classic PAT with the `notifications` scope that can reach the repository. Fine-grained GitHub PATs still work for issues and PRs but cannot read this endpoint. [GitHub repository notifications API](https://docs.github.com/en/rest/activity/notifications#list-repository-notifications-for-the-authenticated-user)

## What the panel does

- **Issues and discussion**: search, create, close, and reopen issues. Write or preview Markdown, quote, edit, or delete comments, use @ and # completion, and jump from the timeline to linked comments, PRs, or commits.
- **Code review**: browse the diff by file or single commit, collapse files, expand context, and see inline highlights. Write review notes on old or new lines and submit a comment, approval, or request for changes. GitHub does not let authors approve or request changes on their own PRs.
- **Merging**: merge in any way the repository allows, see checks, and optionally clean up an eligible source branch. Reviews and merges validate the PR head. If Forgejo checks are not all green, choose "when checks pass" and confirm. Forgejo keeps the schedule even after Paseo closes. The schedule can be cancelled at the bottom of the conversation before merging.
- **Milestones**: create, edit, close, and reopen milestones, link issues or PRs to one, and find work by milestone.
- **Attachments**: Forgejo/Gitea upload to the remote comment attachment service. GitHub images use the official attachment service and support PNG, JPEG, GIF, and WebP, depending on the credential that service accepts. Other files can be linked from an existing URL. Uploading an image creates no repository file, commit, or branch. Web supports picking a device photo, pasting, or dropping a file (2 MiB each). The native iOS/Android plugin panel can currently pick a daemon workspace file (10 MiB each). The system photo picker is not exposed yet.

The supported GitHub service is GitHub.com. GitHub Enterprise Server, GitLab, project boards, and standalone Discussions are out of scope for now. The design docs cover a wider scope. [Feature design](docs/features.md) · [Architecture](docs/architecture.md) · [Interaction prototype](docs/interaction.html)

## Development and dependencies

Use Node.js 22.13 or later with pnpm:

```sh
pnpm install
pnpm typecheck
pnpm test
paseo plugin install "$PWD"
paseo plugin reload forge-desk
```

A Git install loads the source directly and runs no package manager during install. React, React Native, React Query, Zod, and the plugin SDK are provided by the Paseo host. The source bundles Marked 15.0.12 for Markdown parsing and the diff part of diff-match-patch 1.0.5 for inline highlighting. Their third-party licenses ship with the source. [Marked license](client/vendor/marked/LICENSE.md) · [diff-match-patch license](shared/vendor/diff-match-patch/LICENSE)

Maintainers can check distributable files with `pnpm pack --dry-run`. The package list includes only the runtime entries, panel, adapters, shared code, and bundled licenses. The interaction prototype, development screenshots, and tests stay in the Git repository.

## License

Original code uses the [MIT license](LICENSE). Bundled third-party code follows the license in its own directory.
