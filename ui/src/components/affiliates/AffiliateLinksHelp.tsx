import { useState } from "react";
import { ActionIcon, Button, Group, List, Modal, ScrollArea, Stack, Table, Text, Tooltip } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";

export default function AffiliateLinksHelp() {
  const [opened, setOpened] = useState(false);

  return <>
    <Tooltip label="How Affiliate Links Work" withArrow>
      <ActionIcon variant="light" radius="xl" size={32} aria-label="About Affiliate Links" onClick={() => setOpened(true)} style={{ flexShrink: 0 }}>
        <IconInfoCircle size={19}/>
      </ActionIcon>
    </Tooltip>
    <Modal opened={opened} onClose={() => setOpened(false)} title="Affiliate Links" size="lg" centered scrollAreaComponent={ScrollArea.Autosize}>
      <Stack gap="lg">
        <Text size="sm">Create links to share with customers so OmniLodge can identify the affiliate and promotion behind a booking.</Text>
        <Stack gap="xs">
          <Text fw={600}>What the Fields Mean</Text>
          <Table withTableBorder withColumnBorders styles={{ td: { verticalAlign: "top" } }}>
            <Table.Tbody>
              <Table.Tr><Table.Th scope="row">Source</Table.Th><Table.Td>Who referred the customer, such as your company or affiliate name.</Table.Td></Table.Tr>
              <Table.Tr><Table.Th scope="row">Medium</Table.Th><Table.Td>How the link is shared, such as affiliate, email or social.</Table.Td></Table.Tr>
              <Table.Tr><Table.Th scope="row">Campaign</Table.Th><Table.Td>The promotion or placement, such as summer-2026 or instagram-bio.</Table.Td></Table.Tr>
            </Table.Tbody>
          </Table>
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Create & Share a Link</Text>
          <List type="ordered" size="sm" spacing="xs">
            <List.Item>Select Create Link, give it a name and choose a website.</List.Item>
            <List.Item>Product or Page defaults to Homepage for the selected website. Choose a product or page to fill in its website and URL, or paste a custom URL on an approved website.</List.Item>
            <List.Item>Enter Source, Medium and Campaign. You can type new values or use the existing suggestions.</List.Item>
            <List.Item>Check the preview and availability, then save. Copy the completed link from the table and share it with customers.</List.Item>
          </List>
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Photos</Text>
          <Text size="sm">Choose View photos in the link editor or open the Photos tab. Download a JPG or the full ZIP, copy the image URL, or choose HTML to embed a photo. Edit the alt text and caption, then copy the HTML. Save your tracking link before publishing it.</Text>
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Find & Export Links</Text>
          <Text size="sm">Select the filter icon beside a column name to filter that column. Active filters are highlighted. Select a column heading to sort. Page controls and the rows selector are at the bottom. Export downloads the current page with only the columns displayed to you.</Text>
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Availability & Existing Values</Text>
          <Text size="sm">Hints show whether a value has appeared in bookings or is used in other assignments. An individual value can be shared, but the complete Source, Medium and Campaign combination must be available for your affiliate.</Text>
          <Text size="sm">OmniLodge blocks combinations that belong to another affiliate. New links apply to bookings received after the link is saved; earlier bookings stay unchanged.</Text>
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Commission</Text>
          <Text size="sm">Commission follows the applicable affiliate or partner agreement. Creating a link does not set a commission rate or give the customer a discount.</Text>
          <Text size="sm">A partner can use tracking links with its existing login after an administrator enables access under Partners → Affiliate Links. A separate affiliate login is not required.</Text>
        </Stack>
        <Group justify="center"><Button variant="light" onClick={() => setOpened(false)}>Got It</Button></Group>
      </Stack>
    </Modal>
  </>;
}
