import { fireEvent,render,screen,waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import StaffInvitations from './StaffInvitations';
import {staffInvitesApi} from '../../api/staffInvitations';
jest.mock('../../api/staffInvitations',()=>({staffInvitesApi:{read:jest.fn(),save:jest.fn(),submitTemplate:jest.fn()}}));
jest.mock('../../api/messageCenter',()=>({messageError:(e:Error)=>e.message}));
const settings={enabled:false,startDate:'2026-12-14',daysAfterArrival:1,sendTime:'12:00',timeZone:'Europe/Warsaw',staffTypes:['volunteer','long_term'],templateId:null,
  groups:[{id:'promotion',name:'KTK Promotion',url:'https://chat.whatsapp.com/ExampleStaffGroup'},{id:'general',name:'KTK General Chat',url:'https://chat.whatsapp.com/ExampleGeneralGroup'}]};
beforeEach(()=>{
  jest.clearAllMocks();window.matchMedia=jest.fn().mockImplementation(()=>({matches:false,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn()}));
  global.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};HTMLElement.prototype.scrollIntoView=jest.fn();
  (staffInvitesApi.read as jest.Mock).mockResolvedValue({canConfigure:true,settings,history:[],hasMore:false});
  (staffInvitesApi.save as jest.Mock).mockResolvedValue({settings});
});
const show=()=>render(<MantineProvider><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><StaffInvitations onConversation={jest.fn()}/></QueryClientProvider></MantineProvider>);
it('previews the staff-only message and saves the configurable next-day noon schedule without sending',async()=>{
  show();fireEvent.click(await screen.findByRole('button',{name:'Configure'}));
  expect(screen.getByLabelText('Send at')).toHaveValue('12:00');
  expect(screen.getByLabelText('Group 1 name')).toHaveValue('KTK Promotion');
  expect(screen.getByText(/Welcome to KTK!/)).toHaveTextContent('KTK General Chat');
  expect(screen.getByRole('button',{name:'Submit template to Meta'})).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Confirm password to submit template'),{target:{value:'synthetic-confirmation'}});
  expect(screen.getByRole('button',{name:'Submit template to Meta'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button',{name:'Save'}));await waitFor(()=>expect(staffInvitesApi.save).toHaveBeenCalledWith(settings));
  expect(staffInvitesApi.submitTemplate).not.toHaveBeenCalled();
});
it('hides staff-only configuration from other roles',async()=>{
  (staffInvitesApi.read as jest.Mock).mockResolvedValue({canConfigure:false});const {container}=show();
  await waitFor(()=>expect(staffInvitesApi.read).toHaveBeenCalled());expect(container).not.toHaveTextContent('KTK Promotion');
});
