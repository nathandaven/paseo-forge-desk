import { PushList } from "./pull";
import { ReadingBlock } from "./ReadingBlock";
import { useReadingWindow, type ReadingNavigation } from "./useReadingWindow";
import { useTimelineSide } from "./useTimelineSide";
import { groupActivity, timelinePageSize } from "../shared/timeline";
import { ForgeLinks, ForgeMarkdown } from "./markdown";
import { ActionMenu } from "./menu";
import { Action, Palette, uncertainWrite } from "./ui";
import React, {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { View, Text } from "react-native";
import { Icon, copyText, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useRpc } from "@getpaseo/plugin/client";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "../shared/contracts";
import { Button, Field, Row, Txt, useColors, cacheKey, readCache } from "./ui";
import { Editor } from "./editor";
import type { Attachment } from "./attachment";
type Who = {
  attachments?: boolean;
  imagesOnly?: boolean;
  login: string;
  write: boolean;
  archived: boolean;
  url: string;
};
const labels: Record<string, [string, string]> = {
  close: ["CircleCheck", "Closed this item"],
  reopen: ["RotateCcw", "Reopened this item"],
  label: ["Tag", "Updated labels"],
  milestone: ["Milestone", "Updated the milestone"],
  assignees: ["User", "Updated assignees"],
  issue_ref: ["Bookmark", "Referenced this item"],
  pull_ref: ["Bookmark", "Referenced this item"],
  comment_ref: ["Bookmark", "Referenced this comment"],
  commit_ref: ["GitCommit", "Referenced this item from a commit"],
  review: ["GitPullRequest", "Submitted a review"],
  pull_push: ["GitCommit", "Pushed commits"],
  change_title: ["Pencil", "Changed the title"],
  review_request: ["User", "Requested a review"],
  merge_pull: ["GitMerge", "Merged the PR"],
  pull_scheduled_merge: ["Clock", "Scheduled auto-merge when checks pass"],
  pull_cancel_scheduled_merge: ["X", "Cancelled auto-merge"],
};
export function Discussion({
  mergeBox,
  tabId,
  anchor,
  scrollToComment,
  viewportInfo,
  adjustScroll,
  recover,
  restoring,
  showTimeline,
  navigationRef,
  onReplyFocus,
  onReplyBlur,
  target,
  item,
  who,
  draft,
  save,
  onOpen,
}: {
  mergeBox: (scheduled: boolean) => React.ReactNode;
  tabId: string;
  target: api.Target;
  item: api.Item;
  anchor: { id: number; focused: boolean } | null;
  showTimeline: (id?: number) => void;
  scrollToComment: (y: number) => void;
  viewportInfo: () => { y: number; height: number };
  restoring: boolean;
  recover: (
    offset: (key: string) => number | undefined,
    settled: boolean,
  ) => boolean;
  adjustScroll: (delta: number) => void;
  navigationRef: React.Ref<ReadingNavigation>;
  onReplyFocus: () => void;
  onReplyBlur: () => void;
  who: Who;
  draft: string;
  save: (v: string) => void;
  onOpen: (n: number, k: api.Item["kind"]) => void;
}) {
  const c = useColors(),
    toast = useToast(),
    open = React.useContext(ForgeLinks).follow,
    query = useQueryClient(),
    read = useRpc(api.timeline),
    readComment = useRpc(api.comment),
    write = useRpc(api.mutate);
  // The host can remount a panel at a layout breakpoint. Keep the active edit
  // (including local attachments) in tab-scoped memory until save or cancel.
  type InlineEdit = {
    id: string;
    updated: string;
    body: string;
    files: Attachment[];
  };
  const editKey = useMemo(
    () => ["forge-desk-inline-edit", tabId, ...cacheKey(target), item.n],
    [tabId, target.workspaceId, target.connection, target.repo, item.n],
  );
  // A controlled input must receive each composing value in the same update.
  // Query observer notifications are batched and can feed the IME stale text.
  const [edit, setEdit] = useState<InlineEdit | null>(
    () => query.getQueryData<InlineEdit>(editKey) ?? null,
  );
  const latestEdit = useRef(edit);
  useLayoutEffect(() => {
    latestEdit.current = edit;
  }, [edit]);
  useLayoutEffect(
    () => () => {
      if (latestEdit.current) query.setQueryData(editKey, latestEdit.current);
      else query.removeQueries({ queryKey: editKey, exact: true });
    },
    [query, editKey],
  );
  const [menu, setMenu] = useState<api.Event | null>(null),
    [files, setFiles] = useState<Attachment[]>([]),
    [focusRequest, setFocusRequest] = useState<{ value: string }>();
  const [pending, confirm] = useState<"delete" | "state" | "reference" | null>(
      null,
    ),
    [title, setTitle] = useState(""),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [receipt, setReceipt] = useState<{
    id: number;
    remaining: Attachment[];
    uploaded?: number[];
    urls?: string[];
    next?: "open" | "closed";
  } | null>(null);
  const focusedId = anchor?.focused ? anchor.id : undefined;
  const [entered, setEntered] = useState(false);
  const [sides, setSides] = useState<{
    id: number;
    before: boolean;
    after: boolean;
  }>({ id: 0, before: false, after: false });
  useEffect(() => {
    if (!restoring || !focusedId) return;
    const key = [...cacheKey(target), "timeline-anchor", item.n, focusedId];
    setSides({
      id: focusedId,
      before: !!query.getQueryData([...key, -1]),
      after: !!query.getQueryData([...key, 1]),
    });
  }, [restoring, focusedId]);
  const beforeActive = !!focusedId && sides.id === focusedId && sides.before;
  const afterActive = !!focusedId && sides.id === focusedId && sides.after;
  const before = useTimelineSide(target, item.n, focusedId, -1, beforeActive);
  const after = useTimelineSide(target, item.n, focusedId, 1, afterActive);
  const endY = useRef<number | null>(null),
    lastGesture = useRef(0);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [uncertain, setUncertain] = useState(false),
    q = useInfiniteQuery({
      ...readCache,
      queryKey: [...cacheKey(target), "timeline", item.n, timelinePageSize],
      enabled: !anchor?.focused && (entered || !!anchor),
      initialPageParam: 1,
      queryFn: ({ pageParam }) =>
        read({ ...target, n: item.n, page: pageParam }),
      getNextPageParam: (last, all) =>
        last.length && last.at(-1)?.id !== all.at(-2)?.at(-1)?.id
          ? all.length + 1
          : undefined,
    });
  useImperativeHandle(navigationRef, () => ({
    mark: reading.mark,
    viewport: (y, height, direction) => {
      reading.check();
      requestEdge(y, height, direction);
    },
    async loadToEnd(stillCurrent) {
      let result = q;
      if (!result.data)
        result = await q.fetchNextPage({ cancelRefetch: false });
      while (stillCurrent() && result.hasNextPage && !result.error) {
        const last = result.data?.pages.at(-1)?.at(-1)?.id;
        result = await q.fetchNextPage({ cancelRefetch: false });
        if (
          last &&
          last === result.data?.pages.at(-1)?.at(-1)?.id &&
          result.hasNextPage
        )
          throw Error(
            "Timeline pagination stopped moving. Refresh and try again.",
          );
      }
      if (result.error) throw result.error;
    },
  }));
  const entries = useMemo(
    () =>
      Array.from(
        new Map((q.data?.pages.flat() || []).map((e) => [e.id, e])).values(),
      ),
    [q.data],
  );

  const scheduled = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].type === "pull_scheduled_merge") return true;
      if (entries[i].type === "pull_cancel_scheduled_merge") return false;
    }
    return false;
  }, [entries]);
  const single = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "comment", item.n, focusedId],
    enabled: !!focusedId,
    retry: false,
    initialData: () =>
      focusedId ? entries.find((e) => e.commentId === focusedId) : undefined,
    initialDataUpdatedAt: q.dataUpdatedAt,
    queryFn: () => readComment({ ...target, n: item.n, cid: focusedId! }),
  });
  const visible = useMemo(() => {
    if (!focusedId) return entries;
    const rows = [
      ...(beforeActive
        ? (before.data?.pages
            .slice()
            .reverse()
            .flatMap((p) => p.rows) ?? [])
        : []),
      ...(single.data && !single.error ? [single.data] : []),
      ...(afterActive ? (after.data?.pages.flatMap((p) => p.rows) ?? []) : []),
    ];
    return Array.from(new Map(rows.map((e) => [e.id, e])).values());
  }, [
    focusedId,
    entries,
    beforeActive,
    before.data,
    single.data,
    single.error,
    afterActive,
    after.data,
  ]);
  const groups = useMemo(() => groupActivity(visible), [visible]);
  const rootY = useRef<number | null>(null),
    listY = useRef<number | null>(null);
  const naturalHeight = useRef(0);
  const [readingSpace, setReadingSpace] = useState(0);
  const includeBody =
    !focusedId || !!(beforeActive && before.data && !before.hasNextPage);
  type Block = { key: string; event?: api.Event; group?: api.Event[] };
  const blocks = useMemo(() => {
    const result: Block[] = includeBody ? [{ key: "description" }] : [];
    for (const group of groups) {
      if (group.length >= 3) {
        result.push({ key: "group:" + group[0].id, group });
        if (!group.some((e) => expanded.has("group:" + e.id))) {
          const target = anchor && group.find((e) => e.commentId === anchor.id);
          if (target) result.push({ key: target.id, event: target });
          continue;
        }
      }
      for (const event of group) result.push({ key: event.id, event });
    }
    return result;
  }, [groups, includeBody, expanded, anchor]);
  const keys = useMemo(() => blocks.map((b) => b.key), [blocks]);
  const reading = useReadingWindow(
    keys,
    10,
    (key) => (key === "description" ? 160 : key.startsWith("group:") ? 40 : 96),
    viewportInfo,
    adjustScroll,
    () => {
      if (
        recover(
          reading.offset,
          focusedId ? !!single.data && sides.id === focusedId : !!q.data,
        )
      )
        handled.current = anchor;
      else locate();
      const { y, height } = viewportInfo();
      requestEdge(y, height);
    },
  );
  const [openedAssets, setOpenedAssets] = useState(new Set<number>());
  const handled = useRef<typeof anchor>(null);
  const [highlight, setHighlight] = useState<typeof anchor>(null);
  const anchorKey = useMemo(
    () => anchor && blocks.find((b) => b.event?.commentId === anchor.id)?.key,
    [blocks, anchor],
  );
  function syncOrigin() {
    if (rootY.current !== null && listY.current !== null)
      reading.setOrigin(rootY.current + listY.current);
  }
  function requestEdge(y: number, height: number, direction = 0) {
    const start = rootY.current;
    if (start === null || height <= 0) return;
    if (
      !focusedId &&
      endY.current !== null &&
      y + height >=
        (reading.offset("description") ?? start) +
          (includeBody ? reading.height("description") : 0) &&
      !entered
    )
      setEntered(true);
    if (!direction || Date.now() - lastGesture.current < 350) return;
    if (
      direction < 0 &&
      focusedId &&
      single.data &&
      y <= start + 150 &&
      !(
        beforeActive &&
        (!before.hasNextPage || before.isFetching || before.error)
      )
    ) {
      lastGesture.current = Date.now();
      setReadingSpace((space) =>
        Math.max(space, height - start - naturalHeight.current + 4),
      );
      reading.holdFirst();
      if (beforeActive) void before.fetchNextPage({ cancelRefetch: false });
      else
        setSides((v) => ({
          id: focusedId,
          before: true,
          after: v.id === focusedId && v.after,
        }));
    } else if (
      direction > 0 &&
      endY.current !== null &&
      y + height >= start + endY.current - 140
    ) {
      if (
        focusedId &&
        single.data &&
        !(
          afterActive &&
          (!after.hasNextPage || after.isFetching || after.error)
        )
      ) {
        lastGesture.current = Date.now();
        if (afterActive) void after.fetchNextPage({ cancelRefetch: false });
        else
          setSides((v) => ({
            id: focusedId,
            before: v.id === focusedId && v.before,
            after: true,
          }));
      } else if (!focusedId && q.hasNextPage && !q.isFetching && !q.error) {
        lastGesture.current = Date.now();
        void q.fetchNextPage({ cancelRefetch: false });
      }
    }
  }
  function locate() {
    if (!anchor || handled.current === anchor || !anchorKey) return;
    const y = reading.offset(anchorKey);
    if (y === undefined || !reading.measured(anchorKey)) return;
    handled.current = anchor;
    scrollToComment(y);
    setHighlight(anchor);
  }
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 2200);
    return () => clearTimeout(timer);
  }, [highlight]);
  useEffect(() => {
    if (!anchor || handled.current === anchor) return;
    if (visible.some((e) => e.commentId === anchor.id)) {
      locate();
      return;
    }
    if (focusedId || !q.data || q.isFetching || q.error) return;
    const pages = q.data.pages,
      tail = pages.at(-1)?.at(-1)?.id;
    if (!q.hasNextPage || (tail && tail === pages.at(-2)?.at(-1)?.id)) {
      handled.current = anchor;
      toast.error("Could not find that comment in this discussion.");
      return;
    }
    void q.fetchNextPage({ cancelRefetch: false });
  }, [
    anchor,
    visible,
    focusedId,
    q.data,
    q.isFetching,
    q.hasNextPage,
    q.error,
  ]);
  const canWrite = !who.archived && (!item.locked || who.write),
    canState =
      canWrite &&
      item.state !== "merged" &&
      (who.write || who.login === item.author);
  const cmd = (command: api.Command) =>
    write({ ...target, n: item.n, kind: item.kind, command });
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(String(e));
      if (uncertainWrite(e)) setUncertain(true);
    } finally {
      lock.current = false;
      setBusy(false);
      void query.invalidateQueries({ queryKey: cacheKey(target) });
    }
  }
  function quote(e: Pick<api.Event, "author" | "url" | "commentId" | "body">) {
    return (
      "@" +
      e.author +
      " wrote in " +
      (e.url || item.url + "#issuecomment-" + e.commentId) +
      ":\n\n" +
      e.body
        .split("\n")
        .map((l) => "> " + l)
        .join("\n") +
      "\n\n"
    );
  }
  function replyTo(e: Parameters<typeof quote>[0]) {
    const next = (draft ? draft + "\n\n" : "") + quote(e);
    save(next);
    setFocusRequest({ value: next });
  }
  async function finish(r: NonNullable<typeof receipt>) {
    let rest = [...r.remaining];
    let uploaded = [...(r.uploaded || [])],
      urls = [...(r.urls || [])];
    const checkpoint = () =>
      setReceipt({
        ...r,
        remaining: rest,
        uploaded: [...uploaded],
        urls: [...urls],
      });
    checkpoint();
    while (rest.length) {
      const f = rest[0];
      const result = await cmd({
        op: "attach",
        cid: r.id,
        file: f.name,
        base64: f.base64,
      });
      if (result.id) uploaded.push(result.id);
      else if (result.url) urls.push(result.url);
      else
        throw Error("The attachment service returned no attachment details.");
      rest = rest.slice(1);
      checkpoint();
    }
    if (uploaded.length) {
      await cmd({ op: "link-assets", cid: r.id, ids: uploaded });
      uploaded = [];
      checkpoint();
    }
    while (urls.length) {
      await cmd({ op: "link-images", cid: r.id, urls: urls.slice(0, 100) });
      urls = urls.slice(100);
      checkpoint();
    }
    if (r.next) await cmd({ op: "state", state: r.next });
    setReceipt(null);
  }
  function submit(change = false) {
    void run(async () => {
      const next = change
        ? item.state === "open"
          ? "closed"
          : "open"
        : undefined;
      if (!draft.trim() && !files.length) {
        if (next) await cmd({ op: "state", state: next });
        return;
      }
      const res = await cmd({
        op: "comment",
        body: draft.trim() || files.map((f) => f.name).join("\n"),
      });
      save("");
      setFiles([]);
      await finish({ id: res.id!, remaining: files, next });
      if (focusedId) showTimeline();
    });
  }
  async function copied(s: string) {
    try {
      await copyText(s);
      toast.show("Copied");
    } catch (e) {
      toast.error(String(e));
    }
    setMenu(null);
  }
  function renderEntry(e: api.Event) {
    if (!e.commentId) {
      const [icon, action] = labels[e.type] || ["Activity", e.type];
      return (
        <View
          key={e.id}
          collapsable={false}
          style={{
            borderLeftWidth: 2,
            borderColor: c.border,
            marginLeft: 16,
            paddingLeft: 10,
            gap: 4,
          }}
        >
          <Row>
            <View
              style={{
                borderRadius: 16,
                width: 30,
                height: 30,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.surface2,
                marginLeft: -25,
              }}
            >
              <Icon name={icon} size={16} color={c.foreground} />
            </View>
            <Txt bold>{e.author}</Txt>
            <Txt muted>
              {e.push?.force
                ? "Force pushed"
                : e.push?.ids.length
                  ? "Pushed " + e.push.ids.length + " commits"
                  : action}{" "}
              · {new Date(e.at).toLocaleString()}
            </Txt>
          </Row>
          {!!e.push?.ids.length && (
            <PushList ids={e.push.ids} target={target} />
          )}
          {e.type === "pull_push" && !e.push?.ids.length && (
            <Action
              label="View PR commits"
              onPress={() => open(item.url + "/commits")}
            />
          )}
          {e.oldTitle && (
            <Text
              style={{
                textDecorationLine: "line-through",
                color: c.foregroundMuted,
              }}
            >
              {e.oldTitle}
            </Text>
          )}
          {e.type === "commit_ref" && e.targetUrl ? (
            <Text
              accessibilityRole="link"
              accessibilityLabel={"View commit " + e.target}
              onPress={() => open(e.targetUrl)}
              style={{
                color: c.accent,
                fontSize: 14,
                lineHeight: 21,
                paddingVertical: 4,
              }}
            >
              {e.target} ↗
            </Text>
          ) : e.targetUrl ? (
            <Button
              label={e.target || "View source reference"}
              onPress={() => void open(e.targetUrl)}
            />
          ) : (
            !!e.target && <Txt>{e.target}</Txt>
          )}
          {e.type === "review" && e.body ? (
            <ForgeMarkdown>{e.body}</ForgeMarkdown>
          ) : null}
          {e.reviewId > 0 && (
            <ReviewNotes
              target={target}
              n={item.n}
              reviewId={e.reviewId}
              reply={
                canWrite
                  ? (r) => {
                      replyTo({ ...r, commentId: 0 });
                    }
                  : undefined
              }
            />
          )}
        </View>
      );
    }
    const own =
      edit?.id === e.id && canWrite && (who.write || e.author === who.login);
    return (
      <View
        key={(focusedId ? "focused:" : "") + e.id}
        style={{
          borderWidth: 1,
          borderColor: highlight?.id === e.commentId ? c.accent : c.border,
          borderRadius: 5,
        }}
      >
        <View
          style={{
            padding: 7,
            backgroundColor: c.surface1,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <View style={{ flexShrink: 1 }}>
            <Txt bold>{e.author}</Txt>
            <Txt muted>{new Date(e.at).toLocaleString()}</Txt>
          </View>
          <ActionMenu
            label="Comment actions"
            icon="Ellipsis"
            options={() => ({
              entries: [
                ...(canWrite
                  ? [
                      {
                        label: "Reply with quote",
                        icon: "Quote",
                        run: () => {
                          replyTo(e);
                        },
                      },
                    ]
                  : []),
                {
                  label: "Copy link",
                  icon: "Link",
                  run: () =>
                    void copied(
                      e.url || item.url + "#issuecomment-" + e.commentId,
                    ),
                },
                {
                  label: "Copy Markdown",
                  icon: "Copy",
                  run: () => void copied(e.body),
                },
                ...(canWrite
                  ? [
                      {
                        label: "Reference in a new issue",
                        icon: "CircleDot",
                        run: () => {
                          setMenu(e);
                          setTitle("");
                          confirm("reference");
                        },
                      },
                    ]
                  : []),
                ...(canWrite && (who.write || who.login === e.author)
                  ? [
                      {
                        label: "Edit",
                        icon: "Pencil",
                        run: () => {
                          setEdit({
                            id: e.id,
                            updated: e.updated,
                            body: e.body,
                            files: [],
                          });
                        },
                      },
                      {
                        label: "Delete",
                        icon: "Trash2",
                        danger: true,
                        run: () => {
                          setMenu(e);
                          confirm("delete");
                        },
                      },
                    ]
                  : []),
              ],
              reactions: canWrite
                ? (["+1", "heart", "hooray"] as const).map((emoji, i) => ({
                    label: ["👍", "❤️", "🎉"][i],
                    run: () =>
                      void run(async () => {
                        await cmd({
                          op: "react",
                          cid: e.commentId,
                          emoji,
                          remove: false,
                        });
                      }),
                  }))
                : undefined,
            })}
          />
        </View>
        <View style={{ padding: 10 }}>
          {own ? (
            <Editor
              allowAttachments={who.attachments !== false}
              imagesOnly={who.imagesOnly}
              target={target}
              value={edit.body}
              set={(body) =>
                setEdit((prev) =>
                  prev?.id === e.id ? { ...prev, body } : prev,
                )
              }
              files={edit.files}
              setFiles={(next) =>
                setEdit((prev) =>
                  prev?.id === e.id
                    ? {
                        ...prev,
                        files:
                          typeof next === "function" ? next(prev.files) : next,
                      }
                    : prev,
                )
              }
              editing
              busy={busy}
              onCancel={() => setEdit(null)}
              onSend={() =>
                void run(async () => {
                  await cmd({
                    op: "edit",
                    cid: e.commentId,
                    updated: edit.updated,
                    body: edit.body,
                  });
                  setEdit(null);
                  await finish({
                    id: e.commentId,
                    remaining: edit.files,
                  });
                })
              }
            />
          ) : (
            <>
              <CommentBody
                body={e.body}
                expanded={expanded.has(e.id)}
                toggle={() =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    if (next.has(e.id)) next.delete(e.id);
                    else next.add(e.id);
                    return next;
                  })
                }
              />
              {e.attachments?.length !== 0 && (
                <Assets
                  target={target}
                  cid={e.commentId}
                  show={openedAssets.has(e.commentId)}
                  toggle={() =>
                    setOpenedAssets((previous) => {
                      const next = new Set(previous);
                      if (!next.delete(e.commentId)) next.add(e.commentId);
                      return next;
                    })
                  }
                  attachments={e.attachments}
                  open={open}
                />
              )}
            </>
          )}
        </View>
      </View>
    );
  }
  return (
    <View
      collapsable={false}
      onLayout={(e) => {
        rootY.current = e.nativeEvent.layout.y;
        naturalHeight.current = e.nativeEvent.layout.height - readingSpace;
        const { y, height } = viewportInfo();
        requestEdge(y, height);
        syncOrigin();
      }}
      style={{ gap: 10 }}
    >
      {q.isLoading && <Txt muted>Reading timeline…</Txt>}
      {!focusedId && q.error && <Txt>{String(q.error)}</Txt>}
      {focusedId && (
        <>
          {single.isLoading && <Txt muted>Reading the referenced comment…</Txt>}
          {single.error && (
            <>
              <Txt>{String(single.error)}</Txt>
              <Button
                label="Find in timeline"
                onPress={() => showTimeline(focusedId)}
              />
              <Button
                label="Retry reading comment"
                onPress={() => void single.refetch()}
              />
            </>
          )}
        </>
      )}
      {beforeActive && before.error && (
        <Button
          label="Retry loading earlier activity"
          onPress={() =>
            void (before.isFetchNextPageError
              ? before.fetchNextPage()
              : before.refetch())
          }
        />
      )}
      <View
        style={{ gap: 10 }}
        onLayout={(e) => {
          listY.current = e.nativeEvent.layout.y;
          syncOrigin();
        }}
      >
        {blocks.map((block, i) => {
          const { key, event, group } = block;
          const near = i >= reading.range.first && i < reading.range.end;
          const mounted =
            near ||
            (event && edit?.id === key) ||
            (key === anchorKey &&
              (handled.current !== anchor || highlight === anchor));
          let content: React.ReactNode;
          if (!mounted)
            return (
              <View
                key={"spacer:" + key}
                style={{ height: reading.height(key) }}
              />
            );
          if (event) content = renderEntry(event);
          else if (group) {
            const first = group[0],
              open = group.some((e) => expanded.has("group:" + e.id));
            content = (
              <Action
                icon={open ? "ChevronDown" : "ChevronRight"}
                label={
                  (open ? "Collapse" : "Expand") +
                  " " +
                  group.length +
                  (first.commentId
                    ? " duplicate comments"
                    : " timeline events") +
                  " · " +
                  first.author
                }
                onPress={() =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    for (const e of group) {
                      if (open) next.delete("group:" + e.id);
                      else next.add("group:" + e.id);
                    }
                    return next;
                  })
                }
              />
            );
          } else
            content = (
              <CommentBody
                body={item.body}
                description
                expanded={expanded.has(key)}
                toggle={() =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(key)) next.add(key);
                    return next;
                  })
                }
              />
            );
          return (
            <ReadingBlock
              key={key}
              id={key}
              observe={reading.observe}
              measure={reading.measure}
            >
              {content}
            </ReadingBlock>
          );
        })}
      </View>
      <View
        onLayout={(ev) => {
          endY.current = ev.nativeEvent.layout.y;
          reading.check();
        }}
        style={{ height: 1 }}
      />
      {anchor && handled.current !== anchor && q.isFetching && (
        <Txt muted>Locating comment…</Txt>
      )}
      {afterActive && after.error && (
        <Button
          label="Retry loading later activity"
          onPress={() =>
            void (after.isFetchNextPageError
              ? after.fetchNextPage()
              : after.refetch())
          }
        />
      )}
      {!focusedId && q.error && (
        <Button
          label="Retry loading activity"
          onPress={() =>
            void (q.isFetchNextPageError ? q.fetchNextPage() : q.refetch())
          }
        />
      )}
      {(before.isFetching || after.isFetching || q.isFetchingNextPage) && (
        <Txt muted>Loading activity…</Txt>
      )}
      {uncertain && (
        <>
          <Txt>
            Check the remote before retrying. Refresh the timeline to confirm
            the server state, then decide.
          </Txt>
          <Button
            label="I checked the remote"
            onPress={() => setUncertain(false)}
          />
        </>
      )}
      {receipt && (
        <>
          <Txt>
            Comment saved, {receipt.remaining.length} attachments left
            {receipt.next ? ", state update pending" : ""}.
          </Txt>
          <Button
            label="Continue unfinished work"
            disabled={busy || uncertain}
            onPress={() => void run(() => finish(receipt))}
          />
        </>
      )}
      {mergeBox(scheduled)}
      {canWrite && !receipt && (
        <Editor
          allowAttachments={who.attachments !== false}
          imagesOnly={who.imagesOnly}
          target={target}
          value={draft}
          set={save}
          files={files}
          setFiles={setFiles}
          busy={busy || uncertain}
          focusRequest={focusRequest}
          onFocus={onReplyFocus}
          onBlur={onReplyBlur}
          onSend={() => submit()}
          onState={canState ? () => confirm("state") : undefined}
          stateLabel={
            (item.state === "open" ? "Close" : "Reopen") +
            (item.kind === "pull" ? " PR" : " issue")
          }
        />
      )}
      {focusedId && readingSpace > 0 && (
        <View style={{ height: readingSpace }} />
      )}
      <Modal
        title={
          pending === "delete"
            ? "Delete this comment?"
            : pending === "reference"
              ? "Reference in a new issue"
              : "Update item state?"
        }
        open={!!pending}
        onOpenChange={(v) => {
          if (!v) {
            confirm(null);
            setMenu(null);
          }
        }}
      >
        <Modal.Content>
          <Palette.Provider value={c}>
            <Txt>
              {target.repo} #{item.n} · {item.title}
            </Txt>
            {pending === "reference" && (
              <Field
                value={title}
                onChangeText={setTitle}
                placeholder="New issue title"
              />
            )}
            <Button
              label="Confirm"
              disabled={busy || (pending === "reference" && !title.trim())}
              onPress={() => {
                const op = pending,
                  e = menu;
                confirm(null);
                setMenu(null);
                if (op === "state") submit(true);
                else if (e)
                  void run(async () => {
                    if (op === "delete") {
                      await cmd({
                        op: "delete",
                        cid: e.commentId,
                        updated: e.updated,
                      });
                      if (focusedId) showTimeline();
                    } else {
                      const r = await cmd({
                        op: "create",
                        title,
                        body: quote(e),
                      });
                      onOpen(r.id!, "issue");
                    }
                  });
              }}
            />
          </Palette.Provider>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function CommentBody({
  description = false,
  body,
  expanded,
  toggle,
}: {
  body: string;
  description?: boolean;
  expanded: boolean;
  toggle: () => void;
}) {
  const preview = useMemo(() => {
    const cut = body.slice(0, 1000).split("\n").slice(0, 10).join("\n");
    return body.length > 1600 || body.split("\n", 21).length > 20 ? cut : null;
  }, [body]);
  return (
    <>
      {preview !== null && !expanded ? (
        <ForgeMarkdown>{preview + "…"}</ForgeMarkdown>
      ) : (
        <ForgeMarkdown>{body}</ForgeMarkdown>
      )}
      {preview !== null && (
        <Action
          icon={expanded ? "ChevronUp" : "ChevronDown"}
          label={
            description
              ? expanded
                ? "Collapse description"
                : "Expand full description"
              : expanded
                ? "Collapse comment"
                : "Expand full comment"
          }
          onPress={toggle}
        />
      )}
    </>
  );
}
function Assets({
  show,
  toggle,
  target,
  cid,
  attachments,
  open,
}: {
  target: api.Target;
  cid: number;
  show: boolean;
  toggle: () => void;
  attachments?: api.CommentAttachment[];
  open: (url: string) => void;
}) {
  const read = useRpc(api.assets);
  const q = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "assets", cid],
    queryFn: () => read({ ...target, cid }),
    enabled: attachments === undefined,
    staleTime: 60000,
  });
  const files = attachments ?? q.data;
  if (!files?.length) return null;
  return (
    <View>
      <Button
        label={show ? "Hide attachments" : "View attachments"}
        onPress={toggle}
      />
      {show && (
        <>
          {files.map((a) => (
            <Button key={a.id} label={a.name} onPress={() => open(a.url)} />
          ))}
        </>
      )}
    </View>
  );
}
function ReviewNotes({
  target,
  n,
  reviewId,
  reply,
}: {
  target: api.Target;
  n: number;
  reviewId: number;
  reply?: (r: { author: string; body: string; url: string }) => void;
}) {
  const read = useRpc(api.reviewNotes),
    q = useInfiniteQuery({
      ...readCache,
      queryKey: [...cacheKey(target), "reviewNotes", n, reviewId],
      initialPageParam: 1,
      queryFn: ({ pageParam }) =>
        read({ ...target, n, reviewId, page: pageParam }),
      getNextPageParam: (last, all) =>
        last.length > 0 ? all.length + 1 : undefined,
    });
  return (
    <View>
      {q.error && <Txt>{String(q.error)}</Txt>}
      {q.data?.pages.flat().map((r) => (
        <View key={r.id}>
          <Txt bold>
            {r.path} · {r.line}
          </Txt>
          <Txt muted>{r.author}</Txt>
          <ForgeMarkdown>{r.body}</ForgeMarkdown>
          {reply && (
            <Button label="Quote in discussion" onPress={() => reply(r)} />
          )}
        </View>
      ))}
      {q.hasNextPage && (
        <Button
          label="More line notes"
          onPress={() => void q.fetchNextPage()}
        />
      )}
    </View>
  );
}
