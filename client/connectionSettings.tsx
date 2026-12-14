import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsInput, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { Action, Palette, useColors } from "./ui";
import {
  listConnections,
  verifyConnection,
  deleteConnection,
  type ConnectionSummary,
} from "../shared/connectionSettings";

export function ConnectionSettings({ theme }: PluginSurfaceProps) {
  return (
    <Palette.Provider value={theme.colors}>
      <Servers />
    </Palette.Provider>
  );
}
type Page =
  | { kind: "initial" }
  | { kind: "list" }
  | { kind: "form"; current?: ConnectionSummary }
  | { kind: "delete"; current: ConnectionSummary };
function Servers() {
  const c = useColors();
  const list = useRpc(listConnections);
  const remove = useRpc(deleteConnection);
  const [rows, setRows] = useState<ConnectionSummary[]>();
  const [page, navigate] = useState<Page>({ kind: "initial" });
  const [error, fail] = useState("");
  const [notice, report] = useState("");
  const [attempt, retry] = useState(0);
  const [busy, working] = useState(false);
  const [width, resize] = useState(0);
  const wide = width >= 580;
  function go(next: Page) {
    fail("");
    report("");
    navigate(next);
  }
  function back() {
    go({ kind: "list" });
  }
  useEffect(() => {
    let active = true;
    list({})
      .then((result) => {
        if (!active) return;
        setRows(result);
        navigate((previous) =>
          previous.kind === "initial"
            ? { kind: result.length ? "list" : "form" }
            : previous,
        );
      })
      .catch((e) => {
        if (active) fail(String(e));
      });
    return () => {
      active = false;
    };
  }, [list, attempt]);
  async function confirmDelete(current: ConnectionSummary) {
    working(true);
    fail("");
    try {
      await remove(current);
      setRows((old) => old?.filter((r) => r.id !== current.id));
      back();
      report("Deleted connection " + current.id);
    } catch (e) {
      fail(String(e));
    } finally {
      working(false);
    }
  }
  if (page.kind === "form")
    return (
      <ConnectionForm
        current={page.current}
        defaults={rows?.find((r) => r.tokenEnv)}
        back={back}
        saved={(record, login) => {
          setRows((old) =>
            old?.some((r) => r.id === record.id)
              ? old.map((r) => (r.id === record.id ? record : r))
              : [...(old ?? []), record],
          );
          back();
          report("Saved " + record.id + " · " + login);
        }}
      />
    );
  if (page.kind === "delete")
    return (
      <View style={{ gap: 12 }}>
        <PageTitle
          title="Delete server connection"
          back={back}
          disabled={busy}
        />
        <Text selectable style={{ color: c.foreground, fontWeight: "600" }}>
          {page.current.id} · {page.current.url}
        </Text>
        <Text style={{ color: c.foregroundMuted }}>
          This removes the locally saved connection and its workspace bindings.
          Remote repositories stay as they are.
        </Text>
        {!!error && <Text style={{ color: c.statusDanger }}>{error}</Text>}
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Action label="Cancel" onPress={back} disabled={busy} />
          <Action
            label="Confirm delete"
            primary
            onPress={() => void confirmDelete(page.current)}
            disabled={busy}
          />
        </View>
      </View>
    );
  return (
    <View
      onLayout={(e) => resize(e.nativeEvent.layout.width)}
      style={{ gap: 10 }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ fontSize: 18, fontWeight: "600", color: c.foreground }}
        >
          Remote servers
        </Text>
        <Action
          label="Add server"
          icon="Plus"
          primary
          disabled={!rows}
          onPress={() => go({ kind: "form" })}
        />
      </View>
      <View
        style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: c.border,
          overflow: "hidden",
        }}
      >
        {!!rows?.length && wide && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: c.surface1,
              paddingHorizontal: 12,
              paddingVertical: 7,
              gap: 8,
            }}
          >
            {["Server", "Type", "Instance URL", "Actions"].map((label, i) => (
              <Text
                key={label}
                style={[
                  { fontSize: 12, color: c.foregroundMuted },
                  i === 0
                    ? { flex: 1 }
                    : i === 1
                      ? { width: 64 }
                      : i === 2
                        ? { flex: 2 }
                        : { width: 142, textAlign: "right" },
                ]}
              >
                {label}
              </Text>
            ))}
          </View>
        )}
        {rows?.map((r, i) => (
          <ServerRow
            key={JSON.stringify([r.id, r.kind, r.url, r.tokenEnv])}
            r={r}
            wide={wide}
            divider={wide || i > 0}
            edit={() => go({ kind: "form", current: r })}
            remove={() => go({ kind: "delete", current: r })}
          />
        ))}
        {!rows?.length && (
          <Text style={{ padding: 16, color: c.foregroundMuted }}>
            {error || (rows ? "No servers added yet" : "Reading connections…")}
          </Text>
        )}
      </View>
      {!!error && (
        <Action
          label="Retry"
          onPress={() => {
            fail("");
            retry(attempt + 1);
          }}
        />
      )}
      {!!notice && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: c.foregroundMuted }}
        >
          {notice}
        </Text>
      )}
    </View>
  );
}
function ServerRow({
  r,
  wide,
  divider,
  edit,
  remove,
}: {
  r: ConnectionSummary;
  wide: boolean;
  divider: boolean;
  edit: () => void;
  remove: () => void;
}) {
  const c = useColors();
  const verify = useRpc(verifyConnection);
  const [busy, setBusy] = useState(false);
  const [message, report] = useState("");
  const [failed, setFailed] = useState(false);
  async function check() {
    setBusy(true);
    report("");
    setFailed(false);
    try {
      const { login } = await verify({
        ...r,
        token: "",
        create: false,
        save: false,
      });
      report("Connected · " + login);
    } catch (e) {
      setFailed(true);
      report(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingVertical: 6,
          gap: 8,
        },
        divider && { borderTopWidth: 1, borderColor: c.border },
      ]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{ color: c.foreground, fontWeight: "600" }}
        >
          {r.id}
        </Text>
        {!wide && (
          <Text
            numberOfLines={1}
            style={{ fontSize: 12, color: c.foregroundMuted }}
          >
            {{ forgejo: "Forgejo", gitea: "Gitea", github: "GitHub" }[r.kind]} ·{" "}
            {r.url}
            {r.tokenEnv ? " · " + r.tokenEnv : ""}
          </Text>
        )}
        {!!message && (
          <Text
            accessibilityLiveRegion="polite"
            style={{
              fontSize: 12,
              color: failed ? c.statusDanger : c.statusSuccess,
            }}
          >
            {message}
          </Text>
        )}
      </View>
      {wide && (
        <>
          <Text style={{ width: 64, color: c.foregroundMuted }}>
            {{ forgejo: "Forgejo", gitea: "Gitea", github: "GitHub" }[r.kind]}
          </Text>
          <Text
            selectable
            numberOfLines={1}
            style={{ flex: 2, color: c.foregroundMuted }}
          >
            {r.url}
            {r.tokenEnv ? " · " + r.tokenEnv : ""}
          </Text>
        </>
      )}
      <View
        style={{
          flexDirection: "row",
          width: 142,
          justifyContent: "flex-end",
        }}
      >
        <Action
          label={busy ? "Verifying" : "Verify"}
          accessibilityLabel={"Verify " + r.id}
          disabled={busy}
          onPress={() => void check()}
        />
        <Action
          label="Edit"
          accessibilityLabel={"Edit " + r.id}
          icon="Pencil"
          iconOnly
          onPress={edit}
        />
        <Action
          label="Delete"
          accessibilityLabel={"Delete " + r.id}
          icon="Trash2"
          iconOnly
          onPress={remove}
        />
      </View>
    </View>
  );
}
function PageTitle({
  title,
  back,
  disabled,
}: {
  title: string;
  back: () => void;
  disabled: boolean;
}) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Action
        label="Back to server list"
        icon="ChevronLeft"
        iconOnly
        onPress={back}
        disabled={disabled}
      />
      <Text
        accessibilityRole="header"
        style={{
          fontSize: 18,
          fontWeight: "600",
          color: c.foreground,
          flexShrink: 1,
        }}
      >
        {title}
      </Text>
    </View>
  );
}
function ConnectionForm({
  current,
  defaults,
  back,
  saved,
}: {
  current?: ConnectionSummary;
  defaults?: ConnectionSummary;
  back: () => void;
  saved: (row: ConnectionSummary, login: string) => void;
}) {
  const c = useColors();
  const verify = useRpc(verifyConnection);
  const [id, setId] = useState(current?.id ?? "");
  const [kind, setKind] = useState<ConnectionSummary["kind"]>(
    current?.kind ?? defaults?.kind ?? "forgejo",
  );
  const [url, setUrl] = useState(current?.url ?? defaults?.url ?? "");
  const [token, setToken] = useState(
    current?.tokenEnv ?? defaults?.tokenEnv ?? "",
  );
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  function edited() {
    report("");
    fail("");
  }
  const connectionId = id.trim() || (kind === "github" ? "github" : "");
  async function submit(save: boolean) {
    setBusy(true);
    edited();
    const env = /^[A-Z_][A-Z0-9_]*$/.test(token) ? token : undefined;
    const record = {
      id: connectionId,
      url: url.trim(),
      kind,
      ...(env ? { tokenEnv: env } : {}),
    };
    try {
      const { login } = await verify({
        ...record,
        token,
        create: !current,
        save,
      });
      if (save) {
        setToken("");
        saved({ ...record, url: record.url.replace(/\/+$/, "") }, login);
      }
      report(
        (save ? "Saved, signed in as " : "Verified, signed in as ") + login,
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const disabled = busy || !connectionId || !url.trim();
  return (
    <View style={{ gap: 10 }}>
      <PageTitle
        title={current ? "Edit " + current.id : "Add server"}
        back={back}
        disabled={busy}
      />
      <View
        style={{
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 8,
          padding: 8,
        }}
      >
        {!current && (
          <SettingsInput
            label="Connection name"
            placeholder={
              kind === "github"
                ? "Defaults to github"
                : "For example team (letters, digits, dots, underscores, or hyphens)"
            }
            onChangeText={(text) => {
              edited();
              setId(text);
            }}
            disabled={busy}
          />
        )}
        <SettingsSelect
          label="Service type"
          value={kind}
          options={[
            { label: "Forgejo", value: "forgejo" },
            { label: "Gitea", value: "gitea" },
            { label: "GitHub", value: "github" },
          ]}
          onValueChange={(v) => {
            edited();
            setKind(v);
            if (v === "github") setUrl("https://github.com");
            else if (kind === "github") setUrl("");
          }}
          disabled={busy}
        />
        <SettingsInput
          key={kind}
          label="Instance URL"
          initialValue={url}
          placeholder="https://git.example.com"
          onChangeText={(v) => {
            edited();
            setUrl(v);
          }}
          disabled={busy || kind === "github"}
        />
        <SettingsInput
          label={kind === "github" ? "GitHub access token" : "Access token"}
          secureTextEntry
          placeholder={
            current?.tokenEnv
              ? current.tokenEnv
              : current
                ? "Keep the existing credential"
                : kind === "github"
                  ? "Leave empty to use the daemon's gh login"
                  : "Token or environment variable name, for example FORGEJO_TOKEN"
          }
          onChangeText={(v) => {
            edited();
            setToken(v);
          }}
          disabled={busy}
        />
      </View>
      {!!(error || message) && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: error ? c.statusDanger : c.statusSuccess }}
        >
          {error || message}
        </Text>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Action
          label="Verify connection"
          disabled={disabled}
          onPress={() => void submit(false)}
        />
        <View style={{ flex: 1 }} />
        <Action label="Cancel" disabled={busy} onPress={back} />
        <Action
          primary
          label={busy ? "Working…" : "Save"}
          disabled={disabled}
          onPress={() => void submit(true)}
        />
      </View>
    </View>
  );
}
