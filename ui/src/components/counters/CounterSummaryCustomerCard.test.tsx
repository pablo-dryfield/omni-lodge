import {render,screen} from '@testing-library/react';
import CounterSummaryCustomerCard from './CounterSummaryCustomerCard';
const assignment={bookingId:7,routeKey:'aura',routeName:'Aura',guests:3,departure:'19:30',colour:{name:'Pink',hex:'#FF4FA3'},revision:2};

test('summary drill-down cards show the saved wristband colour and venue without repeating departure/guest details',()=>{
  render(<CounterSummaryCustomerCard assignment={assignment}><span>Synthetic Guest</span></CounterSummaryCustomerCard>);
  expect(screen.getByText('Synthetic Guest')).toBeInTheDocument();
  expect(screen.getByText('Pink wristband')).toBeInTheDocument();expect(screen.getByText('Aura')).toBeInTheDocument();
  expect(screen.getByRole('article')).toHaveStyle({backgroundColor:'rgba(255, 79, 163, 0.133)'});
  expect(screen.getByLabelText('Pink wristband colour')).toHaveStyle({backgroundColor:'#FF4FA3'});
  expect(screen.queryByText(/19:30|3 guests/)).not.toBeInTheDocument();
});

test('ordinary counters keep neutral summary cards when no saved wristband exists',()=>{
  render(<CounterSummaryCustomerCard><span>Synthetic Guest</span></CounterSummaryCustomerCard>);
  expect(screen.getByText('Synthetic Guest')).toBeInTheDocument();expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
