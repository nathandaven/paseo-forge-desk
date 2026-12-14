import React, { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../shared/contracts";
import { Action, Field, Row, Txt, cacheKey, useColors, useLink } from "./ui";

const labels: Record<string, string> = {
  waiting: "Waiting",
  queued: "Queued",
  pending: "Pending",
  requested: "Requested",
  blocked: "Blocked",
  running: "Running",
  in_progress: "In progress",
  success: "Success",
  failure: "Failure",
  cancelled: "Cancelled",
  canceled: "Cancelled",
  skipped: "Skipped",
  timed_out: "Timed out",
  neutral: "Neutral",
  action_required: "Action required",
  completed: "Completed",
};
const active = (state: string) =>
  [
    "waiting",
    "queued",
    "pending",
    "requested",
    "blocked",
    "running",
    "in_progress",
  ].includes(state);
function Status({ state }: { state: string }) {
  const c = useColors();
  return (
    <Text
      style={{
        fontSize: 12,
        color:
          state === "success"
            ? c.statusSuccess
            : ["failure", "timed_out"].includes(state)
              ? c.statusDanger
              : active(state)
                ? c.accent
                : c.foregroundMuted,
      }}
    >
      {labels[state] || state}
    </Text>
  );
}
function Pager({
  page,
  count,
  size,
  set,
}: {
  page: number;
  count: number;
  size: number;
  set: (page: number) => void;
}) {
  return (
    <Row>
      {page > 1 && (
        <Action label="Previous page" onPress={() => set(page - 1)} />
      )}
      {count === size && (
        <Action label="Next page" onPress={() => set(page + 1)} />
      )}
    </Row>
  );
}
type Props = { target: api.Target; writable: boolean };
export function ActionsPage({
  target,
  writable,
  selected,
  select,
  page,
  setPage,
}: Props & {
  selected?: number;
  select: (id?: number) => void;
  page: number;
  setPage: (page: number) => void;
}) {
  const list = useRpc(api.actionRuns),
    c = useColors();
  const q = useQuery({
    queryKey: [...cacheKey(target), "actions", "runs", page],
    queryFn: () => list({ ...target, page }),
    enabled: !selected,
    retry: false,
    refetchInterval: !selected && page === 1 ? 15000 : false,
  });
  if (selected)
    return (
      <RunDetail
        key={selected}
        target={target}
        writable={writable}
        id={selected}
        initial={q.data?.find((r) => r.id === selected)}
        back={() => select(undefined)}
      />
    );
  return (
    <View style={{ gap: 6 }}>
      {writable && (
        <Dispatch
          target={target}
          onSent={() => {
            setPage(1);
            void q.refetch();
          }}
        />
      )}
      {q.isPending && <Txt muted>Reading workflow runs…</Txt>}
      {q.error && (
        <Txt>
          Could not read Actions. Check that the repository has Actions enabled,
          that the token has the right permissions, and that the server version
          supports them. {String(q.error)}
        </Txt>
      )}
      {q.data?.length === 0 && <Txt muted>No workflow runs on this page</Txt>}
      {q.data?.map((run) => (
        <Pressable
          key={run.id}
          accessibilityRole="button"
          accessibilityLabel={"Run #" + run.number + " " + run.title}
          onPress={() => select(run.id)}
          style={{
            gap: 4,
            borderBottomWidth: 1,
            borderColor: c.border,
            paddingVertical: 9,
          }}
        >
          <Row>
            <Status state={run.state} />
            <Txt muted size={12}>
              #{run.number} · {run.workflow}
            </Txt>
          </Row>
          <Text
            numberOfLines={2}
            style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}
          >
            {run.title}
          </Text>
          <Txt muted size={12}>
            {[
              run.branch,
              run.event,
              run.actor,
              run.at && new Date(run.at).toLocaleString(),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Txt>
        </Pressable>
      ))}
      <Pager page={page} set={setPage} count={q.data?.length ?? 0} size={20} />
    </View>
  );
}
function RunDetail({
  target,
  writable,
  id,
  initial,
  back,
}: Props & { id: number; initial?: api.ActionRun; back: () => void }) {
  const [page, setPage] = useState(1),
    [job, select] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<"cancel" | "rerun" | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const pollUntil = useRef(0);
  const lock = useRef(false),
    query = useQueryClient(),
    detail = useRpc(api.actionRunDetail),
    list = useRpc(api.actionJobs),
    control = useRpc(api.controlRun);
  const key = [...cacheKey(target), "actions"],
    input = { ...target, id },
    open = useLink(initial?.url ?? "");
  const run = useQuery({
    queryKey: [...key, "run", id],
    queryFn: () => detail(input),
    initialData: initial,
    initialDataUpdatedAt: 0,
    retry: false,
    refetchInterval: (q) =>
      active(q.state.data?.state ?? "") || Date.now() < pollUntil.current
        ? 5000
        : false,
  });
  const live = active(run.data?.state ?? ""),
    operation = live ? "cancel" : "rerun";
  const jobs = useQuery({
    queryKey: [...key, "jobs", id, page, live],
    queryFn: () => list({ ...input, page }),
    retry: false,
    refetchInterval: live ? 5000 : false,
  });
  if (!run.data)
    return (
      <View>
        <Action label="Run list" icon="ChevronLeft" onPress={back} />
        <Txt muted>{run.error ? String(run.error) : "Reading run…"}</Txt>
      </View>
    );
  const runUrl = run.data.url;
  async function submit() {
    if (lock.current || confirm !== operation) return;
    lock.current = true;
    setBusy(true);
    setConfirm(null);
    setNotice("");
    try {
      await control({ ...input, operation });
      pollUntil.current = Date.now() + 30000;
      setNotice(
        operation === "cancel" ? "Cancellation requested" : "Rerun requested",
      );
      await query.invalidateQueries({ queryKey: key });
    } catch (e) {
      setNotice(String(e));
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <Row>
        <Action label="Run list" icon="ChevronLeft" onPress={back} />
        {!!runUrl && (
          <Action
            label="Open original page"
            icon="ExternalLink"
            onPress={() => void open(runUrl)}
          />
        )}
      </Row>
      <Txt bold>
        #{run.data.number} {run.data.title}
      </Txt>
      <Row>
        <Status state={run.data.state} />
        <Txt muted size={12}>
          {[run.data.workflow, run.data.branch, run.data.sha.slice(0, 8)]
            .filter(Boolean)
            .join(" · ")}
        </Txt>
      </Row>
      {run.error && <Txt>{String(run.error)}</Txt>}
      {writable && (
        <Row>
          {confirm === operation ? (
            <>
              <Action
                label={
                  operation === "cancel"
                    ? "Confirm cancelling this run"
                    : "Confirm rerun"
                }
                onPress={() => void submit()}
              />
              <Action label="Back" onPress={() => setConfirm(null)} />
            </>
          ) : (
            <Action
              label={live ? "Cancel run" : "Rerun"}
              disabled={busy || !!run.error}
              onPress={() => setConfirm(operation)}
            />
          )}
        </Row>
      )}
      {!!notice && <Txt muted>{notice}</Txt>}
      <Txt bold>Jobs</Txt>
      {jobs.isLoading && <Txt muted>Reading jobs…</Txt>}
      {jobs.error && <Txt>{String(jobs.error)}</Txt>}
      {jobs.data?.length === 0 && <Txt muted>No jobs on this page</Txt>}
      {jobs.data?.map((j) => (
        <View key={j.id}>
          <Row>
            <Action
              label={j.name}
              active={job === j.id}
              icon={job === j.id ? "ChevronDown" : "ChevronRight"}
              onPress={() => select(job === j.id ? null : j.id)}
            />
            <Status state={j.state} />
          </Row>
          {job === j.id && <JobDetail target={target} id={j.id} live={live} />}
        </View>
      ))}
      <Pager
        page={page}
        set={(p) => {
          setPage(p);
          select(null);
        }}
        count={jobs.data?.length ?? 0}
        size={30}
      />
    </View>
  );
}
function JobDetail({
  target,
  id,
  live,
}: {
  target: api.Target;
  id: number;
  live: boolean;
}) {
  const [show, setShow] = useState(false),
    detail = useRpc(api.actionJobDetail),
    read = useRpc(api.actionLog),
    c = useColors();
  const key = [...cacheKey(target), "actions", "job", id, live],
    input = { ...target, id };
  const job = useQuery({
    queryKey: key,
    queryFn: () => detail(input),
    retry: false,
    refetchInterval: live ? 5000 : false,
  });
  const log = useQuery({
    queryKey: [...key, "log"],
    queryFn: () => read(input),
    enabled: show,
    retry: false,
    refetchInterval: show && live ? 10000 : false,
  });
  return (
    <View style={{ paddingLeft: 10, gap: 4 }}>
      {job.error && <Txt>{String(job.error)}</Txt>}
      {job.data?.steps.map((s, i) => (
        <Row key={i}>
          <Status state={s.state} />
          <Txt size={13}>{s.name}</Txt>
        </Row>
      ))}
      <Row>
        <Action
          label={show ? "Hide logs" : "View logs"}
          icon="Terminal"
          onPress={() => setShow(!show)}
        />
      </Row>
      {show &&
        (log.isPending ? (
          <Txt muted>Reading logs…</Txt>
        ) : log.error ? (
          <Txt muted>
            Logs are not available yet. Some platforms only provide them after a
            job finishes. {String(log.error)}
          </Txt>
        ) : (
          <Text
            selectable
            style={{
              backgroundColor: c.surface1,
              color: c.foreground,
              padding: 8,
              fontFamily: "monospace",
              fontSize: 12,
            }}
          >
            {log.data || "No log output yet"}
          </Text>
        ))}
    </View>
  );
}

function Dispatch({
  target,
  onSent,
}: {
  target: api.Target;
  onSent: () => void;
}) {
  const [expanded, setExpanded] = useState(false),
    [workflow, setWorkflow] = useState(""),
    [ref, setRef] = useState(""),
    [inputs, setInputs] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const dispatch = useRpc(api.dispatchAction),
    lock = useRef(false);
  async function submit() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      let values: Record<string, string> = {};
      if (inputs.trim()) {
        try {
          values = JSON.parse(inputs);
        } catch {
          throw Error("Inputs must be a JSON object");
        }
        if (
          !values ||
          Array.isArray(values) ||
          typeof values !== "object" ||
          Object.values(values).some((v) => typeof v !== "string")
        )
          throw Error("Inputs must be string key-value pairs");
      }
      await dispatch({
        ...target,
        workflow: workflow.trim(),
        ref: ref.trim(),
        inputs: values,
      });
      setMessage("Dispatch request submitted");
      setExpanded(false);
      onSent();
    } catch (e) {
      setMessage(String(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 5 }}>
      <Row>
        <Action
          label={expanded ? "Collapse" : "Run a workflow manually"}
          icon="Play"
          onPress={() => setExpanded(!expanded)}
        />
      </Row>
      {expanded && (
        <>
          <Field
            accessibilityLabel="Workflow file name"
            placeholder="Workflow file name, for example ci.yml"
            value={workflow}
            onChangeText={setWorkflow}
          />
          <Field
            accessibilityLabel="Branch or tag"
            placeholder="Branch or tag"
            value={ref}
            onChangeText={setRef}
          />
          <Field
            accessibilityLabel="Workflow inputs"
            placeholder={'Inputs (optional), for example {"target":"staging"}'}
            value={inputs}
            onChangeText={setInputs}
          />
          <Action
            label="Confirm run"
            disabled={busy || !ref.trim() || !workflow.trim()}
            onPress={() => void submit()}
          />
        </>
      )}
      {!!message && <Txt muted>{message}</Txt>}
    </View>
  );
}
