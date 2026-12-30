import { render, screen } from '@testing-library/react';
import EventCapacitySummary, { type EventCapacityRoute } from './EventCapacitySummary';

const routes: EventCapacityRoute[] = [
  {key:'coco',name:'Coco',capacity:150,reserved:158,capacityScope:'departure',pools:[{departure:'17:00',reserved:150},{departure:'19:30',reserved:8}]},
  {key:'aura',name:'Aura',capacity:null,reserved:0,capacityScope:'departure',pools:[{departure:'17:00',reserved:0},{departure:'19:30',reserved:0}]},
];
test('departure counters show only venue capacity chips for their own group, without time or guest-total chips',()=>{
  render(<EventCapacitySummary routes={routes} departure="19:30"/>);
  expect(screen.getByText('Coco · 8 / 150 reserved')).toBeInTheDocument();
  expect(screen.getByText('Aura · 0 reserved')).toBeInTheDocument();
  expect(screen.queryByText(/17:00|19:30|guests/)).not.toBeInTheDocument();
});
test('a legacy daily counter displays independent pools rather than comparing their sum with a single capacity',()=>{
  render(<EventCapacitySummary routes={routes} departure={null}/>);
  expect(screen.getByText('Coco · 17:00 · 150 / 150 reserved')).toBeInTheDocument();
  expect(screen.getByText('Coco · 19:30 · 8 / 150 reserved')).toBeInTheDocument();
  expect(screen.queryByText(/158 \/ 150/)).not.toBeInTheDocument();
});
test('existing shared-capacity rules keep one event-wide capacity count across counters',()=>{
  render(<EventCapacitySummary routes={[{key:'coco',name:'Coco',capacity:150,reserved:145}]} departure="19:30"/>);
  expect(screen.getByText('Coco · 145 / 150 reserved')).toBeInTheDocument();
});
