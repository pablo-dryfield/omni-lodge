import { useEffect, useState } from "react";
import {
  useQuery,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
} from "@mantine/core";
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconRefresh,
  IconTicket,
} from "@tabler/icons-react";
import {
  messageApi,
  messageError,
  type Message,
} from "../../api/messageCenter";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import MessageCard from "./MessageCard";
import Composer, { type ComposeState } from "./Composer";

export default function ConversationPanel({
  id,
  onBooking,
  readOnly = false,
}: {
  id: string;
  onBooking?: (id: number) => void;
  readOnly?: boolean;
}) {
  const access = useModuleAccess("message-center-conversations"),
    cache = useQueryClient();
  const [compose, setCompose] = useState<ComposeState | null>(null),
    [error, setError] = useState("");
  const [older, setOlder] = useState<Message[]>([]),
    [more, setMore] = useState<boolean | null>(null),
    [loading, setLoading] = useState(false);
  const detail = useQuery({
    queryKey: ["mc-detail", id],
    queryFn: () => messageApi.detail(id, false),
    enabled: access.canView,
    retry: false,
    refetchInterval: 30000,
  });
  const live = useQuery({
    queryKey: ['mc-detail-live', id],
    queryFn: () => messageApi.detail(id, true),
    enabled: access.canView && detail.data?.channel === 'email',
    retry: false, staleTime: 60000, refetchOnWindowFocus: false,
  });
  const bookings = useInfiniteQuery({
    queryKey: ["mc-bookings", id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => messageApi.bookings(id, pageParam),
    getNextPageParam: (last, _all, previous) =>
      last.hasMore ? previous + 25 : undefined,
    enabled: access.canView && !!onBooking,
    retry: false,
  });
  const options = useQuery({
    queryKey: ["mc-options"],
    queryFn: messageApi.options,
    enabled: access.canView && !!compose && !readOnly,
    retry: false,
  });
  useEffect(() => {
    setOlder([]);
    setMore(null);
    setError("");
  }, [id]);
  useEffect(() => {
    if (detail.data?.id)
      void messageApi
        .read(id)
        .then(() => cache.invalidateQueries({ queryKey: ["mc-conversations"] }))
        .catch(() => undefined);
  }, [id, detail.data?.id, detail.data?.lastInboundAt, cache]);
  useEffect(() => {
    // A full Gmail refresh can archive messages previously shown as retained
    // imports. Recheck their identities so those copies disappear immediately.
    if (live.data?.id) void cache.invalidateQueries({queryKey:['mc-booking-conversations']});
  }, [live.data?.id, live.dataUpdatedAt, cache]);
  if (!access.canView) return null;
  if (detail.isLoading) return <Loader size="sm" />;
  const active = live.data && live.dataUpdatedAt >= detail.dataUpdatedAt ? live.data : detail.data;
  const linked = bookings.data?.pages.flatMap((p) => p.rows) ?? [];
  return (
    <Stack gap="sm" style={{ minWidth: 0 }}>
      {(error || detail.error || bookings.error) && (
        <Alert color="red">
          {error || messageError(detail.error || bookings.error)}
        </Alert>
      )}
      {live.error && <Alert color="orange">Mailbox refresh: {messageError(live.error)}</Alert>}
      {active && (
        <>
          <Group justify="space-between" wrap="nowrap">
            <Stack gap={2} style={{ minWidth: 0 }}>
              <Text fw={700} style={{ overflowWrap: "anywhere" }}>
                {active.name || active.address}
              </Text>
              <Text size="sm" c="dimmed" style={{ overflowWrap: "anywhere" }}>
                {active.address}
              </Text>
              <Text fw={600}>{active.subject}</Text>
            </Stack>
            <Button
              size="compact-xs"
              variant="subtle"
              aria-label="Refresh conversation"
              loading={live.isFetching}
              onClick={() => void (active.channel === 'email' ? live.refetch() : detail.refetch())}
            >
              <IconRefresh size={18} />
            </Button>
          </Group>
          {active.warnings?.map((w) => (
            <Alert key={w} color="orange">
              {w}
            </Alert>
          ))}
          {onBooking && !!linked.length && (
            <Group gap="xs">
              {linked.map((b) => (
                <Button
                  key={b.id}
                  size="compact-xs"
                  variant="light"
                  leftSection={<IconTicket size={15} />}
                  onClick={() => onBooking(b.id)}
                  title={`${b.customer} · ${b.product} · ${b.date} · ${b.status}`}
                >
                  {b.reference} · {b.date}
                </Button>
              ))}
            </Group>
          )}
          {bookings.hasNextPage && (
            <Button
              size="compact-xs"
              loading={bookings.isFetchingNextPage}
              onClick={() => void bookings.fetchNextPage()}
            >
              More matching bookings
            </Button>
          )}
          {active.channel === "whatsapp" && (
            <Badge
              color={
                active.lastInboundAt &&
                Date.now() - Date.parse(active.lastInboundAt) < 86400000
                  ? "teal"
                  : "orange"
              }
            >
              {active.lastInboundAt &&
              Date.now() - Date.parse(active.lastInboundAt) < 86400000
                ? "Reply window open"
                : "Template required"}
            </Badge>
          )}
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
              {(more ?? active.hasMore) && (
                <Button
                  loading={loading}
                  variant="subtle"
                  onClick={() => {
                    setLoading(true);
                    void messageApi
                      .detail(id, false, older[0] ?? active.messages[0])
                      .then((d) => {
                        setOlder((p) => [...d.messages, ...p]);
                        setMore(d.hasMore);
                      })
                      .catch((e) => setError(messageError(e)))
                      .finally(() => setLoading(false));
                  }}
                >
                  Load earlier messages
                </Button>
              )}
              {[...older, ...active.messages].map((m) => (
                <MessageCard
                  key={m.id}
                  message={m}
                  conversation={id}
                  onError={setError}
                  canMarkRead={!readOnly&&active.channel==='whatsapp'&&access.canUpdate}
                  onReply={!readOnly&&active.channel==='whatsapp'&&access.canCreate?()=>setCompose({mode:"reply",conversation:active,replyMessageId:m.providerId}):undefined}
                />
              ))}
            </Stack>
          </ScrollArea>
          {!readOnly && access.canCreate && (
            <Group justify="center" gap="xs">
              <Button
                leftSection={<IconArrowBackUp size={16} />}
                onClick={() =>
                  setCompose({ mode: "reply", conversation: active })
                }
              >
                Reply
              </Button>
              {active.channel === "email" && (
                <>
                  <Button
                    variant="light"
                    leftSection={<IconArrowBackUp size={16} />}
                    onClick={() =>
                      setCompose({ mode: "reply-all", conversation: active })
                    }
                  >
                    Reply all
                  </Button>
                  <Button
                    variant="light"
                    leftSection={<IconArrowForwardUp size={16} />}
                    onClick={() =>
                      setCompose({ mode: "forward", conversation: active })
                    }
                  >
                    Forward
                  </Button>
                </>
              )}
            </Group>
          )}
          {!readOnly && active.channel === "whatsapp" && access.canUpdate && (
            <Button
              size="compact-xs"
              variant="subtle"
              color={active.optedOutAt ? "teal" : "red"}
              onClick={() =>
                void messageApi
                  .contact(id, active.optedOutAt ? "opt_in" : "opt_out")
                  .then(() => detail.refetch())
                  .catch((e) => setError(messageError(e)))
              }
            >
              {active.optedOutAt ? "Record renewed opt-in" : "Mark opted out"}
            </Button>
          )}
          {compose && (
            <Composer
              channel={active.channel}
              state={compose}
              options={options.data}
              onClose={() => setCompose(null)}
              onSent={() => {
                setCompose(null);
                void detail.refetch();
              }}
            />
          )}
        </>
      )}
    </Stack>
  );
}
