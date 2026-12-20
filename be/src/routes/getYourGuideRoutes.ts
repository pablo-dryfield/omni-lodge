import { Router } from 'express';
import { getYourGuideBasicAuthMiddleware } from '../middleware/getYourGuideBasicAuth.js';
import {
  getBooking,
  getAvailability,
  healthCheck,
  ingestBooking,
  ingestCancellation,
  ingestReservation,
  cancelReservation,
  getProductList, getProductDetails, getPricingCategories, getAddons, getCertificationAddons, ingestNotification,
} from '../controllers/getYourGuideController.js';

const router = Router();

// Dedicated, expiring read-only test namespace. It cannot reach booking handlers,
// even if the native portal uses its stored production credentials for certification.
router.get('/certification/:version/products/:productId/addons', getYourGuideBasicAuthMiddleware, getCertificationAddons);
router.post('/certification/:version/products/:productId/addons', getYourGuideBasicAuthMiddleware, getCertificationAddons);
router.all('/certification/*', (_req, res) => { res.sendStatus(404); });

router.get('/', getYourGuideBasicAuthMiddleware, healthCheck);
router.get('/health', getYourGuideBasicAuthMiddleware, healthCheck);
router.get('/availability', getYourGuideBasicAuthMiddleware, getAvailability);
router.get('/:version/get-availabilities', getYourGuideBasicAuthMiddleware, getAvailability);
router.get('/:version/get-availabilities/', getYourGuideBasicAuthMiddleware, getAvailability);
router.get('/products/:productId/availability', getYourGuideBasicAuthMiddleware, getAvailability);
router.get('/bookings/:platformBookingId', getYourGuideBasicAuthMiddleware, getBooking);
router.get('/:version/suppliers/:supplierId/products', getYourGuideBasicAuthMiddleware, getProductList);
router.get('/:version/products/:productId/pricing-categories', getYourGuideBasicAuthMiddleware, getPricingCategories);
router.get('/:version/products/:productId/addons', getYourGuideBasicAuthMiddleware, getAddons);
router.get('/:version/products/:productId', getYourGuideBasicAuthMiddleware, getProductDetails);
// The native additional-features tool reports POST for catalog reads (observed for add-ons).
// Keep documented GETs and accept authenticated, read-only POST aliases for compatibility.
router.post('/:version/suppliers/:supplierId/products', getYourGuideBasicAuthMiddleware, getProductList);
router.post('/:version/products/:productId/pricing-categories', getYourGuideBasicAuthMiddleware, getPricingCategories);
router.post('/:version/products/:productId/addons', getYourGuideBasicAuthMiddleware, getAddons);
router.post('/:version/products/:productId', getYourGuideBasicAuthMiddleware, getProductDetails);
router.post('/:version/notify', getYourGuideBasicAuthMiddleware, ingestNotification);

router.post('/bookings', getYourGuideBasicAuthMiddleware, ingestBooking);
router.post('/bookings/:platformBookingId', getYourGuideBasicAuthMiddleware, ingestBooking);
router.post('/bookings/:platformBookingId/cancel', getYourGuideBasicAuthMiddleware, ingestCancellation);
router.post('/reserve', getYourGuideBasicAuthMiddleware, ingestReservation);
router.post('/cancel-reserve', getYourGuideBasicAuthMiddleware, cancelReservation);
router.post('/book', getYourGuideBasicAuthMiddleware, ingestBooking);
router.post('/cancel-booking', getYourGuideBasicAuthMiddleware, ingestCancellation);
router.post('/cancel-reservation', getYourGuideBasicAuthMiddleware, cancelReservation);
router.post('/:version/reserve', getYourGuideBasicAuthMiddleware, ingestReservation);
router.post('/:version/cancel-reserve', getYourGuideBasicAuthMiddleware, cancelReservation);
router.post('/:version/book', getYourGuideBasicAuthMiddleware, ingestBooking);
router.post('/:version/cancel-booking', getYourGuideBasicAuthMiddleware, ingestCancellation);
router.post('/:version/cancel-reservation', getYourGuideBasicAuthMiddleware, cancelReservation);
router.post('/:version/bookings', getYourGuideBasicAuthMiddleware, ingestBooking);
router.post('/:version/bookings/:platformBookingId', getYourGuideBasicAuthMiddleware, ingestBooking);
router.post('/:version/bookings/:platformBookingId/cancel', getYourGuideBasicAuthMiddleware, ingestCancellation);
router.get('/:version/bookings/:platformBookingId', getYourGuideBasicAuthMiddleware, getBooking);

export default router;
