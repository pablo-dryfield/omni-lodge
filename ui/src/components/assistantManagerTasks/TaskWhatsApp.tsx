import { Alert, Loader, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { messageApi, messageError } from '../../api/messageCenter';
import { useModuleAccess } from '../../hooks/useModuleAccess';
import BookingCommunications from '../messageCenter/BookingCommunications';
import ConversationPanel from '../messageCenter/ConversationPanel';

export default function TaskWhatsApp({taskLogId}:{taskLogId:number}) {
  const access=useModuleAccess('message-center-conversations');
  const context=useQuery({queryKey:['task-message-context',taskLogId],queryFn:()=>messageApi.taskContext(taskLogId),
    enabled:access.canView,retry:false,refetchOnWindowFocus:false});
  if(!access.ready||context.isLoading)return <Loader size="sm"/>;
  if(!access.canView)return <Text size="sm" c="dimmed">Message Center access is required to view WhatsApp messages.</Text>;
  return <Stack gap="sm">
    {context.error&&<Alert color="red">{messageError(context.error)}</Alert>}
    {context.data?.bookingId?<BookingCommunications key={context.data.bookingId} bookingId={context.data.bookingId} channel="whatsapp" readOnly/>
      :context.data?.conversationId?<ConversationPanel id={context.data.conversationId} readOnly/>
      :context.data&&<Text size="sm" c="dimmed">No WhatsApp conversation is linked to this follow-up.</Text>}
  </Stack>;
}
