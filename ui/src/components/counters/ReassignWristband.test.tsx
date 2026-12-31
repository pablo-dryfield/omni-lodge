import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ReassignWristband from './ReassignWristband';
import axios from '../../utils/axiosInstance';
import type { EventCapacityRoute } from './EventCapacitySummary';
jest.mock('../../utils/axiosInstance',()=>({__esModule:true,default:{post:jest.fn()}}));
const routes:EventCapacityRoute[]=[{key:'coco',name:'Coco',capacity:150,reserved:150,colours:{'19:30':{name:'Yellow',hex:'#FFEB00'}}},{key:'aura',name:'Aura',capacity:null,reserved:20,colours:{'19:30':{name:'Pink',hex:'#FF4FA3'}}}];
const props={counterId:1,bookingId:7,customerName:'Synthetic Guest',guests:3,departure:'19:30',attended:0,assignment:{bookingId:7,routeKey:'coco',routeName:'Coco',guests:3,departure:'19:30',colour:{name:'Yellow',hex:'#FFEB00'},revision:2},routes,canManage:true,onChanged:jest.fn(async()=>{})};
beforeEach(()=>jest.clearAllMocks());

test('only an explicit manager action opens reassignment; saving binds the reviewed revision and whole booking',async()=>{
  (axios.post as jest.Mock).mockResolvedValue({data:{}});render(<ReassignWristband {...props}/>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(axios.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Reassign colour for Synthetic Guest'}));
  fireEvent.mouseDown(screen.getByRole('combobox',{name:'Wristband Colour & Venue'}));
  fireEvent.click(await screen.findByRole('option',{name:'Pink · Aura'}));
  fireEvent.change(screen.getByLabelText('Reason'),{target:{value:'Collect old bands and move the whole booking'}});
  expect(screen.getByRole('button',{name:'Save Colour'})).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:'No previous wristbands remain with these guests'}));
  fireEvent.click(screen.getByRole('button',{name:'Save Colour'}));
  await waitFor(()=>expect(props.onChanged).toHaveBeenCalledTimes(1));
  expect(axios.post).toHaveBeenCalledWith('/counters/1/event-routing/7',{routeKey:'aura',expectedRevision:2,expectedGuests:3,expectedDeparture:'19:30',reason:'Collect old bands and move the whole booking',confirmedNoWristbandsIssued:true});
});
test('permission and recorded attendance prevent unsafe reassignment',()=>{
  const {rerender}=render(<ReassignWristband {...props} canManage={false}/>);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  rerender(<ReassignWristband {...props} attended={1}/>);
  expect(screen.getByRole('button',{name:'Reassign colour for Synthetic Guest'})).toBeDisabled();
});
test('a concurrent colour change does not silently replace the revision the manager reviewed',()=>{
  const {rerender}=render(<ReassignWristband {...props}/>);
  fireEvent.click(screen.getByRole('button',{name:'Reassign colour for Synthetic Guest'}));
  rerender(<ReassignWristband {...props} assignment={{...props.assignment,revision:3}}/>);
  expect(screen.getByText(/This booking changed/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Save Colour'})).toBeDisabled();
  expect(axios.post).not.toHaveBeenCalled();
});
