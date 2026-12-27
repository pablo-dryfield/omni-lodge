import { useState } from "react";
import { Accordion, Alert, Badge, Box, Group, Pagination, Paper, Select, SimpleGrid, Stack, Table, Text, Title } from "@mantine/core";
import type { SuccessSalesRow } from "../../api/marketing";

const whole = new Intl.NumberFormat("en-GB");
const decimal = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const rate = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 2 });
const roas = (value: number | null) => value === null ? "—" : `${decimal.format(value)}×`;
const key = (row: SuccessSalesRow) => JSON.stringify([row.source, row.currency]);
const pageSize = 25;

function SalesMetric({ label, value, note, color }: { label: string; value: string; note: string; color?: string }) {
  return (
    <Paper withBorder p="md" radius="md" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
      <Text size="sm" c="dimmed" fw={600}>{label}</Text>
      <Text size="xl" fw={800} c={color} my={4}>{value}</Text>
      <Text size="xs" c="dimmed">{note}</Text>
    </Paper>
  );
}

export default function SuccessSalesPanel({ rows }: { rows: SuccessSalesRow[] | null }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  if (!rows) {
    return <Alert color="orange">Cross-sale data is unavailable. The direct reports are still available.</Alert>;
  }
  if (!rows.length) {
    return <Paper p="lg" radius="lg" withBorder>No paid storefront orders match these dates and products.</Paper>;
  }

  const row = rows.find(item => key(item) === selected) ?? rows.find(item => item.source === "Google Ads") ?? rows[0];
  const isMeta = row.source === "Meta Ads";
  const money = (value: number) => `${decimal.format(value)} ${row.currency}`;
  const pages = Math.ceil((row.details?.length ?? 0) / pageSize);
  const currentPage = Math.min(page, pages);
  return (
    <Paper withBorder p={{ base: "md", sm: "xl" }} radius="lg">
      <Stack gap="lg">
        <Group align="end" justify="space-between">
          <Box>
            <Text size="xs" fw={700} tt="uppercase" c="blue">Storefront orders</Text>
            <Title order={3}>Success-page sales</Title>
          </Box>
          <Select
            label="Original acquisition source"
            value={key(row)}
            allowDeselect={false}
            data={rows.map(item => ({ value: key(item), label: `${item.source} · ${item.currency}` }))}
            onChange={value => { setSelected(value); setPage(1); }}
            style={{ minWidth: 0, maxWidth: "100%" }}
          />
        </Group>
        <SimpleGrid cols={{ base: 1, xs: 2, lg: 4 }}>
          <SalesMetric label="Original revenue" value={money(row.directRevenue)}
            note={`${whole.format(row.originalOrders)} initial ${row.originalOrders === 1 ? "order" : "orders"}`} />
          <SalesMetric label="Cross-sale revenue" value={money(row.crossSellRevenue)} color="teal"
            note={`${whole.format(row.crossSellOrders)} linked paid ${row.crossSellOrders === 1 ? "order" : "orders"}`} />
          <SalesMetric label="Combined revenue" value={money(row.combinedRevenue)} color="blue"
            note="Original and linked sales counted once" />
          <SalesMetric label="Combined ROAS" value={roas(row.combinedRoas)}
            note={row.adCost === null ? "Matching ad cost unavailable" :
              `${money(row.adCost)} spent · Original ROAS ${roas(row.directRoas)}`} />
        </SimpleGrid>
        <Box>
          <Group gap="sm" mb={6}>
            <Text fw={700}>Receipt conversion</Text>
            <Badge color={row.conversionRate === null ? "gray" : "teal"} variant="light" size="lg">
              {row.conversionRate === null ? "No observations" : rate.format(row.conversionRate)}
            </Badge>
          </Group>
          <Text size="sm">
            {whole.format(row.views)} {row.views === 1 ? "receipt" : "receipts"} with observed recommendations · {whole.format(row.clicks)} with clicks · {whole.format(row.crossSellOrders)} with a paid follow-up
          </Text>
          <Text c="dimmed" size="xs" mt={4}>
            Conversion measures the share of observed receipts that led to a linked paid order within 24 hours of payment.
            Each measured receipt counts once, including receipts from follow-up orders.
          </Text>
        </Box>
        {row.details?.length ? (
          <Accordion variant="separated" radius="md">
            <Accordion.Item value="campaigns">
              <Accordion.Control>Original campaign, {isMeta ? "ad set" : "keyword"} and ad</Accordion.Control>
              <Accordion.Panel>
                <Table.ScrollContainer minWidth={790} type="native">
                  <Table verticalSpacing="sm" highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        {["Campaign", isMeta ? "Ad set / term" : "Keyword", "Ad ID", "Original orders", "Original revenue", "Cross-sales", "Cross-sale revenue", "Combined revenue"].map(label =>
                          <Table.Th key={label}>{label}</Table.Th>)}
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {row.details.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((item, index) => (
                        <Table.Tr key={index}>
                          <Table.Td>{item.campaign || "—"}</Table.Td>
                          <Table.Td>{item.keyword || "—"}</Table.Td>
                          <Table.Td>{item.adId || "—"}</Table.Td>
                          <Table.Td>{whole.format(item.originalOrders)}</Table.Td>
                          <Table.Td>{money(item.directRevenue)}</Table.Td>
                          <Table.Td>{whole.format(item.crossSellOrders)}</Table.Td>
                          <Table.Td>{money(item.crossSellRevenue)}</Table.Td>
                          <Table.Td>{money(item.combinedRevenue)}</Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
                {pages > 1 && <Pagination size="sm" mt="md" total={pages} value={currentPage} onChange={setPage} />}
              </Accordion.Panel>
            </Accordion.Item>
          </Accordion>
        ) : null}
        <Stack gap={6}>
          <Text c="dimmed" size="sm">
            Dates (UTC) and product filters select the original paid booking lines. Linked orders include later purchases
            across activities. Initial orders can include repeat customers. This view overlaps the direct reports.
            Do not add them together.
          </Text>
          {row.source === "Google Ads" && (
            <Text c="dimmed" size="sm">
              Google Ads spend covers mapped campaigns when you filter by product or type, and all configured accounts
              without these filters. ROAS requires a matching currency and known, positive spend.
            </Text>
          )}
        </Stack>
      </Stack>
    </Paper>
  );
}
