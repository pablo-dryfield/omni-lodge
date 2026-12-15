import { useMemo, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Group,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { IconArrowRight, IconBuildingStore, IconEye } from "@tabler/icons-react";
import type {
  AffiliateAssignmentRule,
  AffiliateBooking,
  AffiliateUserSummary,
} from "../../api/affiliates";
import AffiliateTable from "./AffiliateTable";

export default function AffiliateDirectory({
  users,
  rules,
  bookings,
  currency,
  status,
  onSelect,
  onPreview,
  onUpgrade,
}: {
  users: AffiliateUserSummary[];
  rules: AffiliateAssignmentRule[];
  bookings: AffiliateBooking[];
  currency: string;
  status: string;
  onSelect: (id: number) => void;
  onPreview?: (id: number) => void;
  onUpgrade?: (user: AffiliateUserSummary) => void;
}) {
  const [kind, setKind] = useState("all");
  const money = (value: number) =>
    new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(
      value,
    );
  const directory = useMemo(
    () =>
      users
        .filter(
          (u) =>
            (status === "all" || u.status === (status === "active")) &&
            (kind === "all" ||
              (u.userTypeSlug === "affiliate" ? "affiliate" : "staff") ===
                kind),
        )
        .map((user) => {
          const sales = bookings.filter((b) => b.affiliateUserId === user.id);
          return {
            ...user,
            bookings: sales.length,
            guests: sales.reduce((s, b) => s + b.partySizeTotal, 0),
            commission: sales.reduce(
              (s, b) => s + b.affiliateCommissionAmount,
              0,
            ),
            outstanding: sales
              .filter((b) => !b.isCommissionPaid)
              .reduce((s, b) => s + b.affiliateCommissionAmount, 0),
            rules: rules.filter((r) => r.userId === user.id).length,
          };
        }),
    [users, rules, bookings, status, kind],
  );
  return (
    <Stack gap="sm">
      <Group justify="center">
        <Select
          aria-label="Account type"
          value={kind}
          onChange={(v) => setKind(v ?? "all")}
          allowDeselect={false}
          data={[
            { value: "all", label: "Affiliates & staff" },
            { value: "affiliate", label: "Affiliates" },
            { value: "staff", label: "Staff" },
          ]}
          styles={{ input: { textAlign: "center" } }}
        />
        <Badge variant="light" color="gray">
          {directory.length} accounts
        </Badge>
      </Group>
      <AffiliateTable
        name="affiliate directory"
        rows={directory}
        rowKey={(u) => u.id}
        columns={[
          {
            key: "name",
            label: "Affiliate / staff",
            value: (u) => u.fullName,
            render: (u) => (
              <Group gap="sm" justify="center" wrap="nowrap">
                <Avatar
                  size={34}
                  radius="xl"
                  color={u.status ? "blue" : "gray"}
                >
                  {u.fullName
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((p) => p[0])
                    .join("")}
                </Avatar>
                <Stack gap={0}>
                  <Text fw={700} size="sm">
                    {u.fullName || `User ${u.id}`}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {u.userTypeName ??
                      (u.hasStaffProfile ? "Staff" : "Account")}
                  </Text>
                </Stack>
              </Group>
            ),
          },
          {
            key: "status",
            label: "Status",
            value: (u) => (u.status ? "Active" : "Inactive"),
            render: (u) => (
              <Badge variant="light" color={u.status ? "teal" : "gray"}>
                {u.status ? "Active" : "Inactive"}
              </Badge>
            ),
          },
          { key: "rules", label: "Rules", value: (u) => u.rules },
          { key: "bookings", label: "Bookings", value: (u) => u.bookings },
          { key: "guests", label: "Guests", value: (u) => u.guests },
          {
            key: "rate",
            label: "Rate / guest",
            value: (u) => u.affiliateCommissionPerPerson,
            render: (u) => u.partnerAffiliation ? <Badge variant="light" color="violet">Partner agreement</Badge> : money(u.affiliateCommissionPerPerson),
          },
          {
            key: "commission",
            label: "Commission",
            value: (u) => u.commission,
            render: (u) => money(u.commission),
          },
          {
            key: "outstanding",
            label: "Outstanding",
            value: (u) => u.outstanding,
            render: (u) => (
              <Text
                size="sm"
                fw={700}
                c={u.outstanding > 0 ? "orange.8" : "dimmed"}
              >
                {money(u.outstanding)}
              </Text>
            ),
          },
        ]}
        actions={(u) => (
          <Group gap="xs" justify="center" wrap="nowrap">
            {onUpgrade && u.userTypeSlug === "affiliate" && (
              <Button variant="light" color="violet" size="xs" leftSection={<IconBuildingStore size={14} />} onClick={() => onUpgrade(u)}>
                {u.partnerAffiliation ? "Open partner" : "Enable partner"}
              </Button>
            )}
            {onPreview && u.userTypeSlug === "affiliate" && (
              <Button
                variant="light"
                size="xs"
                leftSection={<IconEye size={14} />}
                onClick={() => onPreview(u.id)}
              >
                View affiliate page
              </Button>
            )}
            <Button
              variant="subtle"
              size="xs"
              rightSection={<IconArrowRight size={14} />}
              onClick={() => onSelect(u.id)}
            >
              View
            </Button>
          </Group>
        )}
      />
    </Stack>
  );
}
