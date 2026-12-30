import {Stack} from '@mui/material';
import type {ReactNode} from 'react';
import type {WristbandAssignment} from '../../hooks/useCounterEventRouting';
import WristbandBadge from './WristbandBadge';

export default function CounterSummaryCustomerCard({assignment,children}:{assignment?:WristbandAssignment;children:ReactNode}){
  const hasColour=assignment&&/^#[0-9a-f]{6}$/i.test(assignment.colour.hex);
  return <Stack component="article" spacing={0.75} sx={{border:'1px solid',borderColor:'divider',borderRadius:1,p:1.25,...(hasColour?{borderColor:assignment.colour.hex,backgroundColor:`${assignment.colour.hex}22`}:{})}}>
    {children}
    {hasColour&&<WristbandBadge assignment={assignment}/>}
  </Stack>;
}
