import { useState } from 'react';
import { isAxiosError } from 'axios';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, MenuItem, Stack, TextField, Tooltip } from '@mui/material';
import PaletteOutlined from '@mui/icons-material/PaletteOutlined';
import axios from '../../utils/axiosInstance';
import type { WristbandAssignment } from '../../hooks/useCounterEventRouting';
import type { EventCapacityRoute } from './EventCapacitySummary';

type Props = { counterId: number; bookingId: number; customerName: string; guests: number; departure: string | null; attended: number; assignment: WristbandAssignment; needsReview?: boolean; routes: EventCapacityRoute[]; fixedRoute?: string; canManage: boolean; onChanged: () => Promise<unknown> };
export default function ReassignWristband(props: Props) {
  const [open,setOpen]=useState(false),[routeKey,setRouteKey]=useState(props.assignment.routeKey),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState<string|null>(null);
  const [review,setReview]=useState({revision:props.assignment.revision,guests:props.guests,departure:props.departure,routeKey:props.assignment.routeKey});
  const options=props.routes.filter(route=>(!props.fixedRoute||route.key===props.fixedRoute)&&props.departure&&route.colours?.[props.departure]);
  if(!props.canManage||!props.departure||(options.length<2&&!props.needsReview))return null;
  const canChange=props.attended===0;
  const stale=props.assignment.revision!==review.revision||props.guests!==review.guests||props.departure!==review.departure;
  const available=(route:EventCapacityRoute)=>{
    const reserved=route.capacityScope==='departure'?route.pools?.find(pool=>pool.departure===props.departure)?.reserved??0:route.reserved;
    return route.capacity===null||reserved-(route.key===props.assignment.routeKey&&props.assignment.departure===props.departure?props.assignment.guests:0)+props.guests<=route.capacity;
  };
  async function save(){
    if(!canChange||stale||!confirmed||reason.trim().length<5)return;
    setSaving(true);setError(null);
    try{
      await axios.post(`/counters/${props.counterId}/event-routing/${props.bookingId}`,{routeKey,expectedRevision:review.revision,expectedGuests:review.guests,expectedDeparture:review.departure,reason:reason.trim(),confirmedNoWristbandsIssued:true});
      await props.onChanged();setOpen(false);
    }catch(cause){setError(isAxiosError(cause)?String(cause.response?.data?.message??cause.message):'Could not reassign the wristband. Refresh the booking and try again.');}
    finally{setSaving(false);}
  }
  return <>
    <Tooltip title={canChange?'Reassign Colour':'Reset check-in and collect the existing wristbands before reassigning'}><span><IconButton size="small" aria-label={`Reassign colour for ${props.customerName}`} disabled={!canChange} onClick={()=>{setReview({revision:props.assignment.revision,guests:props.guests,departure:props.departure,routeKey:props.assignment.routeKey});setRouteKey(options.some(option=>option.key===props.assignment.routeKey)?props.assignment.routeKey:options[0].key);setReason('');setConfirmed(false);setError(null);setOpen(true);}}><PaletteOutlined/></IconButton></span></Tooltip>
    <Dialog open={open} onClose={()=>!saving&&setOpen(false)} maxWidth="xs" fullWidth>
      <DialogTitle textAlign="center">Reassign Colour</DialogTitle>
      <DialogContent><Stack spacing={2} sx={{pt:1}}>
        <Box textAlign="center" fontWeight={700}>{props.customerName}</Box>
        {error&&<Alert severity="error">{error}</Alert>}
        {stale&&<Alert severity="warning">This booking changed. Close this dialog and review its current wristband before reassigning.</Alert>}
        <TextField select label="Wristband Colour & Venue" value={routeKey} onChange={event=>setRouteKey(event.target.value)} disabled={saving}>
          {options.map(route=><MenuItem key={route.key} value={route.key} disabled={!available(route)} sx={{justifyContent:'center'}}><Box component="span" sx={{width:18,height:18,borderRadius:'50%',border:'1px solid',mr:1,backgroundColor:route.colours![props.departure!].hex}}/>{route.colours![props.departure!].name} · {route.name}{!available(route)?' — Not enough capacity':''}</MenuItem>)}
        </TextField>
        <TextField label="Reason" value={reason} onChange={event=>setReason(event.target.value)} multiline minRows={2} inputProps={{maxLength:500}} disabled={saving}/>
        <FormControlLabel control={<Checkbox checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} disabled={saving}/>} label="No previous wristbands remain with these guests"/>
      </Stack></DialogContent>
      <DialogActions sx={{justifyContent:'center',pb:2}}><Button onClick={()=>setOpen(false)} disabled={saving}>Cancel</Button><Button variant="contained" onClick={()=>void save()} disabled={saving||stale||!confirmed||reason.trim().length<5||(!props.needsReview&&routeKey===review.routeKey)}>Save Colour</Button></DialogActions>
    </Dialog>
  </>;
}
