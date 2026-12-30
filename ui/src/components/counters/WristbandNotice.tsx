import {Button,Dialog,DialogActions,DialogContent,DialogTitle,Stack,Typography} from '@mui/material';
import type {WristbandAssignment} from '../../hooks/useCounterEventRouting';
import WristbandBadge from './WristbandBadge';
export type WristbandNoticeValue={assignment:WristbandAssignment;customerName:string};
export default function WristbandNotice({value,onClose}:{value:WristbandNoticeValue|null;onClose:()=>void}){
  return <Dialog open={value!==null} onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="wristband-notice-title">
    <DialogTitle id="wristband-notice-title" textAlign="center">Wristband Colour</DialogTitle>
    <DialogContent><Stack alignItems="center" spacing={2}>
      {value&&<><Typography textAlign="center" fontWeight={700}>{value.customerName||`Booking #${value.assignment.bookingId}`}</Typography><WristbandBadge assignment={value.assignment}/></>}
      <Typography textAlign="center">Tell the guest to ask the guide for this wristband colour.</Typography>
    </Stack></DialogContent>
    <DialogActions sx={{justifyContent:'center',pb:2}}><Button variant="contained" onClick={onClose}>Got It</Button></DialogActions>
  </Dialog>;
}
