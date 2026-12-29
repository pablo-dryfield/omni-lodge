import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Center,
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
  Title,
} from "@mantine/core";
import {
  IconMail,
  IconBrandWhatsapp,
  IconBrandMessenger,
  IconBrandInstagram,
  IconPlus,
  IconSpeakerphone,
} from "@tabler/icons-react";
import { PageAccessGuard } from "../components/access/PageAccessGuard";
import { useModuleAccess } from "../hooks/useModuleAccess";
import { PAGE_SLUGS } from "../constants/pageSlugs";
import { messageApi, messageError, type Channel } from "../api/messageCenter";
import Composer, {
  type ComposeState,
} from "../components/messageCenter/Composer";
import UnifiedInbox from "../components/messageCenter/UnifiedInbox";
import BookingActionsWorkspace from "../components/messageCenter/BookingActionsWorkspace";
import type {MetaChannel} from '../api/metaInbox';
import metaClasses from '../components/messageCenter/MetaInboxView.module.css';
const MetaInboxView=lazy(()=>import('../components/messageCenter/MetaInboxView'));
const BookingImports = lazy(() => import("./BookingsPage"));
const Automations = lazy(() => import('../components/messageCenter/Automations'));
const WhatsAppUsage=lazy(()=>import('../components/messageCenter/WhatsAppUsage'));
const Templates = lazy(() => import('../components/messageCenter/Templates'));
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
export { safeEmailDocument } from "../components/messageCenter/MessageCard";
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
    access = useModuleAccess("message-center-conversations");
  const channel: Channel =
    params.get("tab") === "whatsapp" ? "whatsapp" : "email";
  const rawTab=params.get('tab');
  const metaChannel:MetaChannel|null=rawTab==='messenger'||rawTab==='instagram'?rawTab:null;
  const view = ['broadcasts','templates','automations','usage'].includes(params.get('view')??'')?params.get('view')!:'inbox';
  const account = params.get("account") ?? "primary",
    selected = params.get("conversation");
  const [compose, setCompose] = useState<ComposeState | null>(null),
    [campaignId, setCampaignId] = useState<string | null>(null),
    [page, setPage] = useState(1),
    [tools, setTools] = useState(params.has("emailPreview")),
    [bookingId, setBookingId] = useState<number | null>(null);
  const options = useQuery({
    queryKey: ["mc-options"],
    queryFn: messageApi.options,
    enabled: access.canView&&!metaChannel,
    retry: false,
  });
  const campaigns = useQuery({
    queryKey: ["mc-campaigns", channel, page],
    queryFn: () => messageApi.campaigns(channel, (page - 1) * 25),
    enabled: access.canView && !metaChannel && view === "broadcasts",
    retry: false,
    refetchInterval: 5000,
  });
  const update = useCallback(
    (patch: Record<string, string | null>) =>
      setParams((previous) => {
        const next = new URLSearchParams(previous);
        Object.entries(patch).forEach(([k, v]) =>
          v === null ? next.delete(k) : next.set(k, v),
        );
        return next;
      }),
    [setParams],
  );
  // Old import links now land in the combined inbox; tools stay available without a second mail tab.
  useEffect(() => {
    if (params.get("view") === "imports") update({ view: "inbox" });
  }, [params, update]);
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
          {!metaChannel&&channel === "email" && (
            <Button variant="subtle" onClick={() => setTools(true)}>
              Import tools
            </Button>
          )}
          {!metaChannel&&access.canCreate && (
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
        value={metaChannel??channel}
        onChange={(v) => {
          setPage(1);
          setCompose(null);setCampaignId(null);setTools(false);
          update({
            tab: v ?? "email",
            view: "inbox",
            conversation: null,
            import: null,
            q: null,
            folder: null,
            processing: null,
            unread:null,
            ...((v==='messenger'||v==='instagram')?{account:null}:{}),
          });
        }}
      >
        <Tabs.List grow className={metaClasses.tabs}>
          <Tabs.Tab value="email" leftSection={<IconMail size={18} />}>
            Emails
          </Tabs.Tab>
          <Tabs.Tab
            value="whatsapp"
            leftSection={<IconBrandWhatsapp size={18} />}
          >
            WhatsApp
          </Tabs.Tab>
          <Tabs.Tab value="messenger" leftSection={<IconBrandMessenger size={18}/>}>Messenger</Tabs.Tab>
          <Tabs.Tab value="instagram" leftSection={<IconBrandInstagram size={18}/>}>Instagram</Tabs.Tab>
        </Tabs.List>
      </Tabs>
      {metaChannel?<Suspense fallback={<Center mih={180}><Loader/></Center>}><MetaInboxView key={metaChannel} channel={metaChannel} selected={selected} params={params} update={update} onBooking={setBookingId}/></Suspense>:<>
      <Group justify="center" gap="xs">
        {[
          {
            value: "inbox",
            label: channel === "email" ? "All mail" : "Conversations",
          },
          { value: "broadcasts", label: "Sent & broadcasts" },
          { value: 'templates',label:'Templates' },
          { value: 'automations',label:'Automations' },
          ...(channel==='whatsapp'?[{value:'usage',label:'Usage & costs'}]:[]),
        ].map((v) => (
          <Button
            key={v.value}
            variant={view === v.value ? "filled" : "subtle"}
            onClick={() =>
              update({ view: v.value, conversation: null, import: null })
            }
          >
            {v.label}
          </Button>
        ))}
      </Group>
      {options.error && (
        <Alert color="red">{messageError(options.error)}</Alert>
      )}
      {channel === "whatsapp" &&
        (options.data?.whatsapp.accountDisconnected ||
          options.data?.whatsapp.configured === false) && (
          <Alert color="orange" title="WhatsApp is disconnected">
            Reconnect in{" "}
            <Anchor href="/settings/whatsapp">Settings ? WhatsApp</Anchor>.{" "}
            {options.data.whatsapp.lastErrorCode}
          </Alert>
        )}
      {view==='usage'&&channel==='whatsapp'?<Suspense fallback={<Loader/>}><WhatsAppUsage/></Suspense>:view === 'templates'?<Suspense fallback={<Loader/>}><Templates channel={channel} canCreate={access.canCreate} canUpdate={access.canUpdate}/></Suspense>:view==='automations'?<Suspense fallback={<Loader/>}><Automations channel={channel} canCreate={access.canCreate} canUpdate={access.canUpdate} onBooking={setBookingId} onConversation={id=>update({view:'inbox',conversation:id})}/></Suspense>:view === "inbox" ? (
        <UnifiedInbox
          key={channel}
          channel={channel}
          account={account}
          selected={selected}
          params={params}
          update={update}
          options={options.data}
          onBooking={setBookingId}
        />
      ) : (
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
                    {[
                      "Message",
                      "Status",
                      "Contacts",
                      "Sent",
                      "Responded",
                      "Errors",
                    ].map((t) => (
                      <Table.Th key={t}>{t}</Table.Th>
                    ))}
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
                          {date(c.created_at)} ? {c.kind}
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
      )}
      </>}
      {tools && !metaChannel && (
        <Modal
          opened
          onClose={() => setTools(false)}
          title="Booking import tools"
          fullScreen
        >
          <Suspense fallback={<Loader />}>
            <BookingImports title="Message Center" emailWorkspace />
          </Suspense>
        </Modal>
      )}
      {compose && !metaChannel && (
        <Composer
          channel={channel}
          state={compose}
          options={options.data}
          onClose={() => setCompose(null)}
          onSent={(id) => {
            setCompose(null);
            setCampaignId(id);
            update({ view: "broadcasts", conversation: null, import: null });
          }}
        />
      )}
      {campaignId && !metaChannel && (
        <DispatchDetail
          id={campaignId}
          onClose={() => setCampaignId(null)}
          canUpdate={access.canUpdate}
          onConversation={(id) => {
            setCampaignId(null);
            update({ view: "inbox", conversation: id, import: null });
          }}
        />
      )}
      {bookingId && (
        <BookingActionsWorkspace
          bookingId={bookingId}
          onClose={() => setBookingId(null)}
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
