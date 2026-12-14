# Forge architecture design

Status: awaiting review. The deliverable is a Paseo plugin made of a native workspace panel and TypeScript modules in the same daemon. The remote forge is the source of truth for items, reviews, and milestones. The first release uses built-in adapters, reads on demand, and refreshes after writes. It needs no database, message queue, or separate service.

## Call path and ownership

```text
Paseo workspace panel
  └─ typed RPC (validates input and output)
       └─ daemon: resolves workspace, connection, and account; checks capability; runs the action
            └─ Forge API for the current repository
                 ├─ Forgejo / Gitea → reuse the REST implementation against verified versions
                 ├─ GitHub → REST / GraphQL later
                 └─ GitLab → project path, IID, and diff refs mapping later
```

| Location | Responsibility | May depend on |
| --- | --- | --- |
| client/ | Workspace panel, lists, details, drafts, refresh, and error feedback | Paseo client SDK, shared |
| shared/ | RPC schema, serializable items, pages, capabilities, and error types | General types and validation libraries |
| server/ | Registers RPC, trusted workspace resolution, connection and adapter selection, pre-write checks | Paseo server SDK, shared, providers |
| server/providers/ | Translates common actions into platform requests and handles auth, pagination, mapping, and server errors | shared, platform HTTP clients |

A table maps provider names to constructors at compile time. The first release registers Gitea and Forgejo separately while sharing the verified calls and mappings. Where behavior differs, the operations split. The UI renders from the returned capabilities and terms. RPC is registered per user task, and each action keeps its own input validation, so there is no generic proxy for arbitrary URLs or action names.

## Connections and data identity

1. The client sends workspaceId. The daemon asks Paseo for the workspace's real path and reads Git remotes with git -C, including worktrees. It supports HTTPS, SSH, non-default ports, and nested paths. An explicit binding wins, then a unique origin match. The user picks when a fork has an upstream, when several connections match, or when resolution fails. SSH aliases, ports, and instance subpaths support explicit mapping.
2. Server config stores the connection ID, platform type, normalized instance base URL, trusted remote mapping, and a credential reference. Tokens come from the daemon's credential store or host environment and never enter client settings, logs, RPC responses, or the prototype. Write requests target a configured connection, and cross-origin redirects do not forward credentials. A connection test returns the current account.
3. Repository identity is the connection ID plus the platform repository key. Item identity adds kind and the repository-local number. The plugin checks the number, repository path, and resource ownership every time. Adapters keep native identifiers such as GitHub node IDs and GitLab IIDs private. Pagination cursors are opaque to callers and bound to the original query and repository. Results from different accounts stay separate.
4. A binding change invalidates old queries, and late results from the old binding are dropped. Client drafts are isolated by connection, account, repository, and item. Ordinary comment drafts live in the panel session, and leaving warns about unsubmitted changes. Reviews may span sessions, so the daemon atomically saves line notes and the summary in the plugin's private directory by account, repository, PR, and revision. Writes carry a draft version, a conflict reports that another window changed it, and the draft is cleared only after the user confirms publication.

## Draft Forge API

These are the calling conventions. An adapter is constructed with its connection and repository already bound. Paginated results are always items plus nextCursor, with null meaning no next page.

| Group | Operations and key inputs | Output |
| --- | --- | --- |
| Items | listItems(kind, state, query, milestone, cursor), getItem(ref) | Item page or details, with normalized state and available actions |
| Discussion | listTimeline(ref, cursor), addComment(ref, markdown), editComment, deleteComment | Timeline page or new comment. Quote replies reuse addComment |
| State | setState(ref, open or closed) | Latest state. merged is separate and read-only |
| Review | listFiles(pr, cursor), getDiff(pr, revision, file), listReviews(pr, cursor), submitReview(pr, revision, verdict, summary, notes) | File page, hunk with line coordinates, review page, submission result |
| Milestones | listMilestones(state, cursor), createMilestone(input), updateMilestone(id, patch), assignMilestone(ref, id or null) | Milestone and latest item. Close and reopen reuse update |
| Extensions | Optional boards or discussions APIs | Each defines its own list and write capabilities when the first real implementation appears |

The file view lets an adapter read a whole unified diff and split it by file. A line note includes the file path, old or new side, line number, and the revision identifier that was read. A rename keeps both paths. The revision is opaque to adapters and can carry head, base, or other references the platform needs. Raw diffs, binary files, oversized files, and truncated files are expressed separately. Only text lines that can be located reliably get a line-note entry point.

Platform support, repository feature switches, and write permission on the current item are computed separately. On connect, the plugin derives capabilities from adapter declarations, lightweight version metadata, and repository metadata. They invalidate when the connection is reconfigured or permissions change, and normal reads do not download a full Swagger document. Unimplemented modules stay hidden. A supported module that is read-only keeps its content and explains the reason at the action. Repository permissions and branch rules can change after viewing, so the remote write result is final. Ordinary comments, PR line notes, and replies in the original thread are distinguished, and a standalone review verdict is enabled by capability.

## Local extensions needed for comment editing

The panel → RPC → repository adapter path stays. Add one reusable comment editor inside the panel and three small APIs. Repository binding, item identity, milestones, and the review submission path keep the existing design.

**Client.** `CommentEditor` owns the raw text, selection, Write/Preview mode, suggestions, and pending attachments. New comments and edits saved by commentId keep separate drafts. The toolbar, quoting, and autocomplete only change text and never trigger an RPC write. Ordinary bodies, previews, and comments all go through the same Markdown component. The menu uses the per-comment actions the server reports, and copying uses the SDK's copyText. Math may contain code, escapes, or currency symbols, so math blocks are recognized by syntax node and converted only for display. Editing, copying, and storage always keep the raw Markdown.

**Paseo control check.** The public plugin SDK exports Markdown, TextInput, and copyText from `@getpaseo/plugin/client/ui`. Markdown accepts a string and provides Web/iOS/Android theming, tables, code, and links. The docs do not promise LaTeX math rendering. Reuse that control first and test inline and block math on the client versions we plan to support. If it is missing, ordinary paragraphs still go to the host, math nodes use a verified cross-platform math component, and unrendered math shows the TeX source. The host does not expose its comment editor for redirecting into a forge. AgentChat and the agent attachment source belong to agent sessions. The standalone comment control combines TextInput, labels, buttons, and the suggestion list. Check file picking and byte transfer on each platform before upload, and allow choosing an authorized workspace file as a fallback. Enable only verified sources per platform. The HTML prototype simulates these experiences with bundled Marked, DOMPurify, KaTeX MathML, and selection conversion. It does not prove host support for math, uploads, or selections. [SDK Markdown](https://paseo.sh/docs/plugins/reference#markdown) · [Native input and clipboard](https://paseo.sh/docs/plugins/reference#copy-and-paste)

| Adapter extension | Inputs, outputs, and responsibilities |
| --- | --- |
| Comment management | The comment DTO adds a stable ID, rawBody, permalink, updatedAt, and allowed actions. editComment and deleteComment check ownership by repository, item, and comment ID. Check the latest revision before editing. Platforms without conditional writes get a warning and best-effort conflict detection. Quotes are built locally and submitted through the existing addComment. Referencing a new issue uses createIssue(title, rawBody). |
| Autocomplete | suggest(ref, kind=user or item, query, cursor) returns user logins, display names, and usable bot markers, or an item's kind, number, and title. Account search follows instance visibility, and item search stays inside the target repository. GitLab MRs return this platform's reference syntax from the adapter. The client debounces briefly, cancels or drops stale requests, and isolates cached results by account and repository. |
| Comment attachments | Capabilities distinguish file source, comment attachment writes, and pre-upload support. The client keeps pending items and local placeholder IDs. The daemon checks repository, size, type, and target, then sends multipart and returns the remote ID and accessible link. Credentials stay in the daemon. |

**Forgejo 17.0.1 submission order.** The instance has PATCH and DELETE by commentId, plus POST assets. Uploading an attachment needs an existing comment ID. A new comment first posts a body that reads on its own, with local placeholders removed and file names used for attachment-only comments. After the ID arrives, files upload one by one and remote Markdown links are written back at their original positions. The UI shows that the comment is posted and each file's state. If upload succeeds but the link write fails, reuse the returned attachment IDs, and read back the comment and attachment list before retrying. If the body changed during editing, keep the original draft and let the user resolve the conflict. Platforms with pre-upload can upload first and post once. The adapter chooses the order, and the UI never reports a multi-step action as an atomic success. When uploads are not allowed, explain why and keep the draft. [Instance Swagger](https://forgejo.org/docs/v17.0/user/api/usage/)

Verification covers copying raw text, author, maintainer, and read-only permissions, deleted and externally edited comments, cross-repository suggestions, input methods, toolbar carets, tables and math, and partial attachment success after a network drop. Real network writes and platform compatibility are accepted in test repositories during implementation.

## Timeline, combined actions, and external links

The discussion read API extends to listTimeline. Forgejo uses GET /repos/{owner}/{repo}/issues/{index}/timeline. An adapter with fewer capabilities can emit comments only. When PR reviews are read separately, deduplicate by remote event or review ID. Comments still change through the existing comment write API. TimelineEntry is a discriminated union. Common fields include a platform-scoped event key, actor, createdAt, and web link. Payloads cover comments, state, labels, assignment, milestones, references, reviews, commits, and unknown events. Pagination merges by time and platform order. Edits change updatedAt while keeping the creation time. Private references show only what the current account can read, and unknown events keep their available time and link. Never infer from body keywords that labels, state, or mention notifications happened remotely.

Bottom button state derives from item state, canComment, canChangeState, draft or attachment state, and submission progress. Use a native compound action when the adapter has one. With only separate endpoints, post first under the comment and attachment protocol, then call setState after success. A failed comment leaves the state alone. A successful comment with a failed state change shows the posted comment and a separate state retry. On an unknown result, read back first and never resend the whole group. Guard against double taps, concurrent close, and an already-merged race. In-place editing mounts the same editor in the card by commentId, and a failed save keeps that card's draft. Temporary cursors, selections, pastes, and drops stay on the client. File picking, clipboard files, and dropped files all enter one attachment queue, and unrelated clipboard contents are not uploaded.

Details add canonicalWebUrl and optional metadata such as labels, assignees, PR branches, and review state. Use the remote html_url or web_url, verify HTTP(S) and the owning instance, and open only after a user click through the public client link capability. Tokens always stay in the daemon. When a reference source is not visible, keep a readable event summary. Acceptance covers same-second ordering, duplicate pages, edits that do not move items, cross-project references, partial success in combined actions, empty drafts, attachment-only comments, archived and merged items, and native clients without file clipboard support. [Instance timeline definition](https://forgejo.org/docs/v17.0/user/api/usage/)

## Write semantics and recovery

- Queries paginate per view. Network hiccups may retry reads, and only the current session is cached. After a comment succeeds, deduplicate by remote ID and refresh details. A state change refreshes the list, details, and related milestones, and the action is locked while it waits.
- Recheck the repository, number, and state before closing a given item. An already-closed item can just refresh, and an already-merged item shows its final state. A comment or review submission may have landed while its response was lost. Mark that result as unverified, read the latest state first, and let the user confirm instead of resending automatically.
- Check head before submitting a review and prefer a platform-atomic or version-conditioned write. Platforms that only precheck still have a race, so bind the original revision. If a line cannot be located reliably, ask the user to refresh and pick again. When several remote calls partially succeed, return the posted comment ID and the unsubmitted draft and recover each part. Mark the state unknown when the platform offers no way to verify it.
- A 401 means reconnect. A 403 means missing permission. A 404 also considers missing access, and a 429 follows the server's wait time. Offline editing still works on the current draft, and the user submits after reconnecting. Server logs record the operation, target, and request ID, and redact credentials and comment bodies.

## Adding a platform later

Add and register an adapter. Implement item lists, details, and comment mapping first, then state updates, reviews, and milestones. Capability descriptors provide the PR/MR name, supported actions, and limits. Add a platform-specific concept to the shared model only when a concrete use case appears. GitHub Discussions and Projects stay independent, and GitLab project paths keep the full nested path and the final repository name.

## Reference implementation and verification

Upstream provides a reference for list and detail layout, Markdown rendering, and Paseo RPC registration. Keep the copyright and license when adopting its MIT code. GitHub GraphQL queries, Projects fields, gh login state, and global node IDs belong only to the GitHub adapter. The native panel uses addWorkspacePanel, and the configuration entry uses the plugin settings screen. [Upstream source](https://github.com/alysnnix/paseo-github-integration/tree/aa435be4c0f542a0b0b9b7cc43a40e2e45f499bc) · [Paseo plugin API](https://paseo.sh/docs/plugins/reference)

After implementation, accept Gitea and Forgejo independently on two real test repositories and record the exact versions and permissions. Shared contract samples cover pagination, same-number isolation across repositories, references, close, and milestones. Platform-specific cases cover old and new lines, renamed files, a changed head, and partial success in a compound submission. The native panel is checked on desktop and narrow screens, with a keyboard, with a read-only account, after a timeout, and while switching repositories with old responses and drafts pending. Run write acceptance only on test repositories.

## Advisor review and tradeoffs

Paseo advisor Gemini 4 Neon (xhigh) took part in the architecture and interface review. We adopted a static registry, instance-level credentials, separate platform contract verification, per-file single-column diff loading, and recoverable review drafts saved by head. Narrow-layout decisions use the panel's actual width, and Paseo stores the current item, subpage, filters, and reading position in tab state. Large diffs render as a virtual list, and binary files show file information. Quoting is primarily an explicit menu action, with selection as an enhancement.

The advisor suggested deferring milestone management. Given the confirmed product scope and the existing Forgejo API, we kept the first-release milestone page, assignment, and state editing, and left project boards and agent links for later. Design acceptance walks the discussion and review paths first.

The second advisor round focused on the actual HTML. The prototype added line-note editing and removal, cross-file checks before submitting, quoting published line notes into the main discussion, and returning from an item to the original milestone. Closing an item and changing a list filter both keep the current reading context.

This round also checked Forgejo 17 timeline and phone/iPad interaction with the same Gemini Neon xhigh advisor. Styling and view switching stay in the client: layout follows the actual container width, and a reflow does not rebuild item identity or drafts. The relative position of a comment card in the detail scroll container is recorded and preserved as far as possible when entering or leaving edit mode. Preview switching saves the text selection. The native client uses panel measurement, the keyboard-visible area, and safe areas. The HTML review draft uses container queries and visualViewport. The narrow-screen detail navigation bar sits inside the vertical scroll area, and each scroll region handles only its own scrolling. Icons and avatars are display data, and TimelineEntry and the remote API keep their existing definitions.

Responsive acceptance covers 320, 390, 540, 768, 820, 1024, and 1366 px, focusing on edit state, selection, and draft when resizing 820 → 540 → 820. Device-level acceptance also covers iPad portrait and landscape, Split View, external keyboard and trackpad, system input methods, and the floating keyboard. HTML viewport tests do not replace native device acceptance.

## 0.1 implementation and acceptance

Both entry points register the same native panel. The client handles layout, input, and drafts. shared defines RPC input and output. server/providers.ts maps connection types to adapters, and Forgejo and Gitea share the REST implementation. The repository and token come from the daemon's private config. The Paseo host supplies React, React Query, Zod, and Markdown to the client.

Gemini Neon xhigh reviewed the source against this design. It fixed mobile input selection, line notes relocating on an old head, attachment links written back, numeric number search, and telling a network timeout apart from a local validation failure. Reading a changed file briefly reuses the latest diff per repository and head. Attachments upload after the comment, and Markdown links are written back last, so later attachment and state failures can resume on their own.

In 0.1, review drafts are saved per tab. Cross-device review drafts, the native photo library, consistent math rendering, and all Forgejo timeline styles still need later acceptance. Connection settings use a daemon file. Existing PR line notes can be read and quoted into the discussion. Targeted replies in the original thread, Projects, standalone Discussions, and the GitHub and GitLab adapters are not implemented yet.

### Cross-item navigation and caching

The root list keeps its own tab, query, page, and scroll position. Opening a link inside details pushes the current item type, number, discussion or file view, current diff file and page, and reading offset onto a stack. Revisiting the same item creates separate history entries, up to the last 50 jumps. Back pops one entry. The repository icon returns to the root list, and the arrow next to it opens the remote repository menu. History is isolated by workspace, connection, and repository within the current tab.

A narrow panel mounts only the visible list or the current details. A wide panel can show the list and current details side by side. History holds no components, comments, or diffs. React Query reuses server data in memory, hits it directly for 30 seconds, and on a later visit shows cached data while updating in the background. A manual refresh re-reads the active queries for the current repository, and a write invalidates that repository's related caches. Data without observers is usually collected after 5 minutes, and per-file diffs after 1 minute. A collected page is re-read when opened again. If a long discussion was collected, reading starts from the title.

A comment link in the same repository uses the visible timeline first. If the target is not visible yet, the plugin caches the single comment by workspace, connection, repository, item number, and comment ID. The server returns the body only after confirming the comment's ownership. Details then mount only the target comment, keeping the existing quote reply and attachment actions. An ordinary discussion reads its first activity page when the timeline enters the viewport, then paginates in the scroll direction. After jumping to a comment, the first scroll toward an edge locates the page containing it. Both sides share the location result and cache earlier and later activity separately. When prepending, the previous rows become the scroll anchor. Long comments and groups of repeated activity keep independent collapse state, and only a collapse control expands them.

[Long discussion and file change scrolling](long-page-scrolling.md) records the shared render window, comment location, and reading-position preservation when adding pages, along with acceptance results.
