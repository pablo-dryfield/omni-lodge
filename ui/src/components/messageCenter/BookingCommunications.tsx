import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Alert, Button, Group, Loader, Stack, Text } from "@mantine/core";
import { IconMail, IconBrandWhatsapp } from "@tabler/icons-react";
import {
  messageApi,
  messageError,
  type Channel,
} from "../../api/messageCenter";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import ConversationPanel from "./ConversationPanel";
export default function BookingCommunications({
  bookingId,
  channel,
}: {
  bookingId: number;
  channel: Channel;
}) {
  const access = useModuleAccess("message-center-conversations"),
    [selected, setSelected] = useState<string | null>(null);
  const query = useInfiniteQuery({
    queryKey: ["mc-booking-conversations", bookingId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      messageApi.bookingConversations(bookingId, pageParam),
    getNextPageParam: (last, _all, previous) =>
      last.hasMore ? previous + 25 : undefined,
    enabled: access.canView,
    retry: false,
    staleTime: 60000,
    refetchOnWindowFocus: false,
  });
  if (!access.ready) return <Loader size="sm" />;
  if (!access.canView)
    return (
      <Text size="sm" c="dimmed">
        Message Center access is required to view customer conversations.
      </Text>
    );
  const items =
    query.data?.pages
      .flatMap((p) => p.rows)
      .filter((c) => c.channel === channel) ?? [];
  const active = items.find((c) => c.id === selected) ?? items[0];
  return (
    <Stack gap="sm">
      {query.isLoading && <Loader size="sm" />}
      {query.error && <Alert color="red">{messageError(query.error)}</Alert>}
      {[
        ...new Set(query.data?.pages.flatMap((p) => p.warnings ?? []) ?? []),
      ].map((w) => (
        <Alert key={w} color="orange">
          {w}
        </Alert>
      ))}
      {items.length > 1 && (
        <Group>
          {items.map((c) => (
            <Button
              key={c.id}
              size="compact-xs"
              variant={active?.id === c.id ? "filled" : "light"}
              leftSection={
                channel === "email" ? (
                  <IconMail size={14} />
                ) : (
                  <IconBrandWhatsapp size={14} />
                )
              }
              onClick={() => setSelected(c.id)}
            >
              {c.subject || c.name || c.address}
            </Button>
          ))}
        </Group>
      )}
      {active ? (
        <ConversationPanel key={active.id} id={active.id} />
      ) : (
        !query.isLoading && (
          <Text size="sm" c="dimmed">
            No linked {channel === "email" ? "email" : "WhatsApp"}{" "}
            conversations.
          </Text>
        )
      )}
      {query.hasNextPage && (
        <Button
          size="compact-xs"
          loading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          More conversations
        </Button>
      )}
    </Stack>
  );
}
