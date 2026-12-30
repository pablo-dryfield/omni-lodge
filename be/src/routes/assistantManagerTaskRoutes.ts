import express, { Router } from 'express';
import { listAutomationTasks, updateAutomationTask, refreshAutomationTasks, saveAutomationRules, getAutomationTaskReassignment, getStaffTaskReassignmentReview } from '../controllers/taskAutomationController.js';
import multer from 'multer';
import authMiddleware from '../middleware/authMiddleware.js';
import { requireRoles } from '../middleware/authorizationMiddleware.js';
import {
  listTaskTemplates,
  getTaskCerebroLinkOptions,
  getTaskCerebroLinkItemDetail,
  createTaskTemplate,
  bulkUpdateTaskTemplateOptions,
  updateTaskTemplate,
  deleteTaskTemplate,
  listTaskAssignments,
  createTaskAssignment,
  bulkCreateTaskAssignments,
  updateTaskAssignment,
  deleteTaskAssignment,
  listTaskLogs,
  generateTaskLogsForRange,
  previewTaskLogsForRange,
  clearTaskLogsForRange,
  syncTaskLogsWithCurrentTemplateConfig,
  updateTaskLogStatus,
  deleteTaskLog,
  createManualTaskLog,
  downloadTaskLogEvidenceImage,
  manageTaskLog,
  updateTaskLogMeta,
  uploadTaskLogEvidenceImage,
  getTaskPlannerBootstrap,
} from '../controllers/assistantManagerTaskController.js';
import {
  deleteTaskPushSubscription,
  getTaskPushConfig,
  sendTaskPushTestNotification,
  upsertTaskPushSubscription,
} from '../controllers/assistantManagerTaskPushController.js';

const router: Router = express.Router();
const managerGuard = requireRoles(['admin', 'owner', 'manager', 'assistant-manager']);
const upload = multer({ storage: multer.memoryStorage() });
router.get('/automations/tasks', authMiddleware, managerGuard, listAutomationTasks);
router.get('/automations/tasks/:id/reassignment', authMiddleware, managerGuard, getAutomationTaskReassignment);
router.get('/automations/tasks/:id/staff-reassignment-review', authMiddleware, managerGuard, getStaffTaskReassignmentReview);
router.patch('/automations/tasks/:id', authMiddleware, managerGuard, updateAutomationTask);
router.post('/automations/synchronize', authMiddleware, managerGuard, refreshAutomationTasks);
router.put('/automations/rules', authMiddleware, managerGuard, saveAutomationRules);

router.get('/bootstrap', authMiddleware, managerGuard, getTaskPlannerBootstrap);
router.get('/templates', authMiddleware, managerGuard, listTaskTemplates);
router.get('/cerebro-links/options', authMiddleware, managerGuard, getTaskCerebroLinkOptions);
router.get('/cerebro-links/item', authMiddleware, managerGuard, getTaskCerebroLinkItemDetail);
router.post('/templates', authMiddleware, managerGuard, createTaskTemplate);
router.patch('/templates/bulk-options', authMiddleware, managerGuard, bulkUpdateTaskTemplateOptions);
router.put('/templates/:id', authMiddleware, managerGuard, updateTaskTemplate);
router.delete('/templates/:id', authMiddleware, managerGuard, deleteTaskTemplate);

router.get('/templates/:id/assignments', authMiddleware, managerGuard, listTaskAssignments);
router.post('/templates/:id/assignments', authMiddleware, managerGuard, createTaskAssignment);
router.post('/templates/assignments/bulk', authMiddleware, managerGuard, bulkCreateTaskAssignments);
router.put('/templates/:id/assignments/:assignmentId', authMiddleware, managerGuard, updateTaskAssignment);
router.delete('/templates/:id/assignments/:assignmentId', authMiddleware, managerGuard, deleteTaskAssignment);

router.get('/logs', authMiddleware, managerGuard, listTaskLogs);
router.post('/logs/generate-preview', authMiddleware, managerGuard, previewTaskLogsForRange);
router.post('/logs/generate', authMiddleware, managerGuard, generateTaskLogsForRange);
router.post('/logs/clear', authMiddleware, managerGuard, clearTaskLogsForRange);
router.post('/logs/sync-template-config', authMiddleware, managerGuard, syncTaskLogsWithCurrentTemplateConfig);
router.put('/logs/:id', authMiddleware, managerGuard, updateTaskLogStatus);
router.delete('/logs/:id', authMiddleware, managerGuard, deleteTaskLog);
router.post('/logs/manual', authMiddleware, managerGuard, createManualTaskLog);
router.patch('/logs/:id/manage', authMiddleware, managerGuard, manageTaskLog);
router.patch('/logs/:id/meta', authMiddleware, managerGuard, updateTaskLogMeta);
router.post('/logs/:id/evidence-files', authMiddleware, managerGuard, upload.single('file'), uploadTaskLogEvidenceImage);
router.get('/logs/:id/evidence-files/:itemId/download', authMiddleware, managerGuard, downloadTaskLogEvidenceImage);

router.get('/push/config', authMiddleware, managerGuard, getTaskPushConfig);
router.put('/push/subscription', authMiddleware, managerGuard, upsertTaskPushSubscription);
router.delete('/push/subscription', authMiddleware, managerGuard, deleteTaskPushSubscription);
router.post('/push/test', authMiddleware, managerGuard, sendTaskPushTestNotification);

export default router;
