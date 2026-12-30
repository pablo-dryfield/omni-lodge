import {render,screen,fireEvent} from '@testing-library/react';
import WristbandNotice from './WristbandNotice';
test('the checked-in booking colour stays visible until staff dismiss the notice',()=>{
  const close=jest.fn();render(<WristbandNotice value={{customerName:'Synthetic Guest',assignment:{bookingId:7,routeKey:'coco',routeName:'Coco',guests:3,departure:'19:30',colour:{name:'Yellow',hex:'#FFEB00'},revision:1}}} onClose={close}/>);
  expect(screen.getByRole('dialog')).toBeInTheDocument();expect(screen.getByText('Synthetic Guest')).toBeVisible();expect(screen.getByText('Yellow wristband')).toBeVisible();expect(screen.getByText(/ask the guide/)).toBeVisible();expect(close).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Got It'}));expect(close).toHaveBeenCalledTimes(1);
});
