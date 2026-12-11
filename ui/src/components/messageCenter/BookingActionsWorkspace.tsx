import { lazy, Suspense } from "react";
import { Loader } from "@mantine/core";
const Manifest = lazy(() => import("../../pages/BookingsManifestPage"));
export default function BookingActionsWorkspace({
  bookingId,
  onClose,
}: {
  bookingId: number;
  onClose: () => void;
}) {
  return (
    <Suspense fallback={<Loader size="sm" />}>
      <Manifest
        title="Message Center"
        actionBookingId={bookingId}
        onActionWorkspaceClose={onClose}
      />
    </Suspense>
  );
}
