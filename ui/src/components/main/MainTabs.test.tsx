import {render,screen} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {baseNavigationPages} from '../../reducers/navigationReducer';
import MainTabs from './MainTabs';

const mockState={
  navigation:{currentPage:'Message Center'},
  accessControl:{loaded:true,pages:baseNavigationPages.map(page=>page.slug),modules:{},productTypeIds:[]},
  session:{user:'Test owner',loggedUserId:1,roleSlug:'owner',notificationInboxPollingEnabled:false,hasStoredProfilePhoto:false},
};
jest.mock('../../store/hooks',()=>({useAppSelector:(selector:(state:typeof mockState)=>unknown)=>selector(mockState),useAppDispatch:()=>jest.fn()}));
jest.mock('../../api/notifications',()=>({fetchInboxNotifications:jest.fn(),markInboxNotificationsRead:jest.fn()}));
beforeEach(()=>{
  Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn()}))});
  Object.defineProperty(global,'ResizeObserver',{writable:true,value:jest.fn().mockImplementation(()=>({observe:jest.fn(),unobserve:jest.fn(),disconnect:jest.fn()}))});
});
function show(path:string){return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><MantineProvider><MainTabs/></MantineProvider></MemoryRouter></QueryClientProvider>);}

it('keeps every navigation tab unselected on the homepage even with stale navigation state',()=>{
  show('/');expect(screen.getAllByRole('tab').every(tab=>tab.getAttribute('aria-selected')==='false')).toBe(true);
});
it('highlights Message Center on its own nested routes',()=>{
  show('/message-center/templates');expect(screen.getByRole('tab',{name:'Message Center'})).toHaveAttribute('aria-selected','true');
});
it('does not highlight a similarly named but unrelated route',()=>{
  show('/message-center-other');expect(screen.getAllByRole('tab').every(tab=>tab.getAttribute('aria-selected')==='false')).toBe(true);
});
