import { z } from 'zod';
import { buildFinanceDirectoryCapabilities } from './financeDirectoryCapabilities.js';

export const financeBudgetCapabilities = buildFinanceDirectoryCapabilities([{
  resource: 'budgets', label: 'Finance monthly budget', activeFlag: false, defaults: {},
  data: z.strictObject({ period: z.string().regex(/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/),
    categoryId: z.number().int().positive().max(2147483647), currency: z.string().regex(/^[A-Z]{3}$/),
    amountMinor: z.number().int().min(-2147483648).max(2147483647) }),
  effects: ['Sets an existing Finance monthly budget target for one category and currency. Amounts are integer minor units, and the native month/category uniqueness and database references still apply.',
    'Budget changes affect target comparisons only. They do not create a transaction, pay an expense, alter a bank balance or execute a recurring rule.'],
}]);
