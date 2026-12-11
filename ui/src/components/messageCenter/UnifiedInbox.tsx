import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Alert,
  Badge,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useDebouncedValue, useMediaQuery } from "@mantine/hooks";
import {
  IconArrowLeft,
  IconBrandWhatsapp,
  IconMail,
  IconRefresh,
  IconSearch,
} from "@tabler/icons-react";
import {
  messageApi,
  messageError,
  type Channel,
  type Conversation,
  type ImportRow,
  type Options,
} from "../../api/messageCenter";
import ConversationPanel from "./ConversationPanel";
import MessageCard from "./MessageCard";

export function combineMail(mail: Conversation[], imports: ImportRow[]) {
  const found = new Map<
    string,
    { key: string; mail?: Conversation; imports: ImportRow[]; at: string }
  >();
  mail.forEach((c) =>
    found.set(c.providerThreadId || c.id, {
      key: c.providerThreadId || c.id,
      mail: c,
      imports: (c.imports ?? []).map((i) => ({
        ...i,
        id: String(i.id),
        subject: c.subject,
        fromAddress: c.address,
        at: c.lastMessageAt,
      })),
      at: c.lastMessageAt,
    }),
  );
  imports.forEach((i) => {
    const key = (i.threadId || i.messageId).replace(/^backup:/, "");
    const row = found.get(key) ?? { key, imports: [], at: i.at };
    if (!row.imports.some((x) => x.id === i.id)) row.imports.push(i);
    if (Date.parse(i.at) > Date.parse(row.at)) row.at = i.at;
    found.set(key, row);
  });
  return [...found.values()].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at) || a.key.localeCompare(b.key),
  );
}
function ImportPanel({
  id,
  onConversation,
  onBooking,
}: {
  id: string;
  onConversation: (id: string) => void;
  onBooking: (id: number) => void;
}) {
  const query = useQuery({
    queryKey: ["mc-import-preview", id],
    queryFn: () => messageApi.importPreview(id),
    retry: false,
  });
  const [error, setError] = useState(""),
    [opening, setOpening] = useState(false);
  if (query.isLoading) return <Loader size="sm" />;
  const data = query.data;
  return (
    <Stack gap="sm">
      {(error || query.error) && (
        <Alert color="red">{error || messageError(query.error)}</Alert>
      )}
      {data && (
        <>
          <Group gap="xs">
            <Badge variant="outline">Stored import</Badge>
            {data.threadId && (
              <Button
                size="compact-xs"
                loading={opening}
                onClick={() => {
                  setOpening(true);
                  setError("");
                  void messageApi
                    .openEmail(data.account, data.threadId!)
                    .then((r) => onConversation(r.id))
                    .catch((e) => setError(messageError(e)))
                    .finally(() => setOpening(false));
                }}
              >
                Open live conversation
              </Button>
            )}
          </Group>
          <Group>
            {[
              ...new Set([
                ...(data.processing.bookingId
                  ? [Number(data.processing.bookingId)]
                  : []),
                ...data.processing.events.map((e) => Number(e.bookingId)),
              ]),
            ]
              .filter(Boolean)
              .map((b) => (
                <Button
                  key={b}
                  size="compact-xs"
                  variant="light"
                  onClick={() => onBooking(b)}
                >
                  Booking #{b}
                </Button>
              ))}
          </Group>
          <MessageCard message={data.message} onError={setError} />
        </>
      )}
    </Stack>
  );
}
type Props = {
  channel: Channel;
  account: string;
  selected: string | null;
  params: URLSearchParams;
  update: (p: Record<string, string | null>) => void;
  options?: Options;
  onBooking: (id: number) => void;
};
export default function UnifiedInbox({
  channel,
  account,
  selected,
  params,
  update,
  options,
  onBooking,
}: Props) {
  const mobile = useMediaQuery("(max-width:48em)"),
    [search, setSearch] = useState(params.get("q") ?? ""),
    [q] = useDebouncedValue(search, 350);
  const folder = channel === "email" ? (params.get("folder") ?? "") : "",
    status = channel === "email" ? (params.get("processing") ?? "") : "",
    importId = channel === "email" ? params.get("import") : null;
  const includeImports = channel === "email" && folder === "";
  const native = useInfiniteQuery({
    queryKey: ["mc-unified-mail", channel, account, q, folder],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      channel === "email"
        ? messageApi.inbox(
            account,
            [folder, q].filter(Boolean).join(" "),
            pageParam,
          )
        : messageApi
            .list({ channel, q, offset: Number(pageParam ?? 0) })
            .then((r) => ({
              ...r,
              warnings: [] as string[],
              nextCursor: r.hasMore
                ? String(Number(pageParam ?? 0) + 25)
                : null,
            })),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const imported = useInfiniteQuery({
    queryKey: ["mc-unified-imports", channel, account, q, status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      messageApi.imports(account, q, pageParam, status),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: includeImports,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const mails = native.data?.pages.flatMap((p) => p.rows) ?? [],
    // Disabled queries retain cached results: only merge the active email feed.
    imports = includeImports
      ? (imported.data?.pages.flatMap((p) => p.rows) ?? [])
      : [];
  const importsLoading = includeImports && imported.isLoading;
  const items = combineMail(mails, imports).filter(
    (r) => !status || r.imports.some((i) => i.ingestionStatus === status),
  );
  const isSelected = !!(selected || importId);
  return (
    <Stack gap="sm">
      <Group gap="xs">
        <TextInput
          flex={1}
          miw={160}
          aria-label={
            channel === "email" ? "Search mail" : "Search conversations"
          }
          placeholder={
            channel === "email" ? "Search mail" : "Search name or +phone number"
          }
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            update({ q: e.currentTarget.value || null });
          }}
        />
        {channel === "email" && (
          <>
            <Select
              aria-label="Mailbox"
              w={125}
              data={options?.mailboxes ?? ["primary"]}
              value={account}
              onChange={(v) =>
                update({
                  account: v ?? "primary",
                  conversation: null,
                  import: null,
                })
              }
            />
            <Select
              aria-label="Mail folder"
              w={135}
              data={[
                { value: "", label: "All mail" },
                { value: "in:inbox", label: "Inbox" },
                { value: "in:sent", label: "Sent" },
                { value: "is:unread", label: "Unread" },
              ]}
              value={folder}
              onChange={(v) => update({ folder: v || null, processing: null })}
            />
            <Select
              aria-label="Processing status"
              w={160}
              data={[
                { value: "", label: "All processing" },
                ...[
                  "processed",
                  "ignored",
                  "pending",
                  "processing",
                  "failed",
                ].map((s) => ({
                  value: s,
                  label: s[0].toUpperCase() + s.slice(1),
                })),
              ]}
              value={status}
              onChange={(v) => update({ processing: v || null, folder: null })}
            />
          </>
        )}
        <Button
          variant="light"
          aria-label="Refresh inbox"
          onClick={() => {
            void native.refetch();
            if (includeImports) void imported.refetch();
          }}
        >
          <IconRefresh size={18} />
        </Button>
      </Group>
      {native.error && (
        <Alert color="red" title="Mailbox unavailable">
          {messageError(native.error)}
        </Alert>
      )}
      {[
        ...new Set(native.data?.pages.flatMap((p) => p.warnings ?? []) ?? []),
      ].map((w) => (
        <Alert key={w} color="orange">
          {w}
        </Alert>
      ))}
      {includeImports && imported.error && (
        <Alert color="red" title="Import history unavailable">
          {messageError(imported.error)}
        </Alert>
      )}
      <Box
        style={{
          display: "grid",
          gridTemplateColumns: mobile
            ? "minmax(0,1fr)"
            : "minmax(240px, 32%) minmax(0,1fr)",
          gap: 12,
          minWidth: 0,
        }}
      >
        {(!mobile || !isSelected) && (
          <Paper withBorder radius="md" style={{ minWidth: 0 }}>
            <ScrollArea h="65vh">
              <Stack gap={0}>
                {(native.isLoading || importsLoading) && (
                  <Center p="md">
                    <Loader size="sm" />
                  </Center>
                )}
                {items.map((row) => {
                  const latest = row.imports[0],
                    active =
                      row.mail?.id === selected ||
                      row.imports.some((i) => i.id === importId);
                  return (
                    <Box
                      key={row.key}
                      p="sm"
                      bg={active ? "blue.0" : undefined}
                      style={{
                        borderBottom: "1px solid var(--mantine-color-gray-2)",
                        minWidth: 0,
                      }}
                    >
                      <Box
                        role="button"
                        tabIndex={0}
                        style={{ cursor: "pointer" }}
                        onClick={() =>
                          row.mail
                            ? update({
                                conversation: row.mail.id,
                                import: null,
                              })
                            : update({ conversation: null, import: latest.id })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter")
                            row.mail
                              ? update({
                                  conversation: row.mail.id,
                                  import: null,
                                })
                              : update({
                                  conversation: null,
                                  import: latest.id,
                                });
                        }}
                      >
                        <Text size="sm" fw={700} lineClamp={2}>
                          {row.mail?.subject ||
                            latest?.subject ||
                            row.mail?.name ||
                            row.mail?.address}
                        </Text>
                        {channel === "email" ? (
                          <>
                            <Text size="xs" c="dimmed" truncate>
                              {row.mail?.name ||
                                latest?.fromAddress ||
                                row.mail?.address}
                            </Text>
                            <Text size="xs" c="dimmed" truncate>
                              {row.mail?.address}
                            </Text>
                          </>
                        ) : row.mail?.name &&
                          row.mail?.address !== row.mail.name ? (
                          <Text size="xs" c="dimmed" truncate>
                            {row.mail?.address}
                          </Text>
                        ) : null}
                        <Text size="xs" c="dimmed">
                          {new Date(row.at).toLocaleString("en-GB")}
                        </Text>
                        {channel === "email" && (
                          <Group gap={4} mt={4}>
                            {row.mail && (
                              <Badge size="xs" variant="outline">
                                Mailbox
                              </Badge>
                            )}
                            {latest ? (
                              <Badge
                                size="xs"
                                color={
                                  latest.ingestionStatus === "failed"
                                    ? "red"
                                    : latest.ingestionStatus === "processed"
                                      ? "teal"
                                      : "gray"
                                }
                              >
                                {latest.ingestionStatus}
                              </Badge>
                            ) : (
                              <Badge size="xs" variant="outline" color="gray">
                                {row.mail?.processingAvailable === false
                                  ? "Import status unavailable"
                                  : "Not in booking ingestion"}
                              </Badge>
                            )}
                          </Group>
                        )}
                      </Box>
                      {!!row.imports.length && (
                        <Select
                          mt={6}
                          size="xs"
                          aria-label={`Import history: ${latest?.subject ?? row.key}`}
                          placeholder={`${row.imports.length} stored import${row.imports.length === 1 ? "" : "s"}`}
                          value={null}
                          data={row.imports.map((i) => ({
                            value: i.id,
                            label: `${i.ingestionStatus} · ${i.subject || i.messageId}`,
                          }))}
                          onChange={(v) =>
                            v && update({ import: v, conversation: null })
                          }
                        />
                      )}
                    </Box>
                  );
                })}
                {!items.length && !native.isLoading && !importsLoading && (
                  <Center p="xl">
                    <Text c="dimmed">
                      {channel === "email"
                        ? "No mail found."
                        : "No conversations found."}
                    </Text>
                  </Center>
                )}
              </Stack>
            </ScrollArea>
            <Group justify="center" p="xs" gap="xs">
              {native.hasNextPage && (
                <Button
                  size="compact-xs"
                  variant="light"
                  loading={native.isFetchingNextPage}
                  onClick={() => void native.fetchNextPage()}
                >
                  More {channel === "email" ? "mail" : "conversations"}
                </Button>
              )}
              {includeImports && imported.hasNextPage && (
                <Button
                  size="compact-xs"
                  variant="light"
                  loading={imported.isFetchingNextPage}
                  onClick={() => void imported.fetchNextPage()}
                >
                  More import history
                </Button>
              )}
            </Group>
          </Paper>
        )}
        {(!mobile || isSelected) && (
          <Paper
            withBorder
            radius="md"
            p={{ base: "sm", sm: "md" }}
            style={{ minWidth: 0 }}
          >
            {mobile && isSelected && (
              <Button
                mb="sm"
                variant="subtle"
                leftSection={<IconArrowLeft size={16} />}
                onClick={() => update({ conversation: null, import: null })}
              >
                {channel === "email" ? "All mail" : "All conversations"}
              </Button>
            )}
            {importId ? (
              <ImportPanel
                key={importId}
                id={importId}
                onConversation={(id) =>
                  update({ conversation: id, import: null })
                }
                onBooking={onBooking}
              />
            ) : selected ? (
              <ConversationPanel
                key={selected}
                id={selected}
                onBooking={onBooking}
              />
            ) : (
              <Center mih={420}>
                <Stack align="center" gap="xs">
                  {channel === "email" ? (
                    <IconMail size={40} color="#adb5bd" />
                  ) : (
                    <IconBrandWhatsapp size={40} color="#adb5bd" />
                  )}
                  <Text c="dimmed">
                    {channel === "email"
                      ? "Select an email or conversation"
                      : "Select a conversation"}
                  </Text>
                </Stack>
              </Center>
            )}
          </Paper>
        )}
      </Box>
    </Stack>
  );
}
