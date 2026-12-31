import type { Request, Response } from 'express';
import { QueryTypes, Transaction, type Model, type ModelStatic } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import { jsonDigest } from '../../utils/canonicalJson.js';
import { getVerifiedMcpWriteContext } from '../../services/mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../../services/mcp/businessReceipts.js';
import { recordFinanceAuditLog } from './auditLogService.js';

type Action = 'create' | 'update' | 'delete';
type Definition = {
  resource: 'accounts' | 'categories' | 'vendors' | 'clients' | 'budgets';
  entity: string;
  label: string;
  model: ModelStatic<Model>;
  validate?: (body: Record<string, unknown>, transaction?: Transaction) => Promise<Record<string, unknown>>;
};
export const financeDirectoryDigest = (row: unknown): string => jsonDigest(JSON.parse(JSON.stringify(row)));

/** Ordinary UI mutations retain their existing response, audit and validation.
 * A verified MCP write additionally locks the reviewed revision and commits its
 * native finance audit and recovery receipt in the same transaction. */
export function financeDirectoryMutationHandler(definition: Definition, action: Action) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const capability = `finance.${definition.resource}.${action}`;
      const context = getVerifiedMcpWriteContext(req, capability);
      const supplied = (req.body ?? {}) as Record<string, unknown>;
      const { expectedRecordDigest, mcpReason, mcpDraftId, ...reviewedData } = supplied;
      const body = context ? reviewedData : supplied;
      const apply = async (transaction?: Transaction): Promise<Model | number | null> => {
        const options = transaction ? { transaction } : {};
        let before: Model | null = null;
        const draftId = typeof mcpDraftId === 'string' ? mcpDraftId.toLowerCase() : '';
        const draftBinding = context ? { company: context.companyId, user: context.userId, resource: definition.resource, draft: draftId } : null;
        if (context && action === 'create') {
          if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(draftId)) throw new HttpError(400, 'A stable finance creation draft UUID is required.');
          await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `mcp-finance-directory:${context.companyId}:${context.userId}:${definition.resource}:${draftId}` }, transaction });
          const [existing] = await sequelize.query('SELECT operation_id FROM mcp_finance_directory_drafts WHERE company_id=:company AND user_id=:user AND resource=:resource AND draft_id=:draft', { replacements: draftBinding!, type: QueryTypes.SELECT, transaction });
          if (existing) throw new HttpError(409, 'This finance draft was already created. Recover its original operation instead of creating it again.');
        }
        if (context && action !== 'create') {
          if (typeof expectedRecordDigest !== 'string' || !/^[a-f0-9]{64}$/.test(expectedRecordDigest)) {
            throw new HttpError(400, 'A reviewed finance record revision is required.');
          }
          before = await definition.model.findByPk(req.params.id, { ...options, lock: transaction!.LOCK.UPDATE });
          if (!before) throw new HttpError(404, `${definition.label} not found`);
          if (financeDirectoryDigest(before) !== expectedRecordDigest) throw new HttpError(409, 'This finance record changed. Review a new preview.');
        }
        const beforeData = before?.toJSON() as Record<string, unknown> | undefined;
        const data = action === 'delete' ? {} : definition.validate ? await definition.validate(body, transaction) : body;
        let result: Model | number | null;
        if (action === 'create') result = transaction ? await definition.model.create(data, options) : await definition.model.create(data);
        else if (action === 'update') {
          const [count] = await definition.model.update(data, { where: { id: req.params.id }, ...options });
          result = count ? transaction ? await definition.model.findByPk(req.params.id, options) : await definition.model.findByPk(req.params.id) : null;
        } else result = await definition.model.destroy({ where: { id: req.params.id }, ...options });
        if (!result) {
          if (context) throw new HttpError(404, `${definition.label} not found`);
          return null;
        }
        const afterData = typeof result === 'number' ? null : result.toJSON() as Record<string, unknown>;
        const recordId = action === 'create' && typeof result !== 'number' ? Number((result as Model & { id: number }).id) : Number(req.params.id);
        if (context && action === 'create') await sequelize.query(`INSERT INTO mcp_finance_directory_drafts(company_id,user_id,resource,draft_id,operation_id,record_id)
          VALUES(:company,:user,:resource,:draft,:operation,:record)`, { replacements: { ...draftBinding, operation: context.operationId, record: recordId }, transaction });
        await recordFinanceAuditLog({
          entity: definition.entity, entityId: recordId,
          action, performedBy: (req as { authContext?: { id?: number } }).authContext?.id ?? null,
          ...(action === 'create' ? { changes: afterData } : action === 'update' ? { changes: data } : {}),
          ...(context ? { metadata: { before: beforeData ?? null, after: afterData, reason: mcpReason, operationId: context.operationId } } : {}),
          ...options,
        });
        if (context) await recordMcpBusinessReceipt(context, { status: action === 'create' ? 201 : action === 'delete' ? 204 : 200,
          data: action === 'delete' ? null : afterData }, transaction!);
        return result;
      };
      const result = context ? await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async transaction => {
        await beginMcpBusinessMutation(context, transaction);
        return apply(transaction);
      }) : await apply();
      if (!result) { res.status(404).json([{ message: `${definition.label} not found` }]); return; }
      if (action === 'delete') res.status(204).send();
      else res.status(action === 'create' ? 201 : 200).json(result);
    } catch (error) {
      res.status(error instanceof HttpError ? error.status : 500).json([{ message: (error as Error).message }]);
    }
  };
}
