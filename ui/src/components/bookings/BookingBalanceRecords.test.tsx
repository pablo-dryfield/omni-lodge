import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import BookingBalanceRecords from './BookingBalanceRecords';
import { bookingBalanceApi } from '../../api/bookingBalance';
import axios from '../../utils/axiosInstance';
jest.mock('../../api/bookingBalance',()=>({bookingBalanceApi:{history:jest.fn()}}));
jest.mock('../../utils/axiosInstance',()=>({__esModule:true,default:{get:jest.fn(),post:jest.fn()}}));
const receipt={id:'receipt',kind:'linked_booking',status:'paid',amount:90,fee:0,total:90,currency:'PLN',guestQuantity:1,
  checkoutUrl:null,paidAt:null,linkedBookingId:205,error:null,receipt:{brand:'visa',last4:'4242',paymentIntentId:'pi_Test',refundedAmount:0}};
beforeEach(()=>{
  jest.clearAllMocks();(axios.get as jest.Mock).mockResolvedValue({data:[]});
  Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn()}))});
});
const show=(history=true)=>render(<MantineProvider><BookingBalanceRecords bookingId={88} platform="xperiencepoland" showHistory={history} canMerge onMerged={jest.fn()}/></MantineProvider>);
it('keeps the recorded supplier deposit separate from the verified balance receipt',async()=>{
  (bookingBalanceApi.history as jest.Mock).mockResolvedValue({collections:[receipt],paymentSummary:{externalDeposit:30,receivedHere:90,recordedCustomerPayments:120}});
  show();expect(await screen.findByText('Recorded customer payments: PLN 120.00')).toBeInTheDocument();
  expect(screen.getByText('Received here, after refunds: PLN 90.00')).toBeInTheDocument();
  expect(screen.getByText('Supplier deposit recorded: PLN 30.00')).toBeInTheDocument();
  expect(screen.getByText('Source booking #205')).toBeInTheDocument();
});
it('does not invent a supplier payment when the resale email has no explicit amount',async()=>{
  (bookingBalanceApi.history as jest.Mock).mockResolvedValue({collections:[receipt],paymentSummary:{externalDeposit:null,receivedHere:90,recordedCustomerPayments:null}});
  show();await screen.findByText('Booking balance receipts');
  expect(screen.queryByText(/Supplier deposit recorded/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Recorded customer payments/)).not.toBeInTheDocument();
});
it('blocks merge confirmation if the replacement payment cannot be verified',async()=>{
  (axios.post as jest.Mock).mockRejectedValue({response:{data:{message:'The verified payment does not equal the outstanding balance.'}}});
  show(false);fireEvent.click(screen.getByRole('button',{name:'Merge replacement booking'}));
  fireEvent.change(await screen.findByLabelText('Replacement storefront booking ID'),{target:{value:'205'}});
  fireEvent.click(screen.getByRole('button',{name:'Preview merge'}));
  expect(await screen.findByText('The verified payment does not equal the outstanding balance.')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Confirm merge'})).not.toBeInTheDocument();
  expect(axios.post).toHaveBeenCalledTimes(1);
});
