import messageCenterRoutes from './routes/messageCenterRoutes.js';
import mcpOAuthRoutes from './routes/mcpOAuthRoutes.js';
import mcpRoutes from './routes/mcpRoutes.js';
import {ensureMessageCenterAccessControl} from './services/messageCenter/access.js';
import {startMessageCenterJob} from './jobs/messageCenter.cron.js';
import { startAdsAttributionJob } from './jobs/adsAttributionReconciliation.cron.js';
import {startSystemManagementSupervisor} from './services/systemManagement/supervisor.js';
import systemManagementRoutes from './routes/systemManagementRoutes.js';
import {startSystemManagementAuthority} from './services/systemManagement/authority.js';
import cors from 'cors';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { authenticateWorkspace as workspaceBodyAuth } from './middleware/databaseWorkspaceAuthentication.js';
import { requireRoles as workspaceBodyRoles } from './middleware/authorizationMiddleware.js';
import { collectDefaultMetrics } from 'prom-client';
import { ValidationError } from 'sequelize';

// TypeScript routes imports (make sure all route files are .ts)
import guestRoutes from './routes/guestRoutes.js';
import bookingRoutes from './routes/bookingRoutes.js';
import bookingBalancePublicRoutes from './routes/bookingBalancePublicRoutes.js';
import {startBookingBalanceJob} from './jobs/bookingBalance.cron.js';
import emailTemplateRoutes from './routes/emailTemplateRoutes.js';
import channelRoutes from './routes/channelRoutes.js';
import userRoutes from './routes/userRoutes.js';
import sessionRoutes from './routes/sessionRoutes.js';
import reviewRoutes from './routes/reviewRoutes.js';
import competitorRoutes from './routes/competitorRoutes.js';
import { startCompetitorReviewJob } from './jobs/competitorReviews.cron.js';
import reviewCounterRoutes from './routes/reviewCounterRoutes.js';
import reviewPlatformRoutes from './routes/reviewPlatformRoutes.js';
import assistantManagerTaskRoutes from './routes/assistantManagerTaskRoutes.js';
import volunteerAttendanceCheckRoutes from './routes/volunteerAttendanceCheckRoutes.js';
import cleaningSubmissionRoutes from './routes/cleaningSubmissionRoutes.js';
import volunteerMilestoneRoutes from './routes/volunteerMilestoneRoutes.js';
import compensationComponentRoutes from './routes/compensationComponentRoutes.js';
import counterRoutes from './routes/counterRoutes.js';
import counterProductRoutes from './routes/counterProductRoutes.js';
import counterUserRoutes from './routes/counterUserRoutes.js';
import addonRoutes from './routes/addonRoutes.js';
import productRoutes from './routes/productRoutes.js';
import productGroupRoutes from './routes/productGroupRoutes.js';
import productAliasRoutes from './routes/productAliasRoutes.js';
import productTypeRoutes from './routes/productTypeRoutes.js';
import userTypeRoutes from './routes/userTypeRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import pageRoutes from './routes/pageRoutes.js';
import moduleRoutes from './routes/moduleRoutes.js';
import actionRoutes from './routes/actionRoutes.js';
import moduleActionRoutes from './routes/moduleActionRoutes.js';
import rolePagePermissionRoutes from './routes/rolePagePermissionRoutes.js';
import roleModulePermissionRoutes from './routes/roleModulePermissionRoutes.js';
import accessControlRoutes from './routes/accessControlRoutes.js';
import ecwidRoutes from './routes/ecwidRoutes.js';
import channelCommissionRoutes from './routes/channelCommissionRoutes.js';
import productPriceRoutes from './routes/productPriceRoutes.js';
import currencyRoutes from './routes/currencyRoutes.js';
import channelProductPriceRoutes from './routes/channelProductPriceRoutes.js';
import paymentMethodRoutes from './routes/paymentMethodRoutes.js';
import productAddonRoutes from './routes/productAddonRoutes.js';
import nightReportRoutes from './routes/nightReportRoutes.js';
import venueRoutes from './routes/venueRoutes.js';
import venueCompensationTermRoutes from './routes/venueCompensationTermRoutes.js';
import venueCompensationTermRateRoutes from './routes/venueCompensationTermRateRoutes.js';
import schedulesRoutes from './routes/schedules.js';
import { createPromotionTrackingFeatureGate } from './routes/promotionTrackingFeatureGate.js';
import promotionTrackingTestRoutes from './routes/promotionTrackingTestRoutes.js';
import staffProfileRoutes from './routes/staffProfileRoutes.js';
import shiftRoleRoutes from './routes/shiftRoles.js';
import sqlHelperRoutes from './routes/sqlHelperRoutes.js';
import databaseWorkspaceRoutes from './routes/databaseWorkspaceRoutes.js';
import dbBackupRoutes from './routes/dbBackupRoutes.js';
import pm2Routes from './routes/pm2Routes.js';
import configRoutes from './routes/configRoutes.js';
import channelNumbersRoutes from './routes/channelNumbersRoutes.js';
import venueNumbersRoutes from './routes/venueNumbersRoutes.js';
import catalogRoutes from './routes/catalogRoutes.js';
import storefrontRoutes from './routes/storefrontRoutes.js';
import websiteEnquiryRoutes from './routes/websiteEnquiryRoutes.js';
import customerEnquiryRoutes from './routes/customerEnquiryRoutes.js';
import storefrontSavedCartRoutes from './routes/storefrontSavedCartRoutes.js';
import storefrontOngoingCartRoutes from './routes/storefrontOngoingCartRoutes.js';
import storefrontPromotionRoutes from './routes/storefrontPromotionRoutes.js';
import storefrontBankTransferOrderRoutes from './routes/storefrontBankTransferOrderRoutes.js';
import { storefrontStripeWebhook } from './controllers/storefrontWebhookController.js';
import whatsappBriefRoutes from './routes/whatsappBriefRoutes.js';
import whatsappAdminRoutes from './routes/whatsappAdminRoutes.js';
import whatsappTestRoutes from './routes/whatsappTestRoutes.js';
import {
  receiveWhatsAppWebhook,
  verifyWhatsAppWebhook,
} from './controllers/whatsappWebhookController.js';
import getYourGuideRoutes from './routes/getYourGuideRoutes.js';
import getYourGuideOutboundRoutes from './routes/getYourGuideOutboundRoutes.js';
import inventoryRoutes from './routes/inventoryRoutes.js';
import googleApiRoutes from './routes/googleApiRoutes.js';
import integrationRoutes from './routes/integrationRoutes.js';
import gameScoreRoutes from './routes/gameScoreRoutes.js';
import openBarRoutes from './routes/openBarRoutes.js';
import cerebroRoutes from './routes/cerebroRoutes.js';
import migrationAuditRoutes from './routes/migrationAuditRoutes.js';
import maintenanceCommandRoutes from './routes/maintenanceCommandRoutes.js';
import marketingRoutes from './routes/marketingRoutes.js';
import affiliateRoutes from './routes/affiliateRoutes.js';
import partnerRoutes from './routes/partnerRoutes.js';
import partnerSalesRoutes from './routes/partnerSalesRoutes.js';
import { startBookingCounterReconciliationJob } from './jobs/bookingCounterReconciliation.cron.js';
import { startPartnerJob } from './jobs/partners.cron.js';
import { ensurePartnerAccessControl } from './services/partners/partnerAccessSeed.js';
import performanceRoutes from './routes/performanceRoutes.js';
import searchConsoleRoutes from './routes/searchConsoleRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import requestRoutes from './routes/requestRoutes.js';
import requiredActionRoutes from './routes/requiredActionRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import socialMediaRoutes from './routes/socialMediaRoutes.js';
import {socialGalleryAdminRoutes,socialGalleryPublicRoutes,socialGalleryPublicCors} from './routes/socialGalleryRoutes.js';
import {startSocialGalleryJob} from './jobs/socialGallery.cron.js';
import {metaApiRoutes,metaApiWebhookRoutes} from './routes/metaApiRoutes.js';
import {metaReviewRoutes,metaReviewPublicRoutes} from './routes/metaReviewRoutes.js';
import {startMetaApiJob} from './jobs/metaApi.cron.js';
import {startMcpMaintenanceJob} from './jobs/mcpMaintenance.cron.js';
import {startSocialPublisherJob} from './jobs/socialPublisher.cron.js';
import {socialPublisherRoutes,socialPublisherPublicRoutes} from './routes/socialPublisherRoutes.js';
import clientErrorRoutes from './routes/clientErrorRoutes.js';
import errorMonitoringRoutes from './routes/errorMonitoringRoutes.js';
import { financeRouter } from './finance/index.js';
import { startFinanceRecurringJob } from './finance/jobs/recurringJob.js';
import { startScheduleJobs } from './jobs/schedules.cron.js';
import { startDbBackupJob } from './jobs/dbBackup.cron.js';
import { startBookingEmailIngestionJob } from './jobs/bookingEmailIngestion.cron.js';
import { startAmTaskPushNotificationsJob } from './jobs/amTaskPushNotifications.cron.js';
import { startTaskAutomationJob } from './jobs/taskAutomation.cron.js';
import { startGygAvailabilityJob } from './jobs/getYourGuideAvailability.cron.js';
import { startDailyMidnightClosureJob } from './jobs/dailyMidnightClosure.cron.js';
import { startReviewFullSyncJob } from './jobs/reviewFullSync.cron.js';
import { startStorefrontAbandonedCartJob } from './jobs/storefrontAbandonedCart.cron.js';
import { startBookingStripeFeeSyncJob } from './jobs/bookingStripeFeeSync.cron.js';
import { startWhatsAppRetentionJob } from './jobs/whatsappRetention.cron.js';
import { startWhatsAppWebhookQueueJob } from './jobs/whatsappWebhookQueue.cron.js';
import { startStorefrontCacheRefreshJob } from './jobs/storefrontCacheRefresh.cron.js';
import { startErrorMonitoringRetentionJob } from './jobs/errorMonitoringRetention.cron.js';
import { startErrorMonitoringSpoolReplayJob } from './jobs/errorMonitoringSpoolReplay.cron.js';

// Sequelize instance and middlewares (make sure these are also migrated to .ts)
import sequelize from './config/database.js';
import {
  assertDatabaseSyncPolicy,
  resolveDatabaseSyncBoolean,
} from './config/databaseSyncPolicy.js';
import { buildApplicationRuntimeModePolicy } from './config/applicationRuntimeMode.js';
import logger from './utils/logger.js';
import instrumentMiddleware from './middleware/instrumentMiddleware.js';
import errorMiddleware from './middleware/errorMiddleware.js';
import { defineAssociations } from './models/defineAssociations.js';
import { initializeAccessControl } from './utils/initializeAccessControl.js';
import { ensureAffiliateAccessControl } from './services/affiliateAccessControlService.js';
import { getConfigValue, initializeConfigRegistry, refreshConfigCacheKeys } from './services/configService.js';
import { BACKEND_MEMORY_LIMIT_KEY, BACKEND_MEMORY_RECOVERY_ENABLED_KEY, DIAGNOSTIC_GROUP_LIMIT_KEY, setDiagnosticGroupLimitProvider } from './config/performanceReliabilityConfig.js';
import { startBackendMemoryGuard, drainBackendForMemoryRecovery } from './services/backendMemoryGuard.js';
import { externalRequestDiagnosticsService } from './services/externalRequestDiagnosticsService.js';
import { runSeedOnce } from './services/seedRunService.js';
import { seedBookingUtmCatalogFromExistingBookings } from './services/bookings/bookingUtmCatalogService.js';
import {
  captureAbnormalProcessExitSafe,
  captureProcessErrorSafe,
  terminateAfterBootstrapFailure,
} from './services/errorMonitoringService.js';
import { installConsoleErrorMonitoringBridge } from './services/consoleErrorMonitoringBridge.js';
import { resolveProductionTrustProxyHops } from './utils/trustProxy.js';
import {startWorkspaceSupervisor} from './services/databaseWorkspace/supervisor.js';

const WINSTON_LEVEL = Symbol.for('level');
const WINSTON_SPLAT = Symbol.for('splat');

// Jobs and integrations commonly catch failures and log them instead of
// reaching Express. Mirror errors and failure-shaped warnings into the same
// issue stream without changing the logger or creating a monitoring loop.
logger.on('data', (entry: unknown) => {
  try {
    const record = entry && typeof entry === 'object'
      ? entry as Record<string | symbol, unknown>
      : {};
    const level = record[WINSTON_LEVEL];
    const message = typeof record.message === 'string' ? record.message : 'Backend logged an error';
    if (/^\[(?:request-error|error-monitoring|performance|startup-fatal)\]/i.test(message)) {
      return;
    }
    const metadata = Array.isArray(record[WINSTON_SPLAT]) ? record[WINSTON_SPLAT] as unknown[] : [];
    const loggedError = metadata.find((value): value is Error => value instanceof Error);
    const isError = level === 'error';
    const isFailureWarning = level === 'warn'
      && (Boolean(loggedError) || /\b(?:fail(?:ed|ure)?|error|exception|unable|timeout|timed out|rejected)\b/i.test(message));
    if (!isError && !isFailureWarning) {
      return;
    }
    captureProcessErrorSafe(
      isError ? 'logged_error' : 'logged_warning',
      loggedError ?? new Error(message),
    );
  } catch {
    // Diagnostics must never interfere with application logging.
  }
});
installConsoleErrorMonitoringBridge();

// Scrapers
// import { scrapeTripAdvisor } from './scrapers/tripAdvisorScraper.js';

// Initialize default metrics collection
collectDefaultMetrics();

const __filename = fileURLToPath(import.meta.url);

// Load environment variables
const environment = (process.env.NODE_ENV || 'development').trim();
const envFile = environment === 'production' ? '.env.prod' : '.env.dev';
dotenv.config({ path: envFile });
if (process.env.DISABLE_OUTBOUND_EMAIL?.trim().toLowerCase() === 'true') {
  logger.warn('[runtime] Outbound email is DISABLED for this process (Gmail and SMTP). Previews remain available.');
}
externalRequestDiagnosticsService.install();

// Temporarily disable scheduling cron automation without removing job code.
const ENABLE_SCHEDULING_CRON_JOBS = false;
// Temporarily disable assistant manager task push cron automation.
const ENABLE_AM_TASK_PUSH_CRON_JOBS = false;

const startApplicationBackgroundJobs = (): void => {
  startSocialGalleryJob();
  startMetaApiJob();
  startMcpMaintenanceJob();
  startSocialPublisherJob();
  startBookingBalanceJob();
  startMessageCenterJob();
  startFinanceRecurringJob();
  startTaskAutomationJob();
  startGygAvailabilityJob();
  if (ENABLE_SCHEDULING_CRON_JOBS) {
    startScheduleJobs();
  }
  startDbBackupJob();
  startWorkspaceSupervisor();
  startSystemManagementSupervisor();
  startBookingEmailIngestionJob();
  if (ENABLE_AM_TASK_PUSH_CRON_JOBS) {
    startAmTaskPushNotificationsJob();
  }
  startDailyMidnightClosureJob();
  startReviewFullSyncJob();
  startCompetitorReviewJob();
  startStorefrontAbandonedCartJob();
  startBookingStripeFeeSyncJob();
  startAdsAttributionJob();
  startPartnerJob();
  startBookingCounterReconciliationJob();
  startWhatsAppRetentionJob();
  startWhatsAppWebhookQueueJob();
  startStorefrontCacheRefreshJob();
  startErrorMonitoringRetentionJob();
  startErrorMonitoringSpoolReplayJob();
};

// API Requests limiter
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  message: 'Too many requests from this IP, please try again after 15 minutes'
});

const healthLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: 'rate_limited', ready: false },
});

// Initialize Express
const app = express();

// Cookies 
app.use(cookieParser());

// Configure CORS middleware
const allowedOrigins = process.env.NODE_ENV === 'production'
  ? ['https://transaction.omni-lodge.com', 'https://counter.omni-lodge.com']
  : [
      'http://localhost:3000',
      'http://transaction.localhost:3000',
      'http://counter.localhost:3000',
    ];
const corsOptions: cors.CorsOptions = {
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type', 'X-OmniLodge-Telemetry', 'Idempotency-Key', 'X-Expected-Session-Version'],
  exposedHeaders: ['X-Request-Id'],
};

// Production exceptions are limited to the separately installable companion
// PWAs. Ordinary OmniLodge traffic remains same-origin.
app.use(cors(corsOptions));
app.options('/api/public/social-feeds/*',socialGalleryPublicCors);
app.options('*', cors(corsOptions));

// Start correlation and response monitoring before body parsers and webhook
// handlers so malformed payloads and early webhook responses are observable.
app.use(instrumentMiddleware);
app.use('/api/meta-api/webhook',metaApiWebhookRoutes);

app.post(
  '/api/storefront/webhooks/stripe',
  express.raw({ type: 'application/json' }),
  storefrontStripeWebhook,
);

app.get('/api/integrations/whatsapp/webhook', verifyWhatsAppWebhook);
app.post(
  '/api/integrations/whatsapp/webhook',
  express.raw({ type: 'application/json', limit: '3mb' }),
  receiveWhatsAppWebhook,
);

// Mount telemetry before the global JSON parser so its stricter 64 KiB limit
// also applies to chunked and compressed requests without Content-Length. Raw
// payment/WhatsApp webhooks above retain their byte-exact parsers.
app.use('/api/client-errors', clientErrorRoutes);
app.use('/api/website-enquiries', websiteEnquiryRoutes);

// Authenticate before accepting bounded import content; other endpoints retain
// Express's small default body budget. The workspace applies its live lower cap.
app.use('/api/database-workspace',workspaceBodyAuth,workspaceBodyRoles(['admin']),express.json({limit:'70mb'}));
app.use(express.json());

app.use(
  helmet.contentSecurityPolicy({
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://connect.facebook.net'],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: [
        "'self'",
        'https://connect.facebook.net',
        'https://graph.facebook.com',
        'https://www.facebook.com',
        'https://web.facebook.com',
        'https://www.googleapis.com',
        'https://content.googleapis.com',
      ],
      frameSrc: ['https://www.facebook.com', 'https://web.facebook.com'],
      reportUri: ['/api/client-errors/browser-reports'],
    },
  })
);

// Keep this public and independent so clients can verify backend availability.
app.use('/api/health', healthLimiter, healthRoutes);

app.use('/api/', apiLimiter);
app.use(mcpOAuthRoutes);
app.use(mcpRoutes);

app.use('/api/error-monitoring', errorMonitoringRoutes);

app.use('/api/guests', guestRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/booking-balance-payments',bookingBalancePublicRoutes);
app.use('/api/email-templates', emailTemplateRoutes);
app.use('/api/customer-enquiries', customerEnquiryRoutes);
app.use('/api/message-center', messageCenterRoutes);
app.use('/api/channels', channelRoutes);
app.use('/api/channelCommissions', channelCommissionRoutes);
app.use('/api/channelProductPrices', channelProductPriceRoutes);
app.use('/api/users', userRoutes);
app.use('/api/session', sessionRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/competitors', competitorRoutes);
app.use('/api/reviewCounters', reviewCounterRoutes);
app.use('/api/reviewPlatforms', reviewPlatformRoutes);
app.use('/api/assistantManagerTasks', assistantManagerTaskRoutes);
app.use('/api/assistantManagerTasks', volunteerAttendanceCheckRoutes);
app.use('/api/cleaningSubmissions', cleaningSubmissionRoutes);
app.use('/api/volunteerMilestones', volunteerMilestoneRoutes);
app.use('/api/compensationComponents', compensationComponentRoutes);
app.use('/api/counters', counterRoutes);
app.use('/api/counterProducts', counterProductRoutes);
app.use('/api/counterUsers', counterUserRoutes);
app.use('/api/products', productRoutes);
app.use('/api/product-groups', productGroupRoutes);
app.use('/api/product-aliases', productAliasRoutes);
app.use('/api/productPrices', productPriceRoutes);
app.use('/api/currencies', currencyRoutes);
app.use('/api/addons', addonRoutes);
app.use('/api/paymentMethods', paymentMethodRoutes);
app.use('/api/productTypes', productTypeRoutes);
app.use('/api/userTypes', userTypeRoutes);
app.use('/api/staffProfiles', staffProfileRoutes);
app.use('/api/shiftRoles', shiftRoleRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/pages', pageRoutes);
app.use('/api/modules', moduleRoutes);
app.use('/api/actions', actionRoutes);
app.use('/api/moduleActions', moduleActionRoutes);
app.use('/api/productAddons', productAddonRoutes);
app.use('/api/nightReports', nightReportRoutes);
app.use('/api/venues', venueRoutes);
app.use('/api/venueCompensationTerms', venueCompensationTermRoutes);
app.use('/api/venueCompensationTermRates', venueCompensationTermRateRoutes);
app.use('/api/channelNumbers', channelNumbersRoutes);
app.use('/api/venueNumbers', venueNumbersRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/storefront', storefrontRoutes);
app.use('/api/storefront-saved-carts', storefrontSavedCartRoutes);
app.use('/api/storefront-ongoing-carts', storefrontOngoingCartRoutes);
app.use('/api/storefront-promotions', storefrontPromotionRoutes);
app.use('/api/storefront-bank-transfer-orders', storefrontBankTransferOrderRoutes);
app.use('/api/schedules', schedulesRoutes);
app.use('/api/promotion-tracking/test', promotionTrackingTestRoutes);
app.use('/api/promotion-tracking', createPromotionTrackingFeatureGate());
app.use('/api/sql-helper', sqlHelperRoutes);
app.use('/api/database-workspace', databaseWorkspaceRoutes);
app.use('/api/system-management', systemManagementRoutes);
app.use('/api/db-backups', dbBackupRoutes);
app.use('/api/pm2', pm2Routes);
app.use('/api/config', configRoutes);
app.use('/api/migrations', migrationAuditRoutes);
app.use('/api/maintenance', maintenanceCommandRoutes);
app.use('/api/gameScores', gameScoreRoutes);
app.use('/api/openBar', openBarRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/cerebro', cerebroRoutes);
app.use('/api/gyg', getYourGuideRoutes);
app.use('/api/gyg/outbound', getYourGuideOutboundRoutes);
app.use('/api/google-api', googleApiRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/integrations/whatsapp/brief', whatsappBriefRoutes);
app.use('/api/integrations/whatsapp/admin', whatsappAdminRoutes);
app.use('/api/integrations/whatsapp/test', whatsappTestRoutes);
app.use('/api/marketing', marketingRoutes);
app.use('/api/affiliates', affiliateRoutes);
app.use('/api/partners', partnerRoutes);
app.use('/api/partner-sales', partnerSalesRoutes);
app.use('/api/performance', performanceRoutes);
app.use('/api/search-console', searchConsoleRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/required-actions', requiredActionRoutes);
app.use('/api/social-media/publishing/media',socialPublisherPublicRoutes);
app.use('/api/social-media/publishing',socialPublisherRoutes);
app.use('/api/social-media', socialMediaRoutes);
app.use('/api/social-gallery',socialGalleryAdminRoutes);
app.use('/api/meta-api',metaApiRoutes);
app.use('/api/meta-review',metaReviewRoutes);
app.use('/api/public/meta-review',metaReviewPublicRoutes);
app.use('/api/public/social-feeds',socialGalleryPublicRoutes);
app.use('/api/rolePagePermissions', rolePagePermissionRoutes);
app.use('/api/roleModulePermissions', roleModulePermissionRoutes);
app.use('/api/accessControl', accessControlRoutes);
app.use('/api/ecwid', ecwidRoutes);
app.use('/api/finance', financeRouter);

app.use(errorMiddleware);

app.get('/', (req: Request, res: Response) => {
  res.send('OmniLodge Backend API');
});

const PORT: number = parseInt(process.env.PORT || '3001');

defineAssociations();

async function bootstrap(): Promise<void> {
  try {
    const shouldAlterSchema = resolveDatabaseSyncBoolean(getConfigValue('DB_SYNC_ALTER'), false);
    const shouldSkipDbSync = resolveDatabaseSyncBoolean(getConfigValue('SKIP_DB_SYNC'), false);
    const shouldSeedAccessControl = resolveDatabaseSyncBoolean(getConfigValue('SEED_ACCESS_CONTROL'), false);
    const runtimePolicy = buildApplicationRuntimeModePolicy({
      value: process.env.APP_RUNTIME_MODE,
      nodeEnv: process.env.NODE_ENV,
      skipDbSync: shouldSkipDbSync,
      alterSchema: shouldAlterSchema,
      seedAccessControl: shouldSeedAccessControl,
      backgroundJobsEnabled: process.env.DISABLE_BACKGROUND_JOBS !== 'true',
    });

    assertDatabaseSyncPolicy({
      nodeEnv: process.env.NODE_ENV,
      skipDbSync: shouldSkipDbSync,
      alterSchema: shouldAlterSchema,
    });

    if (shouldAlterSchema) {
      logger.warn('DB_SYNC_ALTER=true: sequelize.sync will attempt to alter existing tables. Prefer running migrations instead.');
    }

    const syncOptions = { force: false, alter: shouldAlterSchema } as const;

    if (shouldSkipDbSync) {
      await sequelize.authenticate();
      logger.info('[database] SKIP_DB_SYNC=true: skipping sequelize.sync (ensure migrations are up-to-date).');
    } else {
      logger.info(`Synchronizing database schema (alter=${shouldAlterSchema})`);
      await sequelize.sync(syncOptions);
    }

    if (runtimePolicy.allowStartupMutations) {
      try {
        await initializeConfigRegistry();
      } catch (error) {
        logger.warn('[config] Failed to initialize config registry', error);
      }

      try {
        await ensureMessageCenterAccessControl();
        await ensureAffiliateAccessControl();
        await ensurePartnerAccessControl();
      } catch (error) {
        logger.warn('[access-control] Failed to ensure affiliate access control records', error);
      }

      try {
        const seedResult = await runSeedOnce({
          seedKey: 'booking-utm-catalog',
          runType: 'auto',
          run: () => seedBookingUtmCatalogFromExistingBookings(),
        });
        if (seedResult.skipped) {
          logger.info('[affiliate-utm] Booking UTM catalog seed skipped (already run)');
        } else {
          logger.info('[affiliate-utm] Booking UTM catalog seed completed', {
            seededCount: seedResult.seededCount,
            details: seedResult.details ?? null,
          });
        }
      } catch (error) {
        logger.warn('[affiliate-utm] Failed to seed booking UTM catalog', error);
      }

      if (shouldSeedAccessControl) {
        try {
          await initializeAccessControl();
        } catch (seedError) {
          logger.error('Failed to initialize access control data', seedError);
        }
      } else {
        logger.info('[access-control] Skipping initialization (set SEED_ACCESS_CONTROL=true to enable seeding).');
      }
    } else {
      logger.info('[runtime] Deployment candidate: startup mutations are disabled.');
    }

    setDiagnosticGroupLimitProvider(() => getConfigValue(DIAGNOSTIC_GROUP_LIMIT_KEY));
    if (runtimePolicy.allowStartupMutations) await startSystemManagementAuthority();
    if (process.env.NODE_ENV === 'production') {
      app.set('trust proxy', resolveProductionTrustProxyHops(process.env.TRUST_PROXY_HOPS));
      const server = app.listen(PORT, '127.0.0.1', () => {
        logger.info(`backend listening on http://127.0.0.1:${PORT}`);
        if (runtimePolicy.allowStartupMutations) {
          startBackendMemoryGuard({
            readPolicy: () => ({
              enabled: getConfigValue(BACKEND_MEMORY_RECOVERY_ENABLED_KEY) === true,
              limitMb: getConfigValue(BACKEND_MEMORY_LIMIT_KEY),
            }),
            refreshConfiguration: () => refreshConfigCacheKeys([
              BACKEND_MEMORY_RECOVERY_ENABLED_KEY, BACKEND_MEMORY_LIMIT_KEY, DIAGNOSTIC_GROUP_LIMIT_KEY,
            ]),
            onRefreshError: () => logger.warn('[memory-recovery] Configuration refresh failed; retaining the last known policy.'),
            onRestart: (event) => {
              logger.error(`[memory-recovery] Backend memory ${event.measuredMb} MiB exceeds ${event.limitMb} MiB for ${event.consecutiveSamples} checks; draining before PM2 recovery.`);
              drainBackendForMemoryRecovery({ server, closeDatabase: () => sequelize.close(), exit: (code) => process.exit(code) });
            },
          });
        }
        if (runtimePolicy.allowBackgroundJobs) {
          startApplicationBackgroundJobs();
        } else {
          logger.info('[runtime] Deployment candidate: background jobs are disabled.');
        }
      });
    } else {
      app.listen(PORT, process.env.HOST || '0.0.0.0', () => {
        logger.info(`Server is running on port ${PORT}`);
        if (runtimePolicy.allowBackgroundJobs) {
          startApplicationBackgroundJobs();
        } else {
          logger.info('[runtime] Background jobs are disabled for this process.');
        }
      });
    }
  } catch (err) {
    // The helper fsyncs a redacted fatal event before terminating nonzero.
    // Its fatal marker also prevents the exit listener from adding a duplicate.
    terminateAfterBootstrapFailure(err, {
      beforeExit: (startupError) => {
        if (err instanceof ValidationError) {
          logger.error(`[startup-fatal] Validation error: ${JSON.stringify(err.errors, null, 2)}`);
        } else {
          logger.error('[startup-fatal] Database synchronization failed', startupError);
        }
      },
    });
  }
}

// Observing (rather than handling) uncaught exceptions preserves Node's normal
// fatal-exit behavior so PM2 can restart a compromised process.
process.on('uncaughtExceptionMonitor', (error, origin) => {
  captureProcessErrorSafe(
    origin === 'unhandledRejection' ? 'unhandled_rejection' : 'uncaught_exception',
    error,
  );
});
process.on('warning', (warning) => {
  captureProcessErrorSafe('runtime_warning', warning);
});
process.on('exit', (code) => {
  captureAbnormalProcessExitSafe(code);
});

void bootstrap();


