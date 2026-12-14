# Forge feature design

Design review draft · 2026-12-05. The entry point is the Forge panel in a Paseo workspace. Each workspace binds to one remote repository. The first targets are self-hosted Gitea and Forgejo. Every write uses the repository permissions of the current connection account, and the target repository and item number are visible before an action runs.

## Daily work

| What the user wants | Interface and result | Acceptance focus |
| --- | --- | --- |
| Find work | Issues and PRs paginate and filter by open or closed state. Search by title, number, or milestone. Opening an item keeps the list position | PRs and issues from the same repository stay separate. Changing repository clears the old selection |
| Respond to a discussion | Details show the body, author, time, and comments. Write Markdown directly or type @ to mention a person or bot | Show the new comment after the server confirms it. Keep the draft on failure. A bot's follow-up depends on its own configuration |
| Reply to one comment | The comment's ⋯ menu has Quote reply, which brings the original into the editor. Platforms with selection support can quote only the selected text. The user may rewrite, add mentions, or cancel | Publish the quote as an ordinary comment on the current issue or PR. Keep any existing input |
| Close an item | The reply box shows the state action and the post button in the bottom right. Both update as text or attachments change. Confirm the state action with the repository, number, and action visible | Closing a PR never merges it. A merged item cannot be closed. The result appears in the closed list |
| Review changes | On a PR, switch to File changes, pick a file, locate an added or removed line, and tap the plus beside it to write a note. The review summary offers Comment, Approve, or Request changes | Show the local count of line notes waiting to submit. Attach notes to the revision that was read. On a stale revision keep the draft and relocate the notes |
| Track versions | The milestones page lists due date, open count, and closed count. Open one to see linked items. Set or clear a milestone from item details | Create, edit, close, and reopen milestones. Progress follows the server. An empty milestone shows 0 items |
| Connect a repository | Match configured connections against the workspace Git remotes. When several match, show the host and full path | Show the current account. Explain a missing connection, an expired token, and missing write permission separately |

## Comment menu and editor

Issues and PR discussions share one comment menu. The menu follows the Forgejo 17.0.1 template. In the prototype the current account is lin, so you can edit and delete lin's comments, and open yan's comments to compare permissions. [Forgejo menu template](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.1/templates/repo/issue/view_content/context_menu.tmpl)

| Menu action | Result |
| --- | --- |
| Copy link, Copy Markdown | Copy the permalink to the comment, or the raw unrendered body. Hide Copy Markdown for an empty body. If the clipboard is unavailable, copy by hand. |
| Quote reply | Take the whole comment or the selected text, switch to the Write tab of the discussion editor, and append the author, the comment link, each quoted line prefixed with `> `, and a blank line after any existing draft. Scroll to the input and put the caret below the quote. The user posts when ready. |
| Reference in a new issue | When the account can create issues and Issues are enabled, open a new issue draft prefilled with the source. The user writes a title and confirms creation. |
| Edit, Delete | Shown according to author, repository permission, and writable state. Editing loads the raw Markdown in place inside the comment card. Saving or cancelling restores the body in place and keeps the new-comment draft below. The comment keeps its original time and order, and is marked edited after a successful save. Deleting shows the target and asks for confirmation, and keeps the comment on failure. Archived repositories stay read-only. |

Forgejo 17 writes `@author wrote in <comment link>:` for a quote. GitHub's Quote reply also inserts the quote into the reply box, so each platform can keep its own source format. Forgejo instances with reporting enabled may also offer to report other users' content. The first release focuses on collaboration actions, and reporting comes later. [Forgejo quote implementation](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.1/web_src/js/features/repo-legacy.js) · [GitHub quote shortcut](https://docs.github.com/en/get-started/accessibility/keyboard-shortcuts)

### Write, preview, and suggestions

- Write and Preview share one Markdown source. The toolbar inserts bold, italic, heading, quote, code, list, task, link, table, and math around the selection. Preview, item bodies, and posted comments use the same rendering rules. The acceptance samples cover GFM tables, inline and block math, literal symbols inside code blocks, and multi-line quotes.
- Typing `@` lists people and bots visible to the current account. Typing `#` searches issues and PRs in this repository by number or title. Each suggestion shows type, number, and title. Use the mouse or touch to pick, ↑↓ to move, Enter or Tab to accept, and Esc to close. Only the token at the caret is replaced, and the menu never submits while an input method is composing. With no results the user can keep typing.
- Image and file attachment support per platform, size limits, and upload order are covered below.
- Prototype examples: open the table and math in lin's comment on #128. Quote yan's comment and check the source, the quote, and the caret. Type `@rev` and `#131`, insert toolbar formatting, switch to Preview and back to Write, choose an attachment, and post. Edit the comment you just posted and check cancel, save, and delete confirmation.

### Comment images and attachments (current implementation)

This covers ordinary discussion comments on issues and PRs, including new comments and in-place edits. Line notes on a PR diff use a separate text input.

| Feature | Forgejo / Gitea | GitHub.com |
| --- | --- | --- |
| Pick a photo in mobile web | The image button opens the system picker. Large still photos are resized and converted to JPEG | Supported. Uses the official GitHub attachment service |
| Pick a file, paste a screenshot, or drop a file in web | Supported. Device files are limited to 2 MiB each, measured after photo processing. Files, pastes, and drops are checked at their original size | Images are supported. Other files can be linked from an existing URL |
| iOS / Android native app | Enter a path relative to the daemon workspace, up to 10 MiB per file. The current plugin SDK does not expose a device photo picker | Workspace images are supported. A system photo picker needs a host API |
| Paste an existing link | Use Markdown image syntax for images and an ordinary link for other files | Same. The posted comment shows the link, and access still depends on the link target's permissions |
| File storage | Comment attachments managed by the Forge instance, with no Git commit. The instance may restrict file types and size | Images upload through the official GitHub attachment service and inherit the repository's access rules. Comments reference user-attachments links, with no repository files or branches |

**Send order.** Forgejo and Gitea stage files in the editor first, so a wrong file can be removed. After Post or Save, the plugin creates or updates the comment, then uploads the files to that comment's attachment endpoint in order. Finally it appends image references or download links to the comment body. When only attachments are sent, the file names become the initial body. Comment and close changes the issue or PR state only after attachments finish.

**Partial failure.** The current page remembers confirmed attachment IDs and offers Continue unfinished work, which resumes without creating a second comment. If the network drops and the result is unknown, check the remote first. Refreshing or leaving the page may lose this resume state.

**Public repositories.** Treat comment attachments and links as public content. GitHub image uploads use the same attachment endpoint as the official CLI, and existing links can be pasted directly. The GitHub attachment branch used in earlier tests only keeps the ability to read old images.

## Issue and PR discussion pages

The visual reference is the default light Forgejo page. Each comment keeps its avatar, author, time, menu, and card. System activity uses a continuous vertical line and icons. Reference events show an openable source number and title. Above the item, Open in Forgejo or GitHub points at the item's own permanent web address.

### Comment cards and the timeline

The visual reference is the supplied Forgejo screenshots and the v17 default light theme. The outer workspace keeps the task list. The discussion uses a white background, thin grey separators, a light grey comment header, and orange reference links. Reference events use the Forgejo template's Octicon bookmark outline. A grey circle sits centered on the line, with the avatar, actor, action, and time on the first row to the right, and the source title and number on the second row. Tapping the source opens the item. Close, label, review, and other events keep their own icons.

A comment card's outside avatar aligns with the card header. The right side shows any role, reactions, and the menu. Edit keeps the header and turns the body into the Write/Preview editor in place. Cancel and Save changes sit directly in the bottom right, with no extra edit title. Cancel keeps the original text and Save refreshes only this comment. Both return focus to the card menu. The prototype supports local reaction add and remove. Writes on real platforms are verified per capability. [Forgejo 17 light theme](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.1/web_src/css/themes/theme-forgejo-light.css)

### Phone and iPad

| Usable panel width | Reading and actions |
| --- | --- |
| Under 700 px | Single-column list → details. Back, repository switch, refresh, and open original page share one row that scrolls up with the details. Returning to the list keeps its position. The detail title starts with the number. A floating icon on the right expands into Back, Top, and Bottom while scrolling and collapses when scrolling stops. Tapping it also expands it. It hides while the reply box has focus. Jump to bottom reads the remaining discussion pages. At phone width (≤510 px) the card avatar moves into the title bar and the bubble tail disappears. Quotes still use two rows. |
| 700–959 px | Compact two-column layout for iPad portrait or a wider split view. While reading PR files, the task list can collapse so the diff gets the whole panel. |
| 960 px and up | Regular two-column layout. The list and details scroll independently, and outside avatars, comment cards, and the timeline keep one alignment grid. |

Rotating an iPad or resizing a split view keeps the same item and draft. The comment menu anchors to the card's ellipsis and opens upward when space is tight. Tapping outside closes it. Write and Preview use text tabs, and the format icons scroll horizontally in one row. Tables, code, and diffs scroll locally. Touch devices get larger hit areas for the comment menu, format buttons, review line plus, and submit actions. With an external keyboard, switching back from Preview restores the caret selection. Quote reply switches back to Write, scrolls to the reply box, and puts the caret after the quote. When the iOS keyboard or candidate bar changes height, details reserve space for the actual overlap between the keyboard and the panel. System input method candidates, the iPad floating keyboard, and system image pasting belong to native device testing.

[Phone timeline preview](./phone-timeline.png) · [iPad portrait preview](./ipad-timeline.png)

### Bottom right of the reply box

| Item state | Empty draft | Body text or pending attachments |
| --- | --- | --- |
| Open issue / PR | Close issue / Close PR, Post comment disabled | Comment and close, Post comment |
| Closed, reopening allowed | Reopen, Post comment disabled | Comment and reopen, Post comment |
| Merged PR | Only discussion actions this account can still perform | Post comment when commenting is allowed |
| Editing in place | The original comment card shows Save changes and Cancel | Save updates only the original comment |

The user can post a comment without changing the item state. Locked, archived, merged, and missing-permission states follow the actions the remote reports. A single state action and a combined action share one permission check. A combined action with attachments posts the comment and finishes attachments before changing the item state.

### Timeline and page correspondence

- The timeline mixes comments and activity in occurrence order, showing actor, action, target, and relative time. Hovering the time shows the absolute time. It covers opening, labels, assignment, milestones, close and reopen, references from other issues or PRs, and PR pushes, review requests, results, and merges. Item references show the source and direction. @ mentions in the body stay as mentions. A separate mention event appears only when the remote records one.
- The prototype demonstrates bug labels, close, and reopen on issue #128, and a reverse reference on PR #131. PR #131 also shows branches, pushes, review requests, and linked issues. Closing, reopening, setting a milestone, creating a reference issue, or submitting a review updates the local timeline. Forgejo pinning and unpinning are separate event types with icons distinct from references to other tasks.
- After checking the original page, the details were extended with labels, assignees, and PR source and target branches. Next priorities are writable labels and assignees, and reviewers. Subscriptions, reactions, dependencies, due dates, and pinning can follow per platform capability. Publishing and moderation actions get their own review.
- External links work in two ways. The fictional atlas-sync uses a local read-only web snapshot. The public Forgejo and GitHub samples in the repository picker use real item URLs, with the Forgejo sample taken from the [official 17.0 release notes](https://forgejo.org/2026-10-release-v17-0/). Real connections use the html_url or web_url the forge returns.

[Forgejo 17 discussion form](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.1/templates/repo/issue/view_content.tmpl) · [Timeline template](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.1/templates/repo/issue/view_content/comments.tmpl) · [Sidebar view](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.1/templates/repo/issue/view_content/sidebar) · [Forgejo reference rules](https://forgejo.org/docs/v17.0/user/collaboration/linked-references/)

## Platform scope

| Platform | Design commitment |
| --- | --- |
| Forgejo | The verified 17.0.1 is the first acceptance target. Issues, PRs, quote replies, diffs, reviews, and milestones are in the first release. Projects waits for a reliable board API. Targeted replies inside an existing code thread are probed separately. |
| Gitea | Equal first-release priority. Reuse compatible REST actions and verify comments, line numbers, review events, close, and milestones against the actual target version. Do not claim full equivalence before that. |
| GitHub | GitHub.com supports issues, PRs, comments, reviews, merges, and milestones. Images support official attachment upload, and other attachments support existing links. Standalone Discussions and Projects are not connected yet. |
| GitLab | Keep a place for it, use the MR name, and support nested group paths. Verify reviews and planning against the target instance later. |

Projects means the platform's native project board. Showing columns, moving cards, and syncing back each need platform support. The first release does not build a shadow board. Discussions means standalone topics. Discussion of an ordinary item always follows its details. Starting agents and a cross-repository overview wait for a later product review.

## This review round

The [interaction demo](./interaction.html) uses built-in sample data. Try comment quoting, @, closing an item, reviewing code, and browsing by milestone in that order. The prototype is the acceptance target for interaction and information hierarchy. Real plugin connection auth, network behavior, and write consistency are reviewed against the [architecture design](./architecture.md).

References: [Forgejo 17 repository permissions](https://forgejo.org/docs/v17.0/user/collaboration/repo-permissions/) · [Instance API usage](https://forgejo.org/docs/v17.0/user/api/usage/) · [Upstream Paseo plugin](https://github.com/alysnnix/paseo-github-integration/tree/aa435be4c0f542a0b0b9b7cc43a40e2e45f499bc)

Issues, PRs, and PR files in this repository open inside the panel. Back to previous page returns to the source discussion at the same reading position. Open original page, cross-repository links, and links that need a comment anchor or query parameter stay in the browser.

## PR conversation, commits, and merging

- The conversation timeline lists each push's commits with subject, author, and short SHA. Tap a row to view that commit's file changes against its parent inside the panel. It loads five at a time and expands longer pushes.
- The commits page paginates the whole PR in remote order. Opening a commit browses that commit's files, collapses files, shows inline highlights, and expands context at that revision. Back restores the source page. File changes on the PR switches back to the cumulative PR diff.
- Above the reply box on the full conversation, the plugin shows checks for the current head and the available merge methods. Merging asks for confirmation of the target branch, method, and short SHA before it runs. The server merges that SHA, and Forgejo or Gitea applies branch protection and review rules.
- The merge confirmation shows the source repository and branch, with an optional Delete source branch after merging. Branches are kept by default. Before confirmation the plugin checks source branch protection, and at execution it rechecks the head. The Forge merge endpoint deletes the branch. If the merge endpoint errors but the PR is already merged, the plugin asks the user to check the source branch.
- When automatic merge is unavailable, the plugin offers a refresh and a link to the PR page. A clear content conflict and an updated head are reported separately. The plugin gives local conflict resolution instructions. Editing each file's conflicts still happens outside the panel.
