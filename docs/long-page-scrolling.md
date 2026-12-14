# Scrolling long discussions and file changes

The shared window is in place. The existing PR file changes page sets the reading baseline. The first batch covers issue discussions, PR discussions, and PR file changes. Other pages join when they grow long in the same way.

## Starting from the current implementation

| Entry | What already works | What this change solves |
| --- | --- | --- |
| Issue / PR discussion | Shared Discussion, 20 events per timeline page, summaries for long comments, manual expansion for repeated activity | The deeper the reader goes, the more Markdown and attachment components stay mounted for read comments. The first post can also be a very long Markdown body |
| Comment link | Reads the target comment first, then finds neighbouring pages when scrolling up or down. Compensates positions when prepending | Make jumps, page fills, and back use one reading position instead of several callbacks changing the scroll offset in sequence |
| PR file changes | Loads files on demand, reserves space with measured heights for distant bodies, collapses files | Extract the proven window logic while keeping file collapse, context, and line notes |

## One scroll container, one shared window

Keep the panel's native ScrollView. Add a client hook (working name useReadingWindow) that extracts ordered content-block measurement and visible-range calculation from Review. The panel passes only the scroll position, visible height, and user scroll direction to the current view. Scroll and layout events coalesce into one frame, and only a visible-range change updates body rendering.

The page describes each reading block with a stable ID. In a discussion a block can be the first post, a comment, or a summary of an activity group. In file changes a block is one file. The window stores each block's position and measured height, mounts bodies for the current screen plus a buffer before and after, and leaves a light shell for the rest. A measured value wins, and an initial estimate is used only for unmeasured blocks. The first release keeps the file page's buffer distance and raises it if fast iPhone scrolling shows blank areas. A comment being edited, the current jump target, and blocks used for position compensation stay mounted temporarily and are released when the action ends.

The shared scope stops there. The window tells the page which edge the reader is near, and existing queries still decide which page to read, whether to retry, and when to stop. An ordinary discussion paginates downward with the gesture. Jumping to a comment supports both directions, and the file page loads when a collapse brings later files into view. A layout correction or the keyboard opening updates only the window and does not count as a user page turn. React Query keeps owning the cache. The window stores layout and a little interaction state.

## Keeping the current reading position

- **Prepending pages.** Before inserting, record the stable ID of the first visible item on screen and its offset from the top. After inserting, hold that item temporarily, and once layout finishes, compensate by the measured offset difference of the same item without animation. If the host already preserves the position, the difference is zero. Appending downward only lengthens the page. The loading hint appears at the matching edge, and existing bodies stay readable.
- **Late images and attachments.** Reserve space when the size is known. When a block above the screen grows because of an image, an attachment, or Markdown reflow, reuse the same reading-position compensation. Correct once per frame even if several blocks grow. While the finger is still dragging, follow the current position so a stale offset does not pull the reader back.
- **Tapping a reference or going back.** Use the target cache first, and fall back to the single-comment read. Locate and highlight after the target mounts and is measured, then return to ordinary on-demand loading. If the target is inside a manually collapsed group, the direct page shows that comment on its own, and going back keeps the group's collapse choice. History stores the block ID and on-screen offset, tries the old pixel position if the block is missing, and returns to the item title when the cache is gone and nothing can be located. A navigation change cancels any earlier asynchronous locate.
- **Collapse, editing, and the keyboard.** A collapse uses the tapped header as the reference and keeps the space newly opened below it. Expanded selections, opened attachments, and drafts follow stable IDs and continue after scrolling away and back. During a quote reply or an explicit edit, keyboard avoidance owns the input position and reading compensation stands back. Re-measure after rotating the screen, changing the panel width, or toggling diff wrapping.
- **One very long item.** Use the existing long-comment summary for a long first post and parse only the visible text until the user expands it. Windowed rendering mainly fixes many blocks mounting at once. If the measured bottleneck is one expanded giant body or one diff, render it in batches by top-level Markdown block or diff hunk while keeping table, math, and code boundaries.

## Implementation and acceptance

1. Extract the window from the file page first. Compare the same long PR before and after, checking collapse, line-note positions, context expansion, next page, and scroll back. If the file page feels worse, fix the window first.
2. Add the shared discussion component for issues and PRs in one step. Move ordinary reading first, then comment jumps, prepend, and back. Keep the current single-comment RPC, neighbouring-page location, and request deduplication. The first release keeps the existing dependencies, pagination APIs, and cache lifetimes.
3. Accept on fixed samples in a narrow sidebar, on desktop, and on an iPhone 13 native client. The table below is the acceptance target. Completed checks appear at the end.

| Scenario | Pass condition |
| --- | --- |
| 300 mixed-length comments and 50 files, scrolling down and back up | Record mounted Markdown and diff counts and requested page numbers. Heavy components follow the visible area and temporary holds, do not keep accumulating after more pages, and remote pages are not all fetched early |
| Stop deep in a discussion, prepend, append, and let an image above load late | Compare the on-screen position of the same visible text. When still, the target error for a prepend or a growing block above is at most 2 logical pixels. Check intermediate frames in a screen recording: it must not jump away and snap back. Fast scrolling shows no full-screen blank |
| Cold cache, tap a deep comment, open another item, go back | The first readable body is the target comment. A direct jump does not grow requests linearly with earlier pages, and back continues from the same passage. The last of two quick link taps wins |
| Editing, collapse, rotation, weak network | Draft, focus, and manual collapse choices survive. A page failure shows a retry only at the failing edge, and the text and reading position stay |

The first release keeps light shells for read blocks and the raw data in active queries. Jump to bottom also keeps the current cancellable page-by-page read. If device memory still grows noticeably with browsing depth, measure shell count, active page data, and single-body cost separately and fix the main cause.


## Verification this round

Issues and PR discussions share Discussion. useReadingWindow drives both discussions and file changes, stores layout by stable ID, and uses binary search for the mount range. A comment being edited stays mounted. History prefers the content ID and on-screen offset, and older history can still use pixel offsets. Web uses one ResizeObserver to measure visible comments in batches, and native uses onLayout.

In a 390 × 844 Paseo Web window with simulated RPC, 300 mixed-length comments produced actual comment counts of 5, 7, 8, and 7 across four scroll samples. Growing a full comment above the viewport by 110 CSS pixels moved the visible reference text by at most 0 over 15 consecutive frames. After reading another item and going back, the test link returned from y 240 to y 240. After the inline editor scrolled out of view and the panel widened from 390 to 768 px, the draft could still be edited. We also tested two-way page fills around a quoted comment, manual expansion of repeated activity, and browsing more than 50 files in a wide panel before going back to a line note. These are fixed-sample results. Frame rate and peak memory on an iPhone 13 native client still need real-device measurement. When one expanded comment reflows internally, the whole comment is the measurement unit.
