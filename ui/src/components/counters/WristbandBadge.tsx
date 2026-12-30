import { Box, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import type { WristbandAssignment } from '../../hooks/useCounterEventRouting';
export default function WristbandBadge({assignment,needsReview=false,action}:{assignment:WristbandAssignment|null;needsReview?:boolean;action?:ReactNode}){
  if(!assignment)return <Typography variant="caption" textAlign="center" color="text.secondary">Wristband not assigned</Typography>;
  return <Stack role="status" direction="row" spacing={1.25} alignItems="center" justifyContent="center" sx={{border:'2px solid',borderColor:needsReview?'warning.main':'divider',borderRadius:1.5,p:1,width:'100%'}}>
    <Box aria-label={`${assignment.colour.name} wristband colour`} sx={{width:36,height:36,borderRadius:'50%',backgroundColor:assignment.colour.hex,border:'2px solid',borderColor:'text.primary',boxShadow:'inset 0 0 0 2px rgba(255,255,255,.55)',flexShrink:0}} />
    <Stack alignItems="center" spacing={0.25}>
      <Typography fontWeight={800}>{assignment.colour.name} wristband</Typography>
      <Typography variant="caption">{assignment.routeName}</Typography>
      {needsReview&&<Typography variant="caption" color="warning.main" fontWeight={700}>Booking changed — verify before check-in</Typography>}
    </Stack>
    {action}
  </Stack>;
}
