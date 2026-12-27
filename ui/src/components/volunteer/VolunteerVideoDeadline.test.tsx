import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useUpdateVolunteerStayAssessment, type VolunteerStayProgress } from "../../api/volunteerMilestones";
import VolunteerVideoDeadline from "./VolunteerVideoDeadline";
jest.mock("../../api/volunteerMilestones", () => ({ useUpdateVolunteerStayAssessment: jest.fn(), getVolunteerMilestoneErrorMessage: () => "Refresh required" }));
const save = jest.fn();
const report = { user: { id: 7 }, stay: { id: 70, revision: 3, position: "social_media", startDate: "2026-11-01", endDate: "2026-11-29" },
  videoDeadline: null, socialMediaDeliveries: [{ id: 1, title: "Late edit", deliveredAt: "2026-12-01T12:00Z", late: true, credited: false }] } as unknown as VolunteerStayProgress;
const view = (canEdit = true, data = report) => render(<MantineProvider><VolunteerVideoDeadline report={data} canEdit={canEdit} /></MantineProvider>);
beforeEach(() => {
  jest.clearAllMocks(); save.mockResolvedValue(report);
  (useUpdateVolunteerStayAssessment as jest.Mock).mockReturnValue({ mutateAsync: save, isPending: false });
  Object.defineProperty(window, "matchMedia", { writable: true, value: jest.fn().mockImplementation((media) => ({ matches: false, media,
    addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() })) });
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, writable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
});
it("requires a reason and submits the current stay revision with the manager's chosen deadline", async () => {
  view(); fireEvent.click(screen.getByRole("button", { name: "Approve extension" }));
  expect(save).not.toHaveBeenCalled(); expect(screen.getByText("Enter a reason for this deadline decision.")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Extended delivery deadline/), { target: { value: "2026-12-05" } });
  fireEvent.change(screen.getByLabelText(/Manager approval reason/), { target: { value: "Extra editing agreed" } });
  fireEvent.click(screen.getByRole("button", { name: "Approve extension" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ userId: 7, stayId: 70, expectedRevision: 3,
    action: "extend-video-deadline", waived: true, deadline: "2026-12-05", reason: "Extra editing agreed" }));
  await waitFor(() => expect(screen.getByLabelText(/Manager approval reason/)).toHaveValue(""));
});
it("shows the late evidence to volunteers while keeping all approval controls manager-only", () => {
  view(false); expect(screen.getByText(/Late edit/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve extension" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Manager approval reason/)).not.toBeInTheDocument();
});
it("shows a conflict without pretending that the deadline was saved", async () => {
  save.mockRejectedValue(new Error("conflict")); view();
  fireEvent.change(screen.getByLabelText(/Manager approval reason/), { target: { value: "Agreed" } });
  fireEvent.click(screen.getByRole("button", { name: "Approve extension" }));
  expect(await screen.findByText("Refresh required")).toBeInTheDocument();
  expect(screen.queryByText(/Approved through/)).not.toBeInTheDocument();
});
