import { useState } from 'react';
import { ActionIcon, Button, Card, Group, List, Modal, ScrollArea, Stack, Text, Tooltip } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';

export default function PartnerOfferingsHelp() {
  const [opened, setOpened] = useState(false);

  return <>
    <Tooltip label="How Packages Work" withArrow>
      <ActionIcon variant="light" radius="xl" size={32} aria-label="About Packages" onClick={() => setOpened(true)}>
        <IconInfoCircle size={19}/>
      </ActionIcon>
    </Tooltip>
    <Modal opened={opened} onClose={() => setOpened(false)} title="Packages" size="lg" centered scrollAreaComponent={ScrollArea.Autosize}>
      <Stack gap="lg">
        <Text size="sm">Create reusable packages using the experiences this partner is approved to sell.</Text>
        <Card withBorder radius="md" p="md">
          <Stack gap="xs">
            <Text fw={700}>Package</Text>
            <Text size="sm">Combines experiences in one booking flow. Customers choose the date, start time and guest quantities for each experience.</Text>
            <Text size="sm" c="dimmed">Example: a Kraków Weekend package containing a Food Tour and Pub Crawl.</Text>
          </Stack>
        </Card>
        <Stack gap="xs">
          <Text fw={600}>How to Create a Package</Text>
          <List type="ordered" size="sm" spacing="xs">
            <List.Item>Click Create Package and enter a customer-facing package name.</List.Item>
            <List.Item>Select the included experiences and save the package.</List.Item>
            <List.Item>Choose the package in New Booking or on the partner booking page to fill in its experiences.</List.Item>
          </List>
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Pricing & Commission</Text>
          <Text size="sm">Packages use the normal prices of the selected experiences. Discounts require a separate coupon.</Text>
          <Text size="sm">Commission follows the partner’s agreement, including any rules configured for individual products.</Text>
        </Stack>
        <Stack gap="xs">
          <Text fw={600}>Where Packages Appear</Text>
          <Text size="sm">Active packages are available in the Package dropdown when creating a New Booking, and on the experience-selection screen of the partner’s booking page or embedded widget.</Text>
        </Stack>
        <Group justify="center"><Button variant="light" onClick={() => setOpened(false)}>Got It</Button></Group>
      </Stack>
    </Modal>
  </>;
}
