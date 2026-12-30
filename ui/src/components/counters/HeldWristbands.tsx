import {useState} from 'react';
import {Alert,Button,Checkbox,Dialog,DialogActions,DialogContent,DialogTitle,FormControlLabel,Stack,TextField,Typography} from '@mui/material';
import {useQueryClient} from '@tanstack/react-query';
import {isAxiosError} from 'axios';
import axios from '../../utils/axiosInstance';
import type {WristbandAssignment} from '../../hooks/useCounterEventRouting';
import WristbandBadge from './WristbandBadge';
export default function HeldWristbands({counterId,reservations,canManage}:{counterId:number;reservations:WristbandAssignment[];canManage:boolean}){
  const [selected,setSelected]=useState<WristbandAssignment|null>(null),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),client=useQueryClient();
  if(!reservations.length)return null;
  const release=async()=>{if(!selected||!confirmed||reason.trim().length<5)return;setBusy(true);setError(null);try{await axios.delete(`/counters/${counterId}/event-routing/${selected.bookingId}`,{data:{expectedRevision:selected.revision,reason:reason.trim(),confirmedNoWristbandsIssued:true}});setSelected(null);await client.invalidateQueries({queryKey:['counter-event-routing']});}catch(e){setError(isAxiosError(e)?String(e.response?.data?.message??e.message):'Could not release these wristbands.');}finally{setBusy(false);}};
  return <>
    <Alert severity="warning" sx={{width:'100%','& .MuiAlert-message':{width:'100%',textAlign:'center'}}}><Stack spacing={1} alignItems="center">
      <Typography variant="body2">{reservations.length} previous reservations still hold wristband capacity.</Typography>
      {canManage&&reservations.map(r=><Button key={r.bookingId} size="small" variant="outlined" onClick={()=>{setSelected(r);setReason('');setConfirmed(false);setError(null);}}>Review Booking #{r.bookingId} · {r.routeName}</Button>)}
    </Stack></Alert>
    <Dialog open={selected!==null} onClose={()=>{if(!busy)setSelected(null);}} maxWidth="xs" fullWidth>
      <DialogTitle textAlign="center">Release Reserved Wristbands</DialogTitle>
      <DialogContent><Stack spacing={2} alignItems="center">
        {selected&&<><Typography>Booking #{selected.bookingId}</Typography><WristbandBadge assignment={selected}/></>}
        <Typography variant="body2" textAlign="center">Release this capacity only after confirming that no wristbands were issued or that every wristband has been collected.</Typography>
        <TextField fullWidth label="Reason" value={reason} onChange={e=>setReason(e.target.value)} inputProps={{maxLength:500}} disabled={busy}/>
        <FormControlLabel control={<Checkbox checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/>} label="No wristbands remain with these guests"/>
        {error&&<Alert severity="error">{error}</Alert>}
      </Stack></DialogContent>
      <DialogActions sx={{justifyContent:'center',pb:2}}><Button disabled={busy} onClick={()=>setSelected(null)}>Cancel</Button><Button color="error" variant="contained" disabled={busy||!confirmed||reason.trim().length<5} onClick={()=>void release()}>Release Wristbands</Button></DialogActions>
    </Dialog>
  </>;
}
