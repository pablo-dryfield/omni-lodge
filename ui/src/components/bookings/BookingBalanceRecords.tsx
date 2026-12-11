import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, Loader, Modal, NumberInput, Paper, Stack, Text, Textarea } from '@mantine/core';
import { IconArrowsJoin, IconReceipt } from '@tabler/icons-react';
import axios from '../../utils/axiosInstance';
import { bookingBalanceApi, type BalanceReceipt } from '../../api/bookingBalance';

type Merge = { source_booking_id: string; primary_booking_id: string; reason: string; created_at: string };
type Preview = { fingerprint: string; matchedBy: string; resultingGuests: number; resultingAttended: number;
  externalDeposit?: number|null; recordedCustomerPayments?: number|null;
  resultingChannel: string; collectedBalance: number; bookingTotal: number;
  primary: {id:number; name:string; reference:string}; source: {id:number; name:string; reference:string};
  receipt: { amount:number; brand:string|null; last4:string|null; paymentIntentId:string } };
const errorText = (e: unknown) => (e as {response?:{data?:{message?:string}}}).response?.data?.message ?? 'Could not load booking payments. Try again.';
const money = (n: number) => `PLN ${n.toFixed(2)}`;

export default function BookingBalanceRecords({ bookingId, platform, showHistory, canMerge, onMerged }:
  { bookingId:number; platform:string; showHistory:boolean; canMerge:boolean; onMerged:()=>void }) {
  const [receipts,setReceipts] = useState<BalanceReceipt[]>([]), [merges,setMerges] = useState<Merge[]>([]);
  const [summary,setSummary] = useState<{externalDeposit:number|null;receivedHere:number;recordedCustomerPayments:number|null}|null>(null);
  const [opened,setOpened] = useState(false), [source,setSource] = useState<number|string>(''), [reason,setReason] = useState('');
  const [identity,setIdentity] = useState(false), [preview,setPreview] = useState<Preview|null>(null);
  const [error,setError] = useState<string|null>(null), [busy,setBusy] = useState(false), [historyError,setHistoryError]=useState<string|null>(null);
  const eligible = platform === 'xperiencepoland' || platform === 'omnilodge';
  useEffect(() => {
    let active=true;
    if (!eligible || !showHistory) return;
    void Promise.all([bookingBalanceApi.history(bookingId),axios.get<Merge[]>(`/bookings/${bookingId}/merge/history`)])
      .then(([payments, history])=>{if(active){setReceipts(payments.collections);setSummary(payments.paymentSummary??null);setMerges(history.data);setHistoryError(null);}})
      .catch(e=>{if(active)setHistoryError(errorText(e));});
    return ()=>{active=false;};
  },[bookingId,eligible,showHistory]);
  const inspect=async()=>{
    setBusy(true);setError(null);setPreview(null);
    try {setPreview((await axios.post<Preview>(`/bookings/${bookingId}/merge/preview`,{sourceBookingId:Number(source)})).data);}
    catch(e){setError(errorText(e));}finally{setBusy(false);}
  };
  const apply=async()=>{
    if(!preview)return;
    setBusy(true);setError(null);
    try {await axios.post(`/bookings/${bookingId}/merge`,{sourceBookingId:Number(source),fingerprint:preview.fingerprint,reason,identityConfirmed:identity});
      setOpened(false);setPreview(null);onMerged();}
    catch(e){setError(errorText(e));setPreview(null);}finally{setBusy(false);}
  };
  return <>
    {canMerge && platform==='xperiencepoland' && <Group justify="center" p="xs"><Button variant="light" leftSection={<IconArrowsJoin size={16}/>}
      onClick={()=>{setOpened(true);setError(null);setPreview(null);}}>Merge replacement booking</Button></Group>}
    {showHistory && eligible && <Stack gap="sm" mb="md">
      {historyError && <Alert color="red">{historyError}</Alert>}
      {merges.map(m=><Alert key={m.source_booking_id} color="blue" title="Merged booking">
        Booking #{m.source_booking_id} belongs to primary booking #{m.primary_booking_id}. {m.reason}
      </Alert>)}
      {receipts.length>0 && <Text fw={700} ta="center">Booking balance receipts</Text>}
      {summary?.externalDeposit != null && <Paper withBorder p="sm" radius="md" ta="center">
        <Text size="sm">Supplier deposit recorded: {money(summary.externalDeposit)}</Text>
        <Text size="sm">Received here, after refunds: {money(summary.receivedHere)}</Text>
        <Text fw={700}>Recorded customer payments: {money(summary.recordedCustomerPayments!)}</Text>
      </Paper>}
      {receipts.map(r=><Paper withBorder radius="md" p="md" key={r.id}>
        <Group justify="center"><IconReceipt size={18}/><Text fw={700}>{money(r.total)}</Text><Badge color={r.status==='paid'?'teal':r.status==='refunded'?'red':'orange'}>{r.status}</Badge></Group>
        <Text ta="center" size="sm">{r.kind==='cash'?'Cash':r.kind==='linked_booking'?'Replacement booking payment':'Card'} · {r.guestQuantity} {r.guestQuantity===1?'guest':'guests'}</Text>
        {r.fee>0 && <Text ta="center" size="sm">Balance {money(r.amount)} · Card fee {money(r.fee)}</Text>}
        {r.receipt?.last4 && <Text ta="center" size="sm">{r.receipt.brand} •••• {r.receipt.last4}</Text>}
        {r.receipt?.refundedAmount ? <Text ta="center" c="red">Refunded: {money(r.receipt.refundedAmount)}</Text>:null}
        {r.linkedBookingId && <Text ta="center" size="sm">Source booking #{r.linkedBookingId}</Text>}
        {r.receipt?.paymentIntentId && <Text ta="center" size="xs" style={{overflowWrap:'anywhere'}}>{r.receipt.paymentIntentId}</Text>}
        {r.paidAt && <Text ta="center" size="xs" c="dimmed">{new Date(r.paidAt).toLocaleString()}</Text>}
        {r.error && <Alert color="orange" mt="sm">{r.error}</Alert>}
      </Paper>)}
    </Stack>}
    <Modal opened={opened} onClose={()=>{if(!busy)setOpened(false);}} title="Merge replacement booking" centered size="lg" zIndex={450}>
      <Stack ta="center">
        <NumberInput label="Replacement storefront booking ID" min={1} allowDecimal={false} value={source} disabled={busy}
          onChange={v=>{setSource(v);setPreview(null);setIdentity(false);}} styles={{input:{textAlign:'center'},label:{width:'100%'}}}/>
        {error && <Alert color="red">{error}</Alert>}
        {!preview ? <Button disabled={!Number(source)||busy} onClick={()=>void inspect()} loading={busy}>Preview merge</Button>:<>
          <Paper withBorder p="md" radius="md"><Text fw={700}>{preview.primary.name} · {preview.primary.reference}</Text>
            <Text size="sm">Replacement #{preview.source.id} · {preview.source.reference}</Text>
            <Group justify="center" mt="sm"><Badge>{preview.resultingGuests} {preview.resultingGuests===1?'guest':'guests'}</Badge><Badge color="teal">Paid</Badge><Badge color="gray">{preview.resultingChannel}</Badge></Group>
            <Text fw={700} mt="sm">Verified replacement payment: {money(preview.collectedBalance)}</Text>
            {preview.externalDeposit != null && <Text size="sm">Supplier deposit recorded: {money(preview.externalDeposit)} · Recorded customer payments: {money(preview.recordedCustomerPayments!)}</Text>}
            <Text size="sm">Booking total: {money(preview.bookingTotal)} · {preview.resultingAttended} checked in</Text>
            <Text size="sm">The original channel and guest count are kept. Both payment records and their history remain available.</Text>
          </Paper>
          {preview.matchedBy==='name' && <Checkbox label="I verified that both bookings belong to the same customer" checked={identity} onChange={e=>setIdentity(e.currentTarget.checked)}/>}
          <Textarea label="Reason for merge" required value={reason} onChange={e=>setReason(e.currentTarget.value)} maxLength={2000}/>
          <Button leftSection={<IconArrowsJoin size={18}/>} loading={busy} color="orange" disabled={reason.trim().length<3||(preview.matchedBy==='name'&&!identity)} onClick={()=>void apply()}>Confirm merge</Button>
        </>}
        {busy&&!preview && <Loader size="sm" mx="auto"/>}
      </Stack>
    </Modal>
  </>;
}
