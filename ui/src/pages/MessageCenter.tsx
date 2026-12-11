import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ActionIcon,
  Alert,
  Anchor,
  Avatar,
  Badge,
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
  Group,
  Loader,
  Modal,
  Pagination,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { useDebouncedValue, useMediaQuery } from "@mantine/hooks";
import {
  IconArrowLeft,
  IconArrowForwardUp,
  IconArrowBackUp,
  IconMail,
  IconBrandWhatsapp,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSpeakerphone,
  IconDownload,
} from "@tabler/icons-react";
import { PageAccessGuard } from "../components/access/PageAccessGuard";
import { useModuleAccess } from "../hooks/useModuleAccess";
import { PAGE_SLUGS } from "../constants/pageSlugs";
import {
  messageApi,
  messageError,
  type Channel,
  type Conversation,
  type Message,
} from "../api/messageCenter";
import Composer, {
  type ComposeState,
} from "../components/messageCenter/Composer";
const BookingImports = lazy(() => import("./BookingsPage"));
const date = (v: string | null) =>
  v
    ? new Date(v).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
const statusColor = (s: string) =>
  ["sent", "delivered", "read", "completed"].includes(s)
    ? "teal"
    : ["failed", "unknown"].includes(s)
      ? "red"
      : ["skipped", "cancelled"].includes(s)
        ? "gray"
        : "blue";
export const safeEmailDocument = (html: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'"><style>body{font-family:Arial,sans-serif;overflow-wrap:anywhere;margin:12px}img{max-width:100%;height:auto}table{max-width:100%}a{pointer-events:none}</style></head><body>${html}</body></html>`;
function MessageCard({
  message,
  conversation,
  onError,
}: {
  message: Message;
  conversation: string;
  onError: (s: string) => void;
}) {
  const [design, setDesign] = useState(false);
  return (
    <Paper
      p="md"
      radius="md"
      withBorder
      bg={message.direction === "outbound" ? "blue.0" : "white"}
      style={{ maxWidth: "100%", overflowWrap: "anywhere" }}
    >
      <Group justify="space-between" mb="xs">
        <Text size="sm" fw={600}>
          {message.from ??
            (message.direction === "inbound" ? "Customer" : "Team")}
        </Text>
        <Group gap="xs">
          <Text size="xs" c="dimmed">
            {date(message.at)}
          </Text>
          {message.status && (
            <Badge
              size="xs"
              variant="light"
              color={statusColor(message.status)}
            >
              {message.status}
            </Badge>
          )}
        </Group>
      </Group>
      {message.to && (
        <Text size="xs" c="dimmed">
          To: {message.to}
          {message.cc ? ` · Cc: ${message.cc}` : ""}
        </Text>
      )}
      {message.subject && (
        <Text fw={600} my="xs">
          {message.subject}
        </Text>
      )}
      {message.html && (
        <Button
          size="compact-xs"
          variant="subtle"
          my="xs"
          onClick={() => setDesign((v) => !v)}
        >
          {design ? "Plain text" : "Email design"}
        </Button>
      )}
      {design && message.html ? (
        <iframe
          title={`Email ${message.id}`}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={safeEmailDocument(message.html)}
          style={{ width: "100%", height: 420, border: 0, background: "white" }}
        />
      ) : (
        <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
          {message.revoked
            ? "Message deleted"
            : message.text ||
              "No plain-text content. Open Email design to view this message."}
        </Text>
      )}
      {!!message.attachments?.length && (
        <Group mt="sm">
          {message.attachments.map((a) => (
            <Button
              key={a.id}
              size="compact-xs"
              variant="light"
              leftSection={<IconDownload size={14} />}
              onClick={() =>
                void messageApi
                  .attachment(
                    conversation,
                    message.providerId,
                    a.id,
                    a.filename,
                  )
                  .catch((e) => onError(messageError(e)))
              }
            >
              {a.filename}
            </Button>
          ))}
        </Group>
      )}
    </Paper>
  );
}
function DispatchDetail({
  id,
  onClose,
  onConversation,
  canUpdate,
}: {
  id: string;
  onClose: () => void;
  onConversation: (id: string) => void;
  canUpdate: boolean;
}) {
  const cache = useQueryClient(),
    query = useQuery({
      queryKey: ["mc-campaign", id],
      queryFn: () => messageApi.campaign(id),
      refetchInterval: 5000,
      retry: false,
    });
  const [error, setError] = useState(""),
    [filter, setFilter] = useState("all"),
    [page, setPage] = useState(1);
  const action = async (value: string) => {
    try {
      await messageApi.action(id, value);
      void query.refetch();
      void cache.invalidateQueries({ queryKey: ["mc-campaigns"] });
    } catch (e) {
      setError(messageError(e));
    }
  };
  const c = query.data,
    recipients = (c?.recipients ?? []).filter((r) =>
      filter === "all" || filter === "replied"
        ? filter === "all" || !!r.repliedAt
        : filter === "no_reply"
          ? !r.repliedAt
          : r.status === filter,
    );
  return (
    <Modal
      opened
      onClose={onClose}
      title={c?.name ?? "Message details"}
      size="xl"
    >
      <Stack>
        {(error || query.error) && (
          <Alert color="red">{error || messageError(query.error)}</Alert>
        )}
        {query.isLoading && <Loader />}
        {c && (
          <>
            <Group justify="space-between">
              <Group>
                <Badge color={statusColor(c.status)}>{c.status}</Badge>
                <Text>{c.recipients.length} contacts</Text>
                <Text>
                  {c.recipients.filter((r) => r.repliedAt).length} responded
                </Text>
              </Group>
              {canUpdate && !["completed", "cancelled"].includes(c.status) && (
                <Group>
                  <Button
                    variant="light"
                    onClick={() =>
                      void action(c.status === "paused" ? "resume" : "pause")
                    }
                  >
                    {c.status === "paused" ? "Resume" : "Pause"}
                  </Button>
                  <Button
                    color="red"
                    variant="light"
                    onClick={() => void action("cancel")}
                  >
                    Cancel remaining
                  </Button>
                </Group>
              )}
            </Group>
            <Paper p="sm" withBorder>
              <Text fw={600}>{c.payload.subject}</Text>
              <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                {c.payload.text}
              </Text>
            </Paper>
            <Select
              aria-label="Recipient status"
              data={[
                "all",
                "replied",
                "no_reply",
                "queued",
                "sending",
                "sent",
                "delivered",
                "read",
                "failed",
                "unknown",
                "skipped",
                "cancelled",
              ].map((value) => ({ value, label: value.replace("_", " ") }))}
              value={filter}
              onChange={(v) => {
                setFilter(v ?? "all");
                setPage(1);
              }}
            />
            <ScrollArea>
              <Table miw={620}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Contact</Table.Th>
                    <Table.Th>Bookings</Table.Th>
                    <Table.Th>Delivery</Table.Th>
                    <Table.Th>Response</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {recipients.slice((page - 1) * 25, page * 25).map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Text fw={600}>{r.name}</Text>
                        <Text size="xs">{r.address}</Text>
                      </Table.Td>
                      <Table.Td>
                        {r.bookingIds.map((b) => (
                          <Anchor
                            key={b}
                            href={`/bookings?bookingId=${b}`}
                            target="_blank"
                            size="xs"
                            mr="xs"
                          >
                            #{b}
                          </Anchor>
                        ))}
                      </Table.Td>
                      <Table.Td>
                        <Badge color={statusColor(r.status)}>{r.status}</Badge>
                        {r.error && (
                          <Text size="xs" c="red" maw={260}>
                            {r.error}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {r.repliedAt ? (
                          <Text size="sm" c="teal">
                            {date(r.repliedAt)}
                            {r.replyMatch === "latest_conversation"
                              ? " · conversation reply"
                              : ""}
                          </Text>
                        ) : (
                          <Text size="sm" c="dimmed">
                            No reply recorded
                          </Text>
                        )}
                        {r.conversationId && (
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            onClick={() => onConversation(r.conversationId!)}
                          >
                            Open conversation
                          </Button>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            {recipients.length > 25 && (
              <Pagination
                total={Math.ceil(recipients.length / 25)}
                value={page}
                onChange={setPage}
              />
            )}
          </>
        )}
      </Stack>
    </Modal>
  );
}
function CenterWorkspace() {
  const [params, setParams] = useSearchParams(),
    access = useModuleAccess("message-center-conversations"),
    cache = useQueryClient();
  const mobile = useMediaQuery("(max-width: 48em)");
  const channel: Channel =
      params.get("tab") === "whatsapp" ? "whatsapp" : "email",
    view = params.get("view") ?? "inbox",
    selected = params.get("conversation"),
    account = params.get("account") ?? "primary";
  const [search, setSearch] = useState(params.get("q") ?? ""),
    [q] = useDebouncedValue(search, 350),
    [page, setPage] = useState(1),
    [cursor, setCursor] = useState<string | undefined>(),
    [cursorHistory, setCursorHistory] = useState<(string | undefined)[]>([]),
    [folder, setFolder] = useState("in:inbox"),
    [unread, setUnread] = useState(false),
    [compose, setCompose] = useState<ComposeState | null>(null),
    [campaignId, setCampaignId] = useState<string | null>(null),
    [error, setError] = useState(""),
    [older, setOlder] = useState<Message[]>([]),
    [loadingOlder, setLoadingOlder] = useState(false),
    [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  const update = useCallback((patch: Record<string, string | null>) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      Object.entries(patch).forEach(([k, v]) =>
        v === null ? next.delete(k) : next.set(k, v),
      );
      return next;
    }), [setParams]);
  useEffect(() => {
    setPage(1);
    setCursor(undefined);
    setCursorHistory([]);
  }, [channel, q, account, folder, unread, view]);
  useEffect(() => {
    setOlder([]);
    setOlderHasMore(null);
  }, [selected]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if ((params.get("q") ?? "") !== q) update({ q: q || null });
    }, 0);
    return () => clearTimeout(timer);
  }, [q, params, update]); // Preserve the search in shareable links.
  const options = useQuery({
    queryKey: ["mc-options"],
    queryFn: messageApi.options,
    enabled: access.canView,
    retry: false,
    refetchInterval: 30000,
  });
  const isInbox = view === "inbox",
    nativeEmail = channel === "email" && isInbox;
  const gmail = useQuery({
    queryKey: ["mc-native", account, folder, q, cursor],
    queryFn: () =>
      messageApi.inbox(account, [folder, q].filter(Boolean).join(" "), cursor),
    enabled: access.canView && nativeEmail,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const list = useQuery({
    queryKey: ["mc-conversations", channel, account, q, page, unread],
    queryFn: () =>
      messageApi.list({
        channel,
        ...(channel === "email" ? { account } : {}),
        q,
        offset: (page - 1) * 25,
        unread: unread ? "1" : "0",
      }),
    enabled: access.canView && isInbox && !nativeEmail,
    refetchInterval: 5000,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["mc-detail", selected],
    queryFn: () => messageApi.detail(selected!, true),
    enabled: access.canView && !!selected && isInbox,
    refetchInterval: channel === "whatsapp" ? 5000 : 30000,
    retry: false,
  });
  useEffect(() => {
    if (detail.data?.id)
      void messageApi
        .read(detail.data.id)
        .then(() => {
          void cache.invalidateQueries({ queryKey: ["mc-conversations"] });
        })
        .catch(() => undefined);
  }, [detail.data?.id, detail.data?.lastInboundAt, cache]);
  const campaigns = useQuery({
    queryKey: ["mc-campaigns", channel, page],
    queryFn: () => messageApi.campaigns(channel, (page - 1) * 25),
    enabled: access.canView && view === "broadcasts",
    refetchInterval: 5000,
    retry: false,
  });
  const refresh = async () => {
    setError("");
    try {
      if (nativeEmail) await gmail.refetch();
      else await list.refetch();
      if (selected)
        await messageApi.detail(selected, true).then(() => detail.refetch());
    } catch (e) {
      setError(messageError(e));
    }
  };
  const select = (c: Conversation) => update({ conversation: c.id });
  const items = nativeEmail ? gmail.data?.rows : list.data?.rows;
  const active = detail.data;
  const reply = (mode: ComposeState["mode"]) => {
    if (active) setCompose({ mode, conversation: active });
  };
  if (!access.ready)
    return (
      <Center mih={200}>
        <Loader />
      </Center>
    );
  if (!access.canView)
    return (
      <Alert color="yellow">
        You do not have permission to use Message Center.
      </Alert>
    );
  return (
    <Stack p={{ base: "xs", sm: "md" }} gap="md" style={{ minWidth: 0 }}>
      <Group justify="space-between">
        <Title order={1}>Message Center</Title>
        <Group gap="xs">
          {access.canCreate && (
            <>
              <Button
                variant="light"
                leftSection={<IconSpeakerphone size={17} />}
                onClick={() =>
                  setCompose({ mode: "new", broadcast: true, account })
                }
              >
                Broadcast
              </Button>
              <Button
                leftSection={<IconPlus size={17} />}
                onClick={() => setCompose({ mode: "new", account })}
              >
                New message
              </Button>
            </>
          )}
        </Group>
      </Group>
      <Tabs
        value={channel}
        onChange={(v) => {
          update({
            tab: v ?? "email",
            view: "inbox",
            conversation: null,
            q: null,
          });
          setSearch("");
        }}
      >
        <Tabs.List grow>
          <Tabs.Tab value="email" leftSection={<IconMail size={18} />}>
            Emails
          </Tabs.Tab>
          <Tabs.Tab
            value="whatsapp"
            leftSection={<IconBrandWhatsapp size={18} />}
          >
            WhatsApp
          </Tabs.Tab>
        </Tabs.List>
      </Tabs>
      <Group justify="center" gap="xs">
        {[
          { value: "inbox", label: "Conversations" },
          { value: "broadcasts", label: "Sent & broadcasts" },
          ...(channel === "email"
            ? [{ value: "imports", label: "Booking imports" }]
            : []),
        ].map((v) => (
          <Button
            key={v.value}
            variant={view === v.value ? "filled" : "subtle"}
            onClick={() => update({ view: v.value, conversation: null })}
          >
            {v.label}
          </Button>
        ))}
      </Group>
      {(error || options.error) && (
        <Alert color="red" role="alert">
          {error || messageError(options.error)}
        </Alert>
      )}
      {channel === "whatsapp" &&
        (options.data?.whatsapp.accountDisconnected ||
          options.data?.whatsapp.configured === false) && (
          <Alert color="orange" title="WhatsApp is disconnected">
            Reconnect the business account in{" "}
            <Anchor href="/settings/whatsapp">Settings → WhatsApp</Anchor>.{" "}
            {options.data.whatsapp.lastErrorCode &&
              `Connection status: ${options.data.whatsapp.lastErrorCode}.`}
          </Alert>
        )}
      {view === "imports" ? (
        <Suspense fallback={<Loader />}>
          <BookingImports title="Message Center" emailWorkspace />
        </Suspense>
      ) : view === "broadcasts" ? (
        <>
          {campaigns.error && (
            <Alert color="red">{messageError(campaigns.error)}</Alert>
          )}
          {campaigns.isLoading ? (
            <Loader />
          ) : (
            <ScrollArea>
              <Table miw={650} highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Message</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Contacts</Table.Th>
                    <Table.Th>Sent</Table.Th>
                    <Table.Th>Responded</Table.Th>
                    <Table.Th>Errors</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {campaigns.data?.rows.map((c) => (
                    <Table.Tr
                      key={c.id}
                      onClick={() => setCampaignId(c.id)}
                      style={{ cursor: "pointer" }}
                    >
                      <Table.Td>
                        <Anchor
                          component="button"
                          onClick={() => setCampaignId(c.id)}
                        >
                          {c.name}
                        </Anchor>
                        <Text size="xs" c="dimmed">
                          {date(c.created_at)} · {c.kind}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge color={statusColor(c.status)}>{c.status}</Badge>
                      </Table.Td>
                      <Table.Td>{c.recipients}</Table.Td>
                      <Table.Td>{c.sent}</Table.Td>
                      <Table.Td>{c.replied}</Table.Td>
                      <Table.Td>
                        <Text c={c.errors ? "red" : undefined}>{c.errors}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
              {!campaigns.data?.rows.length && (
                <Center p="xl">
                  <Text c="dimmed">
                    No messages have been sent from Message Center yet.
                  </Text>
                </Center>
              )}
            </ScrollArea>
          )}
          <Group justify="center">
            <Button
              variant="light"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Text>{page}</Text>
            <Button
              variant="light"
              disabled={!campaigns.data?.hasMore}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </Group>
        </>
      ) : (
        <>
          <Group wrap="wrap">
            <TextInput
              flex={1}
              miw={170}
              placeholder={
                channel === "email"
                  ? "Search mail"
                  : "Search name or +phone number"
              }
              aria-label="Search conversations"
              leftSection={<IconSearch size={16} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
            {channel === "email" ? (
              <>
                <Select
                  aria-label="Mailbox"
                  w={125}
                  data={options.data?.mailboxes ?? ["primary"]}
                  value={account}
                  onChange={(v) =>
                    update({ account: v ?? "primary", conversation: null })
                  }
                />
                <Select
                  aria-label="Mail folder"
                  w={135}
                  data={[
                    { value: "in:inbox", label: "Inbox" },
                    { value: "in:sent", label: "Sent" },
                    { value: "", label: "All mail" },
                    { value: "is:unread", label: "Unread" },
                  ]}
                  value={folder}
                  onChange={(v) => setFolder(v ?? "")}
                />
              </>
            ) : (
              <Checkbox
                label="Unread"
                checked={unread}
                onChange={(e) => setUnread(e.currentTarget.checked)}
              />
            )}
            <ActionIcon
              size="lg"
              variant="light"
              aria-label="Refresh conversations"
              loading={gmail.isFetching || list.isFetching}
              onClick={() => void refresh()}
            >
              <IconRefresh size={19} />
            </ActionIcon>
          </Group>
          {(nativeEmail ? gmail.error : list.error) && (
            <Alert color="red">
              {messageError(nativeEmail ? gmail.error : list.error)}
            </Alert>
          )}
          <Box
            style={{
              display: "grid",
              gridTemplateColumns: mobile
                ? "minmax(0,1fr)"
                : "minmax(250px,320px) minmax(0,1fr)",
              gap: 16,
              alignItems: "start",
            }}
          >
            {(!mobile || !selected) && (
              <Paper withBorder radius="md" style={{ overflow: "hidden" }}>
                <ScrollArea h={mobile ? "60vh" : "65vh"}>
                  <Stack gap={0}>
                    {(nativeEmail ? gmail.isLoading : list.isLoading) && (
                      <Center p="xl">
                        <Loader />
                      </Center>
                    )}
                    {items?.map((c) => (
                      <Box
                        key={c.id}
                        component="button"
                        onClick={() => select(c)}
                        style={{
                          width: "100%",
                          border: 0,
                          borderBottom: "1px solid #e9ecef",
                          padding: 16,
                          textAlign: "left",
                          cursor: "pointer",
                          background: selected === c.id ? "#e7f5ff" : "white",
                        }}
                      >
                        <Group wrap="nowrap" gap="sm">
                          <Avatar
                            radius="xl"
                            color={channel === "email" ? "blue" : "teal"}
                          >
                            {(c.name || c.address || "?")
                              .slice(0, 2)
                              .toUpperCase()}
                          </Avatar>
                          <Box style={{ minWidth: 0, flex: 1 }}>
                            <Group
                              justify="space-between"
                              gap={4}
                              wrap="nowrap"
                            >
                              <Text
                                truncate
                                size="sm"
                                fw={c.unread ? 800 : 600}
                              >
                                {c.name || c.address}
                              </Text>
                              {c.unread && (
                                <Badge size="xs" circle>
                                  •
                                </Badge>
                              )}
                            </Group>
                            <Text truncate size="sm">
                              {c.subject ||
                                c.address ||
                                "WhatsApp conversation"}
                            </Text>
                            <Text size="xs" c="dimmed">
                              {date(c.lastMessageAt)}
                            </Text>
                          </Box>
                        </Group>
                      </Box>
                    ))}
                    {items?.length === 0 && (
                      <Center p="xl">
                        <Text c="dimmed">No conversations found.</Text>
                      </Center>
                    )}
                  </Stack>
                </ScrollArea>
                <Group justify="center" p="xs">
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    disabled={nativeEmail ? !cursorHistory.length : page === 1}
                    onClick={() => {
                      if (nativeEmail) {
                        setCursor(cursorHistory.at(-1));
                        setCursorHistory((c) => c.slice(0, -1));
                      } else setPage((p) => p - 1);
                    }}
                  >
                    Previous
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    disabled={
                      nativeEmail
                        ? !gmail.data?.nextCursor
                        : !list.data?.hasMore
                    }
                    onClick={() => {
                      if (nativeEmail) {
                        setCursorHistory((c) => [...c, cursor]);
                        setCursor(gmail.data?.nextCursor ?? undefined);
                      } else setPage((p) => p + 1);
                    }}
                  >
                    Next
                  </Button>
                </Group>
              </Paper>
            )}
            {(!mobile || selected) && (
              <Paper
                withBorder
                radius="md"
                p={{ base: "sm", sm: "md" }}
                style={{ minWidth: 0 }}
              >
                {!selected ? (
                  <Center mih={420}>
                    <Stack align="center" gap="xs">
                      <IconMail size={40} color="#adb5bd" />
                      <Text c="dimmed">Select a conversation</Text>
                    </Stack>
                  </Center>
                ) : (
                  <Stack>
                    {mobile && (
                      <Button
                        variant="subtle"
                        leftSection={<IconArrowLeft size={16} />}
                        onClick={() => update({ conversation: null })}
                      >
                        Conversations
                      </Button>
                    )}
                    {detail.error && (
                      <Alert color="red">{messageError(detail.error)}</Alert>
                    )}
                    {detail.isLoading && <Loader />}
                    {active && (
                      <>
                        <Group justify="space-between">
                          <Box>
                            <Text fw={700}>
                              {active.name || active.address}
                            </Text>
                            <Text size="sm" c="dimmed">
                              {active.address}
                            </Text>
                            {active.subject && (
                              <Text fw={600}>{active.subject}</Text>
                            )}
                          </Box>
                          <Tooltip label="Refresh conversation">
                            <ActionIcon
                              aria-label="Refresh this conversation"
                              variant="subtle"
                              onClick={() =>
                                void messageApi
                                  .detail(active.id, true)
                                  .then(() => detail.refetch())
                                  .catch((e) => setError(messageError(e)))
                              }
                            >
                              <IconRefresh size={18} />
                            </ActionIcon>
                          </Tooltip>
                        </Group>
                        <Group gap="xs">
                          {active.bookingIds.map((b) => (
                            <Anchor
                              key={b}
                              href={`/bookings?bookingId=${b}`}
                              size="xs"
                            >
                              Booking #{b}
                            </Anchor>
                          ))}
                          {channel === "whatsapp" && (
                            <Badge
                              color={
                                active.lastInboundAt &&
                                Date.now() - Date.parse(active.lastInboundAt) <
                                  86400000
                                  ? "teal"
                                  : "orange"
                              }
                            >
                              {active.lastInboundAt &&
                              Date.now() - Date.parse(active.lastInboundAt) <
                                86400000
                                ? "Reply window open"
                                : "Template required"}
                            </Badge>
                          )}
                        </Group>
                        <Divider />
                        {active.gmailUrl && (
                          <Anchor
                            href={active.gmailUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            size="xs"
                          >
                            Open original conversation in Gmail
                          </Anchor>
                        )}
                        <ScrollArea h="52vh">
                          <Stack gap="sm">
                            {(olderHasMore ?? active.hasMore) && (
                              <Button
                                loading={loadingOlder}
                                variant="subtle"
                                onClick={() => {
                                  setLoadingOlder(true);
                                  void messageApi
                                    .detail(
                                      active.id,
                                      false,
                                      older[0] ?? active.messages[0],
                                    )
                                    .then((d) => {
                                      setOlder((previous) => [
                                        ...d.messages,
                                        ...previous,
                                      ]);
                                      setOlderHasMore(d.hasMore);
                                    })
                                    .catch((e) => setError(messageError(e)))
                                    .finally(() => setLoadingOlder(false));
                                }}
                              >
                                Load earlier messages
                              </Button>
                            )}
                            {[...older, ...active.messages].map((m) => (
                              <MessageCard
                                key={m.id}
                                message={m}
                                conversation={active.id}
                                onError={setError}
                              />
                            ))}
                          </Stack>
                        </ScrollArea>
                        {access.canCreate && (
                          <Group justify="center">
                            <Button
                              leftSection={<IconArrowBackUp size={16} />}
                              onClick={() => reply("reply")}
                            >
                              Reply
                            </Button>
                            {channel === "email" && (
                              <>
                                <Button
                                  variant="light"
                                  leftSection={<IconArrowBackUp size={16} />}
                                  onClick={() => reply("reply-all")}
                                >
                                  Reply all
                                </Button>
                                <Button
                                  variant="light"
                                  leftSection={<IconArrowForwardUp size={16} />}
                                  onClick={() => reply("forward")}
                                >
                                  Forward
                                </Button>
                              </>
                            )}
                          </Group>
                        )}
                        {channel === "whatsapp" && access.canUpdate && (
                          <Group justify="center">
                            <Button
                              size="compact-xs"
                              color={active.optedOutAt ? "teal" : "red"}
                              variant="subtle"
                              onClick={() =>
                                void messageApi
                                  .contact(
                                    active.id,
                                    active.optedOutAt ? "opt_in" : "opt_out",
                                  )
                                  .then(() => detail.refetch())
                                  .catch((e) => setError(messageError(e)))
                              }
                            >
                              {active.optedOutAt
                                ? "Record renewed opt-in"
                                : "Mark opted out"}
                            </Button>
                          </Group>
                        )}
                      </>
                    )}
                  </Stack>
                )}
              </Paper>
            )}
          </Box>
        </>
      )}
      {compose && (
        <Composer
          key={`${channel}-${compose.mode}-${compose.conversation?.id ?? "new"}`}
          channel={channel}
          state={compose}
          options={options.data}
          onClose={() => setCompose(null)}
          onSent={(id) => {
            setCompose(null);
            setCampaignId(id);
            update({ view: "broadcasts", conversation: null });
          }}
        />
      )}
      {campaignId && (
        <DispatchDetail
          id={campaignId}
          onClose={() => setCampaignId(null)}
          canUpdate={access.canUpdate}
          onConversation={(id) => {
            setCampaignId(null);
            update({ view: "inbox", conversation: id });
          }}
        />
      )}
    </Stack>
  );
}
export default function MessageCenter() {
  return (
    <PageAccessGuard pageSlug={PAGE_SLUGS.messageCenter}>
      <CenterWorkspace />
    </PageAccessGuard>
  );
}
