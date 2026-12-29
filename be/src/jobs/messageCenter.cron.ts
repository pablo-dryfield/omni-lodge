import {
  processMessageQueue,
  refreshEmailResponses,
} from "../services/messageCenter/dispatch.js";
import { rows } from "../services/messageCenter/store.js";
import { getConfigValue } from "../services/configService.js";
import logger from "../utils/logger.js";
import { processMessageAutomations } from '../services/messageCenter/automationService.js';
import { processStaffInvitations } from '../services/messageCenter/staffInvitations.js';
import {processMetaInboxWebhooks} from '../services/messageCenter/metaInboxStore.js';
import {maintainMetaInbox,reconcileMetaInboxReplies} from '../services/messageCenter/metaInboxMaintenance.js';
let started = false,
  lastSync = 0,
  lastCleanup = 0;
export function startMessageCenterJob() {
  if (started || process.env.DISABLE_BACKGROUND_JOBS === "true") return;
  started = true;
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void (async () => {
      await processMessageQueue();
      if (getConfigValue("MESSAGE_CENTER_ENABLED") !== true) return;
      await processMetaInboxWebhooks().catch(()=>logger.warn('[meta-inbox] Message import failed; archived events remain available for the next processing pass.'));
      await reconcileMetaInboxReplies().catch(()=>logger.warn('[meta-inbox] Saved reply status could not be refreshed. No provider request was repeated.'));
      await processMessageAutomations();
      await (await import('../services/messageCenter/tshirtSizes.js')).processTshirtSizeRequests().catch(error => logger.warn('[tshirt-sizes] ' + (error instanceof Error ? error.message : 'Size request processing failed.')));
      await processStaffInvitations().catch(error => logger.warn('[staff-invitations] ' + (error instanceof Error ? error.message : 'Staff invitation scheduling failed.')));
      if (Date.now() - lastSync > 60000) {
        lastSync = Date.now();
        await refreshEmailResponses();
      }
      if (Date.now() - lastCleanup > 86400000) {
        lastCleanup = Date.now();
        const days = Number(
          getConfigValue("MESSAGE_CENTER_RETENTION_DAYS") ?? 180,
        );
        await maintainMetaInbox(days);
        await rows(
          "DELETE FROM message_center_campaigns WHERE status IN('completed','cancelled') AND updated_at<now()-make_interval(days=>:days)",
          { days },
        );
        await rows(
          "DELETE FROM message_center_conversations c WHERE last_message_at<now()-make_interval(days=>:days) AND NOT EXISTS(SELECT 1 FROM message_center_meta_outbox o WHERE o.conversation_id=c.id AND o.status IN('prepared','sending','unknown') AND o.reviewed_at IS NULL)",
          { days },
        );
        await rows(
          "DELETE FROM message_center_messages m WHERE occurred_at<now()-make_interval(days=>:days) AND NOT EXISTS(SELECT 1 FROM message_center_meta_outbox o WHERE o.conversation_id=m.conversation_id AND o.status IN('prepared','sending','unknown') AND o.reviewed_at IS NULL)",
          { days },
        );
      }
    })()
      .catch(() =>
        logger.warn(
          "[message-center] Background processing failed. Inspect Message Center delivery status.",
        ),
      )
      .finally(() => {
        busy = false;
      });
  }, 5000);
  timer.unref();
}
