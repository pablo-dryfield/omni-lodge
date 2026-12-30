import { render, screen } from '@testing-library/react';
import WristbandBadge from './WristbandBadge';
test('staff can identify the route by a visible colour and text without relying on colour alone',()=>{
  render(<WristbandBadge assignment={{bookingId:1,routeKey:'coco',routeName:'Coco',guests:5,departure:'19:30',colour:{name:'Green',hex:'#00FF00'},revision:1}} needsReview />);
  expect(screen.getByText('Green wristband')).toBeInTheDocument();
  expect(screen.getByText('Coco')).toBeInTheDocument();
  expect(screen.queryByText(/19:30|5 guests/)).not.toBeInTheDocument();
  expect(screen.getByLabelText('Green wristband colour')).toHaveStyle({backgroundColor:'#00FF00'});
  expect(screen.getByText(/Booking changed/)).toBeInTheDocument();
});
