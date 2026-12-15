import type { ReactNode } from 'react';
import { Box, Card, Group, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import styles from './MyAccount.module.css';

export default function AccountSection({ id, title, description, icon, actions, children }: {
  id: string; title: string; description: string; icon: ReactNode; actions?: ReactNode; children: ReactNode;
}) {
  return <Card id={id} component="section" aria-labelledby={`${id}-title`} tabIndex={-1} withBorder radius="lg" className={styles.section} p={{ base: 'md', sm: 'xl' }}>
    <Stack gap="lg" h="100%">
      <Stack gap={6} align="center" className={styles.sectionHeader}>
        <ThemeIcon size={42} radius="xl" variant="light" aria-hidden>{icon}</ThemeIcon>
        <Title id={`${id}-title`} order={2} size="h3">{title}</Title>
        <Text size="sm" c="dimmed" maw={640}>{description}</Text>
      </Stack>
      <Box className={styles.sectionBody}>{children}</Box>
      {actions && <Group className={styles.actions} justify="center" gap="sm">{actions}</Group>}
    </Stack>
  </Card>;
}
