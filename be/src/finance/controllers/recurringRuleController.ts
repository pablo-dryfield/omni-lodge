import { Request, Response } from 'express';
import { ZodError } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { getVerifiedMcpWriteContext } from '../../services/mcp/delegation.js';
import { financeRecurringPreviewInput, type FinanceRecurringPreviewInput } from '../../services/mcp/financeRecurringSchemas.js';
import { executeRecurringWorkflow, previewRecurringWorkflow } from '../services/recurringWorkflowService.js';
import { hasModuleActionPermission } from '../../middleware/authorizationMiddleware.js';
import { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import FinanceAccount from '../models/FinanceAccount.js';
import FinanceCategory from '../models/FinanceCategory.js';
import FinanceClient from '../models/FinanceClient.js';
import FinanceRecurringRule from '../models/FinanceRecurringRule.js';
import FinanceVendor from '../models/FinanceVendor.js';
import {
  createFinanceRecurringRule,
  deleteFinanceRecurringRule,
  executeRecurringRules,
  listFinanceRecurringRuleOccurrences,
  postFinanceRecurringRuleOccurrence,
  updateFinanceRecurringRule,
  voidFinanceRecurringRuleOccurrence,
} from '../services/recurringRuleService.js';

function requireActor(req: AuthenticatedRequest): number {
  const actorId = req.authContext?.id;
  if (!actorId) {
    throw new HttpError(401, 'Missing authenticated user');
  }
  return actorId;
}

function positiveId(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new HttpError(400, `${label} must be a positive integer`);
  }
  return parsed;
}

function handleRecurringError(res: Response, error: unknown): void {
  if (error instanceof HttpError) {
    res.status(error.status).json([{ message: error.message }]);
    return;
  }
  res.status(500).json([{ message: error instanceof Error ? error.message : String(error) }]);
}

export const previewRecurringRule = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = requireActor(req as AuthenticatedRequest), input = financeRecurringPreviewInput.parse(req.body);
    const recurringActions = input.mode === 'create' ? ['create'] : input.mode === 'delete' ? ['view','delete'] : ['view','update'];
    for (const action of recurringActions) if (!(await hasModuleActionPermission(req as AuthenticatedRequest, 'finance-recurring', action))) throw new HttpError(403, 'Forbidden');
    if (input.mode === 'post' || input.mode === 'void') for (const action of ['view','update']) {
      if (!(await hasModuleActionPermission(req as AuthenticatedRequest, 'finance-transactions', action))) throw new HttpError(403, 'Forbidden');
    }
    res.status(200).json(await previewRecurringWorkflow(input, actorId));
  } catch (error) {
    if (error instanceof HttpError) handleRecurringError(res, error);
    else if (error instanceof ZodError) res.status(400).json([{ message: error.message }]);
    else handleRecurringError(res, error);
  }
};

async function respondMcpRecurringWrite(req: Request, res: Response, mode: FinanceRecurringPreviewInput['mode']): Promise<boolean> {
  const capability = mode === 'post' || mode === 'void' ? `finance.recurring_occurrences.${mode}` : `finance.recurring_rules.${mode}`;
  const context = getVerifiedMcpWriteContext(req, capability);
  if (!context) return false;
  const { expectedSourceDigest, mcpDraftId, mcpReason, ...editable } = req.body ?? {};
  if (!['create','update'].includes(mode) && Object.keys(editable).length) throw new HttpError(400, 'This recurring action has no editable body fields.');
  const selection = mode === 'create' ? { mode, data: editable }
    : mode === 'update' ? { mode, ruleId: positiveId(req.params.id, 'Recurring rule ID'), changes: editable }
    : mode === 'delete' ? { mode, ruleId: positiveId(req.params.id, 'Recurring rule ID') }
    : { mode, ruleId: positiveId(req.params.id, 'Recurring rule ID'), transactionId: positiveId(req.params.transactionId, 'Transaction ID') };
  const result = await executeRecurringWorkflow(context, financeRecurringPreviewInput.parse(selection),
    { sourceDigest: expectedSourceDigest, draftId: mcpDraftId, reason: mcpReason });
  if (result.status === 204) res.status(204).send(); else res.status(result.status).json(result.data);
  return true;
}

export const listRecurringRules = async (_req: Request, res: Response): Promise<void> => {
  try {
    const rules = await FinanceRecurringRule.findAll({
      order: [['createdAt', 'DESC']],
    });
    res.status(200).json(rules);
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const getRecurringWorkspaceBootstrap = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [rules, accounts, categories, vendors, clients] = await Promise.all([
      FinanceRecurringRule.findAll({ order: [['createdAt', 'DESC']] }),
      FinanceAccount.findAll({ order: [['name', 'ASC']] }),
      FinanceCategory.findAll({
        order: [['kind', 'ASC'], ['parentId', 'ASC'], ['name', 'ASC']],
      }),
      FinanceVendor.findAll({ order: [['name', 'ASC']] }),
      FinanceClient.findAll({ order: [['name', 'ASC']] }),
    ]);
    res.status(200).json({ rules, accounts, categories, vendors, clients });
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const getRecurringRule = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = positiveId(req.params.id, 'Recurring rule ID');
    const rule = await FinanceRecurringRule.findByPk(id);
    if (!rule) {
      throw new HttpError(404, 'Recurring rule not found');
    }
    res.status(200).json(rule);
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const createRecurringRule = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = requireActor(req as AuthenticatedRequest);
    if (await respondMcpRecurringWrite(req, res, 'create')) return;
    const rule = await createFinanceRecurringRule(req.body, actorId);
    res.status(201).json(rule);
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const updateRecurringRule = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = requireActor(req as AuthenticatedRequest);
    if (await respondMcpRecurringWrite(req, res, 'update')) return;
    const id = positiveId(req.params.id, 'Recurring rule ID');
    const updated = await updateFinanceRecurringRule(id, req.body, actorId);
    res.status(200).json(updated);
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const deleteRecurringRule = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = requireActor(req as AuthenticatedRequest);
    if (await respondMcpRecurringWrite(req, res, 'delete')) return;
    const id = positiveId(req.params.id, 'Recurring rule ID');
    await deleteFinanceRecurringRule(id, actorId);
    res.status(204).send();
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const executeRecurringRulesHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = requireActor(req as AuthenticatedRequest);
    const result = await executeRecurringRules(actorId);
    res.status(200).json(result);
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const listRecurringRuleOccurrences = async (req: Request, res: Response): Promise<void> => {
  try {
    const ruleId = positiveId(req.params.id, 'Recurring rule ID');
    const result = await listFinanceRecurringRuleOccurrences(ruleId, {
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.status(200).json(result);
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const postRecurringRuleOccurrence = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = requireActor(req as AuthenticatedRequest);
    if (await respondMcpRecurringWrite(req, res, 'post')) return;
    const ruleId = positiveId(req.params.id, 'Recurring rule ID');
    const transactionId = positiveId(req.params.transactionId, 'Transaction ID');
    const result = await postFinanceRecurringRuleOccurrence(ruleId, transactionId, actorId);
    res.status(200).json(result);
  } catch (error) {
    handleRecurringError(res, error);
  }
};

export const voidRecurringRuleOccurrence = async (req: Request, res: Response): Promise<void> => {
  try {
    const actorId = requireActor(req as AuthenticatedRequest);
    if (await respondMcpRecurringWrite(req, res, 'void')) return;
    const ruleId = positiveId(req.params.id, 'Recurring rule ID');
    const transactionId = positiveId(req.params.transactionId, 'Transaction ID');
    const result = await voidFinanceRecurringRuleOccurrence(ruleId, transactionId, actorId);
    res.status(200).json(result);
  } catch (error) {
    handleRecurringError(res, error);
  }
};
