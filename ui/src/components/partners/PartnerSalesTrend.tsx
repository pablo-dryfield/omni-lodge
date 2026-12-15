import { Card, Paper, Stack, Text, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { CartesianGrid, ComposedChart, LabelList, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import dayjs from 'dayjs';
import type { PartnerSalesReport } from '../../api/partnerReports';

export default function PartnerSalesTrend({ data, currencies }: { data: PartnerSalesReport['dailySeries']; currencies: PartnerSalesReport['summary']['currencies'] }) {
  const compact = useMediaQuery('(max-width: 64em)');
  const codes = Object.keys(currencies), currency = codes[0] || 'PLN';
  const maximum = Math.max(0, ...data.map(point => Number(point.commission) || 0));
  const formatMoney = (value: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value);
  const formatTick = (value: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const axisWidth = Math.min(60, Math.max(32, formatTick(maximum).length * 7 + 10));
  return <Card withBorder radius="lg" p={{ base: 'xs', sm: 'md' }}><Stack gap="sm">
    <Title order={3} ta="center">Sales Trend</Title>
    <Text size="sm" c="dimmed" ta="center">Commission{codes.length === 1 ? ` (${currency})` : ''}</Text>
    {!data.length ? <Text ta="center" c="dimmed" py="xl">No Bookings Found</Text> : codes.length > 1 ? <Text ta="center" c="dimmed" py="xl">Select a currency in Filters to view commission.</Text> : <div style={{ width: '100%', minWidth: 0, height: compact ? 260 : 340 }}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}><ComposedChart data={data} margin={{ top: 24, right: axisWidth, left: 0, bottom: 0 }} accessibilityLayer>
        <CartesianGrid strokeDasharray="3 3" vertical={false}/>
        <XAxis dataKey="date" tick={{ fontSize: 12 }} tickFormatter={value => dayjs(value).format('D MMM')} minTickGap={24} interval="preserveStartEnd"/>
        <YAxis width={axisWidth} tick={{ fontSize: 12 }} tickFormatter={value => formatTick(Number(value))} tickCount={5}/>
        <Tooltip content={({ active, payload, label }) => {
          if (!active || !payload?.length) return null;
          const point = payload[0]?.payload as PartnerSalesReport['dailySeries'][number];
          return <Paper withBorder p="sm" radius="md" shadow="sm"><Stack gap={4}>
            <Text size="sm" fw={700} ta="center">{dayjs(String(label)).format('D MMM YYYY')}</Text>
            <Text size="sm">Commission: <Text span fw={700}>{formatMoney(Number(point.commission || 0))}</Text></Text>
            <Text size="sm">Guests: <Text span fw={700}>{point.peopleCount}</Text></Text>
            <Text size="sm">Bookings: <Text span fw={700}>{point.bookingCount}</Text></Text>
          </Stack></Paper>;
        }}/>
        <Line dataKey="commission" type="monotone" stroke="#2f9e44" strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} isAnimationActive={false}>
          {data.length === 1 && <LabelList dataKey="commission" position="top" fill="#2f9e44" fontSize={12} formatter={(value: unknown) => formatMoney(Number(value))}/>}
        </Line>
      </ComposedChart></ResponsiveContainer>
    </div>}
  </Stack></Card>;
}
