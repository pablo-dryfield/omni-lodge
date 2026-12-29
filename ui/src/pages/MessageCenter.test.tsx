import {whatsappApi} from '../api/whatsappMessages';
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { HTML_MARKER, parseDesign, serializeDesign, visualPreset } from "../components/messageCenter/emailDesign";
import MessageCenter, { safeEmailDocument } from "./MessageCenter";
import { messageApi } from "../api/messageCenter";
import { useModuleAccess } from "../hooks/useModuleAccess";
import { automationApi } from '../api/messageAutomations';
import userEvent from '@testing-library/user-event';
jest.mock('../components/messageCenter/MetaInboxView',()=>({__esModule:true,default:({channel}:{channel:string})=><div data-testid="meta-inbox">{channel} inbox</div>}));
jest.mock('../api/staffInvitations',()=>({staffInvitesApi:{read:jest.fn().mockResolvedValue({canConfigure:false})}}));
jest.mock('../api/whatsappMessages',()=>({whatsappApi:{preview:jest.fn(),upload:jest.fn(),markRead:jest.fn(),usage:jest.fn()},mediaPreviewUrl:(m:Record<string,unknown>)=>m.link??(m.id?'/api/message-center/whatsapp/meta-media/'+m.id:undefined)}));
jest.mock('../api/messageAutomations',()=>({automationApi:{fields:jest.fn(),emailVariables:jest.fn(),templateBookings:jest.fn(),previewDraft:jest.fn(),previewTemplate:jest.fn(),saveTemplate:jest.fn(),list:jest.fn(),templates:jest.fn(),save:jest.fn(),preview:jest.fn(),history:jest.fn()}}));
jest.mock("../api/messageCenter", () => ({
  messageApi: {
    options: jest.fn(),
    imports: jest.fn(),
    bookings: jest.fn(),
    importPreview: jest.fn(),
    openEmail: jest.fn(),
    list: jest.fn(),
    inbox: jest.fn(),
    detail: jest.fn(),
    read: jest.fn(),
    groups: jest.fn(),
    preview: jest.fn(),
    saveGroup: jest.fn(),
    campaigns: jest.fn(),
    campaign: jest.fn(),
    submit: jest.fn(),
    templates: jest.fn(),
  },
  messageError: (e: Error) => e.message || "Request failed",
}));
jest.mock("../hooks/useModuleAccess");
jest.mock("../components/messageCenter/EmailRichText",()=>({__esModule:true,default:({value,onChange,label}:{value:{content?:{content?:{text?:string}[]}[]};onChange:(value:unknown)=>void;label:string})=><textarea aria-label={label} value={value.content?.[0]?.content?.[0]?.text??""} onChange={e=>onChange({type:"doc",content:[{type:"paragraph",content:[{type:"text",text:e.currentTarget.value}]}]})}/> }));
jest.mock("../components/access/PageAccessGuard", () => ({
  PageAccessGuard: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
jest.mock("./BookingsPage", () => ({
  __esModule: true,
  default: ({ emailWorkspace }: { emailWorkspace: boolean }) => (
    <div>{emailWorkspace ? "Moved booking imports" : "Bookings"}</div>
  ),
}));
const api = messageApi as jest.Mocked<typeof messageApi>;
const c = {
  id: "00000000-0000-4000-8000-000000000001",
  channel: "email" as const,
  account: "primary",
  address: "guest@example.test",
  name: "Test guest",
  subject: "Booking question",
  bookingIds: [123],
  lastMessageAt: "2026-12-11T12:00:00Z",
  lastInboundAt: "2026-12-11T12:00:00Z",
  lastOutboundAt: null,
  optedInAt: null,
  optedOutAt: null,
  unread: true,
};
const options = {
  products: [{ id: 28, name: "Pub crawl", productTypeId: 1 }],
  productTypes: [{ id: 1, name: "Main product" }],
  addons: [{ id: 1, name: "Cocktails" }],
  platforms: ["viator"],
  mailboxes: ["primary"],
  whatsapp: {
    configured: true,
    accountDisconnected: false,
    status: "connected",
    lastWebhookAt: null,
    lastErrorCode: null,
  },
};
const show = (url = "/message-center?tab=email") =>
  render(
    <MantineProvider>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <MemoryRouter initialEntries={[url]}>
          <MessageCenter />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
afterEach(()=>jest.useRealTimers());
it.each(['messenger','instagram'])('keeps %s in its own inbox without email broadcasts or templates',async(channel)=>{
  show('/message-center?tab='+channel+'&view=broadcasts');
  expect(await screen.findByTestId('meta-inbox')).toHaveTextContent(channel+' inbox');
  expect(screen.queryByRole('button',{name:'Broadcast'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'New message'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Templates'})).not.toBeInTheDocument();
  expect(api.options).not.toHaveBeenCalled();expect(api.campaigns).not.toHaveBeenCalled();
});
beforeEach(() => {
  jest.clearAllMocks();
  (whatsappApi.usage as jest.Mock).mockResolvedValue({available:false,source:"unavailable",currency:null,error:"Meta pricing analytics permission is missing.",fetchedAt:null,points:[],local:[]});
  (whatsappApi.preview as jest.Mock).mockImplementation(async(message,bookingId)=>({message,text:"Preview",sample:!bookingId}));
  HTMLElement.prototype.scrollIntoView=jest.fn();
  (automationApi.fields as jest.Mock).mockResolvedValue({fields:[{key:'partySizeTotal',label:'Guests',kind:'number'},{key:'createdAt',label:'Created in OmniLodge at',kind:'datetime'},{key:'experienceStartAt',label:'Experience start',kind:'datetime'}],operators:{number:['gt','eq'],datetime:['gt','eq']}});
  (automationApi.list as jest.Mock).mockResolvedValue({rows:[],hasMore:false});
  (automationApi.templates as jest.Mock).mockResolvedValue([{id:1,name:'Group reminder',isActive:true}]);
  (automationApi.save as jest.Mock).mockResolvedValue({id:'new-rule',enabled:false});
  (useModuleAccess as jest.Mock).mockReturnValue({
    ready: true,
    canView: true,
    canCreate: true,
    canUpdate: true,
    canDelete: true,
  });
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: jest.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })),
  });
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  let nextUuid=90;
  Object.defineProperty(window, "crypto", {
    configurable: true,
    value: { randomUUID: () => `00000000-0000-4000-8000-${String(++nextUuid).padStart(12,"0")}` },
  });
  (automationApi.emailVariables as jest.Mock).mockResolvedValue([{key:'guestFirstName',label:'Customer first name',kind:'text'}]);
  (automationApi.templateBookings as jest.Mock).mockResolvedValue([]);
  (automationApi.previewTemplate as jest.Mock).mockResolvedValue({subject:'Preview subject',textBody:'Preview body',htmlBody:'<p>Preview body</p>',previewHash:'preview-hash',sample:true});
  (automationApi.previewDraft as jest.Mock).mockImplementation(async (draft)=>({subject:'Rendered subject',textBody:'Rendered body',htmlBody:'<p>Rendered body</p>',previewHash:'draft-hash',sample:!draft.bookingId}));
  (automationApi.saveTemplate as jest.Mock).mockResolvedValue({id:9});
  api.submit.mockResolvedValue({id:'sent-draft'} as never);
  api.options.mockResolvedValue(options);
  api.imports.mockResolvedValue({ rows: [], hasMore: false });
  api.bookings.mockResolvedValue({ rows: [], hasMore: false });
  api.inbox.mockResolvedValue({ rows: [c], nextCursor: null });
  api.list.mockResolvedValue({
    rows: [
      { ...c, channel: "whatsapp", account: "phone:generation", subject: null },
    ],
    hasMore: false,
  });
  api.read.mockResolvedValue({} as never);
  api.detail.mockResolvedValue({
    ...c,
    hasMore: false,
    messages: [
      {
        id: "m1",
        providerId: "abcdef",
        direction: "inbound",
        at: c.lastMessageAt,
        status: null,
        contextId: null,
        text: "Can we join?",
        html: "<p>Can we join?</p>",
      },
    ],
  });
  api.campaigns.mockResolvedValue({ rows: [], hasMore: false });
  api.campaign.mockResolvedValue({id:'sent-draft',name:'Test draft',status:'completed',recipients:[],payload:{subject:'Test',text:'Test'}} as never);
  api.groups.mockResolvedValue([]);
  api.templates.mockResolvedValue({ simple: [], managed: [] });
  api.preview.mockResolvedValue({
    bookingCount: 2,
    contactCount: 1,
    missingContact: 0,
    audienceHash: "snapshot",
    recipients: [
      {
        key: "one",
        address: c.address,
        name: c.name,
        bookingIds: [123, 124],
        productNames: ["Pub crawl"],
        guestCount: 4,
      },
    ],
  });
});

it('previews a dynamic group rule and saves it disabled without sending',async()=>{
  (automationApi.preview as jest.Mock).mockResolvedValue({bookingId:51,reference:'BR-AUTO',conditions:{matches:true,trace:{matches:true}},timing:{dueAt:'2026-12-11T12:00:00Z',ready:true,reason:null},error:null,preview:{subject:'Group reminder',textBody:'Hello Alex',htmlBody:null}});
  show('/message-center?tab=email&view=automations');
  fireEvent.click(await screen.findByRole('button',{name:'New rule'},{timeout:10000}));
  const nameInput=await screen.findByRole('textbox',{name:/Rule name/});
  fireEvent.change(nameInput,{target:{value:'Large groups'}});
  await waitFor(()=>expect(screen.getByRole('textbox',{name:/^Template/})).not.toBeDisabled());
  await userEvent.click(screen.getByRole('textbox',{name:/^Template/}));
  fireEvent.click(await screen.findByRole('option',{name:'Group reminder'}));
  fireEvent.change(screen.getByLabelText('Preview booking ID'),{target:{value:'51'}});
  fireEvent.click(screen.getByRole('button',{name:'Preview'}));
  expect(await screen.findByText('Hello Alex')).toBeInTheDocument();
  expect(automationApi.preview).toHaveBeenCalledWith(expect.objectContaining({conditions:{all:[{field:'partySizeTotal',operator:'gt',value:8}]},timing:expect.objectContaining({field:'createdAt',offsetMinutes:60})}),51,expect.any(String));
  fireEvent.click(screen.getByRole('switch',{name:'Advanced JSON'}));
  fireEvent.change(screen.getByLabelText('Advanced booking conditions'),{target:{value:'null'}});
  expect(screen.getByRole('button',{name:'Save disabled'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Preview'})).toBeDisabled();
  fireEvent.click(screen.getByRole('switch',{name:'Advanced JSON'}));
  fireEvent.click(screen.getByRole('button',{name:'Save disabled'}));
  await waitFor(()=>expect(automationApi.save).toHaveBeenCalledWith(expect.objectContaining({enabled:false,name:'Large groups'}),undefined));
  expect(api.submit).not.toHaveBeenCalled();
},20000);
it('records a consent source on a WhatsApp rule without granting it to email rules or sending a message',async()=>{
  (api.templates as jest.Mock).mockResolvedValue({managed:[{metaTemplateId:'123',name:'Booking reminder',language:'en_US',status:'APPROVED',category:'UTILITY',bookingSendSupported:true}]});
  show('/message-center?tab=whatsapp&view=automations');
  fireEvent.click(await screen.findByRole('button',{name:'New rule'}));
  fireEvent.change(await screen.findByRole('textbox',{name:/Rule name/}),{target:{value:'Pub Crawl reminder'}});
  await waitFor(()=>expect(screen.getByRole('textbox',{name:/^Template/})).not.toBeDisabled());
  await userEvent.click(screen.getByRole('textbox',{name:/^Template/}));
  fireEvent.click(await screen.findByRole('option',{name:/Booking reminder/}));
  expect(screen.queryByRole('textbox',{name:/Consent source/})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('switch',{name:'Ticket holders consented to WhatsApp booking reminders'}));
  expect(screen.getByRole('button',{name:'Save disabled'})).toBeDisabled();
  fireEvent.change(await screen.findByRole('textbox',{name:/Consent source/}),{target:{value:'Owner confirmed consent when purchasing a ticket.'}});
  fireEvent.click(screen.getByRole('button',{name:'Save disabled'}));
  await waitFor(()=>expect(automationApi.save).toHaveBeenCalledWith(expect.objectContaining({enabled:false,definition:expect.objectContaining({bookingConsent:{confirmed:true,source:'Owner confirmed consent when purchasing a ticket.'}})}),undefined));
  expect(api.submit).not.toHaveBeenCalled();
},20000);
it("does not request mailbox or customer data without access", async () => {
  (useModuleAccess as jest.Mock).mockReturnValue({
    ready: true,
    canView: false,
  });
  show();
  expect(
    screen.getByText("You do not have permission to use Message Center."),
  ).toBeInTheDocument();
  await waitFor(() => expect(api.inbox).not.toHaveBeenCalled());
  expect(api.options).not.toHaveBeenCalled();
});
it("loads the email inbox without sending and includes import tools in the unified inbox", async () => {
  show();
  expect(await screen.findByText("Booking question")).toBeInTheDocument();
  expect(api.inbox).toHaveBeenCalledWith("primary", "", undefined);
  expect(api.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Import tools" }));
  expect(await screen.findByText("Moved booking imports")).toBeInTheDocument();
});
it("opens a conversation and offers reply, reply-all and forward; HTML is sandboxed", async () => {
  show("/message-center?tab=email&conversation=" + c.id);
  expect(await screen.findByTitle("Email m1")).toHaveAttribute("sandbox", "");
  expect(screen.getByRole("button", { name: "Reply all" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Forward" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Plain text" }));
  expect(screen.getByText("Can we join?")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Email design" }));
  expect(screen.getByTitle("Email m1")).toHaveAttribute("sandbox", "");
  expect(safeEmailDocument("<script>alert(1)</script>")).toContain(
    "default-src 'none'",
  );
  expect(api.submit).not.toHaveBeenCalled();
});
it("uses the WhatsApp tab and reports a disconnected account clearly", async () => {
  api.options.mockResolvedValue({
    ...options,
    whatsapp: {
      ...options.whatsapp,
      accountDisconnected: true,
      lastErrorCode: "partner_removed",
    },
  });
  show("/message-center?tab=whatsapp");
  expect(
    await screen.findByText("WhatsApp is disconnected"),
  ).toBeInTheDocument();
  expect(api.inbox).not.toHaveBeenCalled();
  expect(await screen.findByText("guest@example.test")).toBeInTheDocument();
});
it("requires a new audience preview after filters change", async () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Broadcast" }));
  fireEvent.change(await screen.findByLabelText("Subject"), {
    target: { value: "Tonight" },
  });
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "Meeting time update" },
  });
  expect(
    screen.getByRole("button", { name: "Send to 0 contacts" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Preview recipients" }));
  expect(await screen.findByText("2 bookings")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Send to 1 contacts" }),
  ).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Experience date from"), {
    target: { value: "2026-12-11" },
  });
  expect(
    screen.getByRole("button", { name: "Send to 1 contacts" }),
  ).toBeDisabled();
  expect(api.submit).not.toHaveBeenCalled();
});

it("combines matching mail and import records while retaining archive-only emails", async () => {
  api.inbox.mockResolvedValue({
    rows: [{ ...c, providerThreadId: "abc123" }],
    nextCursor: null,
  });
  api.imports.mockResolvedValue({
    rows: [
      {
        id: "51",
        messageId: "abc123",
        threadId: "abc123",
        subject: "Booking question",
        fromAddress: "guest@example.test",
        at: c.lastMessageAt,
        ingestionStatus: "ignored",
        failureReason: "Sender not approved",
      },
      {
        id: "52",
        messageId: "def456",
        threadId: "def456",
        subject: "Archive-only booking",
        fromAddress: "operator@example.test",
        at: c.lastMessageAt,
        ingestionStatus: "failed",
        failureReason: "Product mapping missing",
      },
    ],
    hasMore: false,
  });
  show();
  expect(await screen.findByText("Archive-only booking")).toBeInTheDocument();
  expect(screen.getAllByText("Booking question")).toHaveLength(1);
  expect(screen.getByText("ignored")).toBeInTheDocument();
  expect(screen.getByText("failed")).toBeInTheDocument();
  expect(api.submit).not.toHaveBeenCalled();
});
it("shows stored HTML and exact ingestion errors even when Gmail is unavailable", async () => {
  api.inbox.mockRejectedValue(new Error("Gmail unavailable"));
  api.importPreview.mockResolvedValue({
    account: "primary",
    threadId: "def456",
    processing: {
      id: 52,
      messageId: "def456",
      ingestionStatus: "ignored",
      failureReason: "Sender not approved",
      events: [],
    },
    message: {
      id: "import:52",
      providerId: "def456",
      direction: "inbound",
      at: c.lastMessageAt,
      status: null,
      contextId: null,
      text: "Stored body",
      html: "<p>Stored email</p>",
      processing: {
        id: 52,
        messageId: "def456",
        ingestionStatus: "ignored",
        failureReason: "Sender not approved",
        events: [],
      },
    },
  });
  show("/message-center?tab=email&import=52");
  expect(await screen.findByTitle("Email import:52")).toHaveAttribute(
    "sandbox",
    "",
  );
  expect(screen.getByText("Sender not approved")).toBeInTheDocument();
  expect(await screen.findByText("Gmail unavailable")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Open live conversation" }),
  ).toBeInTheDocument();
  expect(api.submit).not.toHaveBeenCalled();
});

it("keeps cached email imports out of WhatsApp after switching channels", async () => {
  api.imports.mockResolvedValue({
    rows: [
      {
        id: "51",
        messageId: "archive",
        threadId: "archive",
        subject: "Stored email only",
        fromAddress: "operator@example.test",
        at: c.lastMessageAt,
        ingestionStatus: "processed",
        failureReason: null,
      },
    ],
    hasMore: true,
    nextCursor: "older-mail",
  });
  show();
  expect(await screen.findByText("Stored email only")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "WhatsApp" }));
  await waitFor(() =>
    expect(api.list).toHaveBeenCalledWith({
      channel: "whatsapp",
      q: "",
      offset: 0,
    }),
  );
  expect(
    await screen.findByRole("button", { name: /^Test guest/ }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Stored email only")).not.toBeInTheDocument();
  expect(screen.queryByText("Booking question")).not.toBeInTheDocument();
  expect(screen.queryByText("processed")).not.toBeInTheDocument();
  expect(screen.queryByText("Mailbox")).not.toBeInTheDocument();
  expect(
    screen.queryByText("Not in booking ingestion"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "More import history" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Refresh inbox" }));
  await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
  expect(api.imports).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("tab", { name: "Emails" }));
  expect(await screen.findByText("Stored email only")).toBeInTheDocument();
  expect(api.submit).not.toHaveBeenCalled();
});

it("does not carry an email processing filter into WhatsApp", async () => {
  show("/message-center?tab=email&processing=ignored");
  await waitFor(() => expect(api.imports).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("tab", { name: "WhatsApp" }));
  expect(
    await screen.findByRole("button", { name: /^Test guest/ }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "Processing status" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Emails" }));
  expect(
    await screen.findByRole("textbox", { name: "Processing status" }),
  ).toHaveValue("All processing");
});

it("ignores email-only URL parameters on a direct WhatsApp link", async () => {
  show(
    "/message-center?tab=whatsapp&import=51&processing=failed&folder=in:sent",
  );
  expect(
    await screen.findByRole("button", { name: /^Test guest/ }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("textbox", { name: "Search conversations" }),
  ).toBeInTheDocument();
  expect(api.inbox).not.toHaveBeenCalled();
  expect(api.imports).not.toHaveBeenCalled();
  expect(api.importPreview).not.toHaveBeenCalled();
  expect(screen.queryByText("Stored import")).not.toBeInTheDocument();
});

it("does not show cached import errors in WhatsApp", async () => {
  api.imports.mockRejectedValue(new Error("Import history offline"));
  show();
  expect(await screen.findByText("Import history offline")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "WhatsApp" }));
  expect(
    await screen.findByRole("button", { name: /^Test guest/ }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Import history offline")).not.toBeInTheDocument();
});

it("uses conversation wording when WhatsApp is empty", async () => {
  api.list.mockResolvedValue({ rows: [], hasMore: false });
  show("/message-center?tab=whatsapp");
  expect(
    await screen.findByText("No conversations found."),
  ).toBeInTheDocument();
  expect(screen.getByText("Select a conversation")).toBeInTheDocument();
  expect(api.inbox).not.toHaveBeenCalled();
  expect(api.imports).not.toHaveBeenCalled();
});

it("excludes cached archive-only mail when an email folder is selected", async () => {
  api.imports.mockResolvedValue({
    rows: [
      {
        id: "51",
        messageId: "archive",
        threadId: "archive",
        subject: "Archive outside folder",
        fromAddress: "operator@example.test",
        at: c.lastMessageAt,
        ingestionStatus: "ignored",
        failureReason: null,
      },
    ],
    hasMore: false,
  });
  show();
  expect(await screen.findByText("Archive outside folder")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("textbox", { name: "Mail folder" }));
  fireEvent.click(
    await screen.findByRole("option", { name: "Sent", exact: true }),
  );
  await waitFor(() =>
    expect(api.inbox).toHaveBeenLastCalledWith("primary", "in:sent", undefined),
  );
  expect(screen.queryByText("Archive outside folder")).not.toBeInTheDocument();
  expect(await screen.findByText("Booking question")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Refresh inbox" }));
  await waitFor(() => expect(api.inbox).toHaveBeenCalledTimes(3));
  expect(api.imports).toHaveBeenCalledTimes(1);
});


it("selects a saved email template, previews it, and sends a modified message snapshot without changing the saved template", async () => {
  jest.useFakeTimers({advanceTimers:true});
  const saved={id:9,name:"Saved HTML design",description:null,templateType:"react_email" as const,subjectTemplate:"Announcement",bodyTemplate:HTML_MARKER+JSON.stringify({html:"<h1>Original</h1>",css:"h1{color:red}"}),isActive:true};
  (automationApi.templates as jest.Mock).mockResolvedValue([saved]);
  show();fireEvent.click(screen.getByRole("button",{name:"New message"}));
  fireEvent.change(await screen.findByLabelText("To"),{target:{value:"guest@example.test"}});
  const templateSelect=await screen.findByRole("textbox",{name:"Email template"});await act(async()=>{jest.advanceTimersByTime(100);});await userEvent.type(templateSelect,"Saved HTML");fireEvent.click(await screen.findByRole("option",{name:"Saved HTML design"}));
  expect(await screen.findByTitle("Email template preview")).toHaveAttribute("sandbox","");
  fireEvent.click(screen.getByRole("button",{name:"Edit email"}));
  fireEvent.change(screen.getByLabelText("HTML"),{target:{value:"<h1>Edited for this message</h1>"}});
  await waitFor(()=>expect(automationApi.previewDraft).toHaveBeenLastCalledWith(expect.objectContaining({bodyTemplate:expect.stringContaining("Edited for this message")})),{timeout:5000});
  await waitFor(()=>expect(screen.getByRole("button",{name:"Send message"})).toBeEnabled());
  fireEvent.click(screen.getByRole("button",{name:"Send message"}));
  await waitFor(()=>expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({payload:expect.objectContaining({emailDraft:expect.objectContaining({templateId:9,bodyTemplate:expect.stringContaining("Edited for this message")}),emailPreviewHash:"draft-hash"})})));
  expect(automationApi.saveTemplate).not.toHaveBeenCalled();expect(saved.bodyTemplate).toContain("Original");
},15000);

it("blocks a personalized email until an actual booking is selected and previewed",async()=>{
  jest.useFakeTimers({advanceTimers:true});
  (automationApi.templates as jest.Mock).mockResolvedValue([{id:9,name:"Personalized",templateType:"plain_text",subjectTemplate:"Hi {{guestFirstName}}",bodyTemplate:"Welcome {{guestFirstName}}",isActive:true}]);
  (automationApi.templateBookings as jest.Mock).mockResolvedValue([{id:123,reference:"REF-123",guestName:"Real customer",productName:"Pub Crawl",experienceAt:null}]);
  show();fireEvent.click(screen.getByRole("button",{name:"New message"}));
  const templateSelect=await screen.findByRole("textbox",{name:"Email template"});await act(async()=>{jest.advanceTimersByTime(100);});await userEvent.type(templateSelect,"Personalized");fireEvent.click(await screen.findByRole("option",{name:"Personalized"}));
  expect(await screen.findByText("Sample data")).toBeInTheDocument();expect(screen.getByRole("button",{name:"Send message"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText("To"),{target:{value:"guest@example.test"}});
  const booking=screen.getByRole("textbox",{name:"Booking for variables"});await userEvent.type(booking,"Real");
  fireEvent.click(await screen.findByRole("option",{name:/Real customer/}));
  expect(await screen.findByText("Booking preview")).toBeInTheDocument();await waitFor(()=>expect(screen.getByRole("button",{name:"Send message"})).toBeEnabled());
  expect(automationApi.previewDraft).toHaveBeenLastCalledWith(expect.objectContaining({bookingId:123}));
  expect(api.submit).not.toHaveBeenCalled();
},15000);

it("saves visual layouts as editable sections with selected fonts and order",async()=>{
  jest.useFakeTimers({advanceTimers:true});
  (automationApi.templates as jest.Mock).mockResolvedValue([]);
  show("/message-center?tab=email&view=templates");fireEvent.click(await screen.findByRole("button",{name:"New template"}));
  fireEvent.change(await screen.findByRole("textbox",{name:/^Name/}),{target:{value:"Designed confirmation"}});
  await userEvent.click(screen.getByRole("textbox",{name:"Font",exact:true}));fireEvent.click(await screen.findByRole("option",{name:"Georgia",exact:true}));
  fireEvent.click(screen.getByRole("button",{name:"Move section 1 down"}));
  await act(async()=>{jest.advanceTimersByTime(700);});
  await waitFor(()=>expect(screen.getByRole("button",{name:"Save template"})).toBeEnabled(),{timeout:5000});fireEvent.click(screen.getByRole("button",{name:"Save template"}));
  await waitFor(()=>expect(automationApi.saveTemplate).toHaveBeenCalled());
  const value=(automationApi.saveTemplate as jest.Mock).mock.calls[0][0];const design=parseDesign(value.bodyTemplate)!;expect(design.font).toBe("georgia");expect(design.blocks[0].content.content?.[0].content?.[0].text).toBe("BOOKING CONFIRMED");expect(design.blocks[1].content.content?.[0].content?.[0].text).toBe("KRAWL THROUGH KRAKOW");
  expect(api.submit).not.toHaveBeenCalled();
},15000);


it("previews and reactivates an inactive visual template without treating it as a sendable saved template",async()=>{
  jest.useFakeTimers({advanceTimers:true});
  const inactive={id:9,name:"Inactive visual design",description:null,templateType:"react_email" as const,subjectTemplate:"Welcome",bodyTemplate:serializeDesign(visualPreset("blank")),isActive:false};
  (automationApi.templates as jest.Mock).mockResolvedValue([inactive]);
  show("/message-center?tab=email&view=templates");fireEvent.click(await screen.findByRole("button",{name:"Edit",exact:true}));
  await waitFor(()=>expect(automationApi.previewTemplate).toHaveBeenCalledWith(expect.objectContaining({name:"Inactive visual design"}),undefined,undefined));
  fireEvent.click(screen.getByRole("switch",{name:"Active"}));await act(async()=>{jest.advanceTimersByTime(700);});
  await waitFor(()=>expect(screen.getByRole("button",{name:"Save template"})).toBeEnabled());fireEvent.click(screen.getByRole("button",{name:"Save template"}));
  await waitFor(()=>expect(automationApi.saveTemplate).toHaveBeenCalledWith(expect.objectContaining({isActive:true,name:"Inactive visual design"}),9));
  expect(api.submit).not.toHaveBeenCalled();
},15000);

it('shows missing cost permission instead of inventing zero spending',async()=>{
 show('/message-center?tab=whatsapp&view=usage&costStart=2026-12-01&costEnd=2026-12-12');
 expect(await screen.findByText('Meta pricing analytics permission is missing.')).toBeInTheDocument();expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(0);expect(screen.queryByText('PLN 0.00')).not.toBeInTheDocument();expect(api.submit).not.toHaveBeenCalled();
});
it('renders WhatsApp media and quotes the chosen message rather than the latest message',async()=>{
 api.detail.mockResolvedValue({...c,channel:'whatsapp',address:'+48123456789',hasMore:false,messages:[{id:'one',providerId:'wamid.photo',direction:'inbound',status:'delivered',contextId:null,at:c.lastMessageAt,text:'Ticket image',whatsapp:{type:'image',content:{link:'https://example.com/ticket.png'}}},{id:'two',providerId:'wamid.latest',direction:'outbound',status:'sent',contextId:null,at:c.lastMessageAt,text:'Most recent'}]});
 show('/message-center?tab=whatsapp&conversation='+c.id);expect(await screen.findByAltText('WhatsApp image')).toBeInTheDocument();fireEvent.click(screen.getAllByRole('button',{name:'Reply to message'})[0]);
 fireEvent.change(await screen.findByLabelText('Message'),{target:{value:'Thanks for the ticket'}});await waitFor(()=>expect(screen.getByRole('button',{name:'Send message'})).toBeEnabled(),{timeout:5000});fireEvent.click(screen.getByRole('button',{name:'Send message'}));await waitFor(()=>expect(api.submit).toHaveBeenCalledWith(expect.objectContaining({payload:expect.objectContaining({messageId:'wamid.photo',whatsapp:{type:'text',content:{body:'Thanks for the ticket',preview_url:false}}})})));
},15000);

it('keeps verified volume visible when spending access is unavailable',async()=>{
 (whatsappApi.usage as jest.Mock).mockResolvedValue({available:true,costAvailable:false,source:'meta',currency:'EUR',error:'Meta provides counts but withholds cost amounts.',fetchedAt:null,points:[{date:'2026-12-11',start:1,volume:3,cost:null,pln:null,country:'PL',pricing_category:'UTILITY',pricing_type:'REGULAR'}],local:[]});
 show('/message-center?tab=whatsapp&view=usage&costStart=2026-12-01&costEnd=2026-12-12');expect(await screen.findByText('Meta provides counts but withholds cost amounts.',{}, {timeout:5000})).toBeInTheDocument();expect(screen.getAllByText('3').length).toBeGreaterThan(0);expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(0);expect(screen.queryByText('€0.00')).not.toBeInTheDocument();expect(api.submit).not.toHaveBeenCalled();
},15000);
