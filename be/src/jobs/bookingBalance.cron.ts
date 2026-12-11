import { reconcileBookingBalancePayments } from "../services/bookings/bookingBalanceService.js";
import {
  getConfigValue,
  refreshConfigCacheKeys,
} from "../services/configService.js";
import logger from "../utils/logger.js";
let started = false,
  lastRun = 0,
  busy = false;
export function startBookingBalanceJob() {
  if (started || process.env.DISABLE_BACKGROUND_JOBS === "true") return;
  started = true;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      await refreshConfigCacheKeys(["BOOKING_BALANCE_SYNC_INTERVAL_MINUTES"]);
      if (
        Date.now() - lastRun <
        Number(getConfigValue("BOOKING_BALANCE_SYNC_INTERVAL_MINUTES")) * 60000
      )
        return;
      lastRun = Date.now();
      const result = await reconcileBookingBalancePayments();
      if (result.errors)
        logger.warn(
          `[booking-balance] ${result.errors} payment verification(s) need attention in booking payment history.`,
        );
    })()
      .catch(() =>
        logger.warn(
          "[booking-balance] Payment verification failed. Check booking payment history.",
        ),
      )
      .finally(() => {
        busy = false;
      });
  }, 15000);
  timer.unref();
}
