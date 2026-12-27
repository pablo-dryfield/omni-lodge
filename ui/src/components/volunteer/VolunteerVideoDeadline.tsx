import { Alert, Button, Group, Paper, SimpleGrid, Stack, Text, Textarea, TextInput, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { getVolunteerMilestoneErrorMessage, useUpdateVolunteerStayAssessment, type VolunteerStayProgress } from "../../api/volunteerMilestones";

export default function VolunteerVideoDeadline({ report, canEdit }: { report: VolunteerStayProgress; canEdit: boolean }) {
  const [deadline, setDeadline] = useState(report.videoDeadline?.deadline ?? report.stay?.endDate ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mutation = useUpdateVolunteerStayAssessment();
  useEffect(() => {
    setDeadline(report.videoDeadline?.deadline ?? report.stay?.endDate ?? "");
  }, [report.stay?.id, report.stay?.endDate, report.videoDeadline?.deadline]);
  if (report.stay?.position !== "social_media") return null;
  const stay = report.stay;
  const late = (report.socialMediaDeliveries ?? []).filter((delivery) => delivery.late);
  const save = async (approved: boolean) => {
    if (!reason.trim()) { setError("Enter a reason for this deadline decision."); return; }
    if (approved && (!deadline || deadline < stay.endDate)) { setError("Choose a deadline on or after the departure date."); return; }
    setError(null);
    try {
      await mutation.mutateAsync({ userId: report.user.id, stayId: stay.id, expectedRevision: stay.revision,
        action: "extend-video-deadline", waived: approved, deadline: approved ? deadline : undefined, reason: reason.trim() });
      setReason("");
    } catch (failure) { setError(getVolunteerMilestoneErrorMessage(failure)); }
  };
  return <Paper withBorder radius="xl" p="lg">
    <Stack gap="md" align="center" ta="center">
      <Title order={3}>Video Delivery Deadline</Title>
      <Text size="sm">Videos must be delivered before the departure date. Management may approve extra time without moving the stay or reducing its target.</Text>
      {report.videoDeadline && <Alert color="teal" w="100%">
        Approved through {dayjs(report.videoDeadline.deadline).format("D MMMM YYYY")} (end of day, Europe/Warsaw).
        <Text size="sm">{report.videoDeadline.reason}</Text>
      </Alert>}
      {late.length > 0 && <Stack gap="xs" w="100%">
        {late.map((delivery) => <Text key={delivery.id} size="sm">
          {delivery.title} · {dayjs(delivery.deliveredAt).format("D MMM YYYY")} · {delivery.credited ? "Included under approved extension" : "Not credited — outside approved deadline"}
        </Text>)}
      </Stack>}
      {canEdit && <Stack w="100%" maw={800}>
        {error && <Alert color="red">{error}</Alert>}
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <TextInput type="date" label="Extended delivery deadline" min={stay.endDate} value={deadline}
            onChange={(event) => setDeadline(event.currentTarget.value)} disabled={mutation.isPending} required />
          <Textarea label="Manager approval reason" value={reason} onChange={(event) => setReason(event.currentTarget.value)}
            maxLength={2000} autosize minRows={2} disabled={mutation.isPending} required />
        </SimpleGrid>
        <Group justify="center">
          <Button onClick={() => void save(true)} loading={mutation.isPending}>Approve extension</Button>
          {report.videoDeadline && <Button variant="light" color="red" disabled={mutation.isPending} onClick={() => void save(false)}>Remove extension</Button>}
        </Group>
      </Stack>}
    </Stack>
  </Paper>;
}
