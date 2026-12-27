import { Op } from "sequelize";
import Page from "../../models/Page.js";
import Module from "../../models/Module.js";
import Action from "../../models/Action.js";
import ModuleAction from "../../models/ModuleAction.js";
import RolePagePermission from "../../models/RolePagePermission.js";
import RoleModulePermission from "../../models/RoleModulePermission.js";
import UserType from "../../models/UserType.js";
import User from "../../models/User.js";
import type { AuthenticatedRequest } from "../../types/AuthenticatedRequest.js";
import { hasModuleActionPermission } from "../../middleware/authorizationMiddleware.js";
import { getAllowedProductTypeIds } from "../productScopeService.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import HttpError from "../../errors/HttpError.js";

export const MESSAGE_CENTER_MODULE = "message-center-conversations";
export async function ensureMessageCenterAccessControl(): Promise<void> {
  const [page] = await Page.findOrCreate({
    where: { slug: "message-center" },
    defaults: {
      name: "Message Center",
      description: "Team email and WhatsApp conversations and broadcasts",
      status: true,
      sortOrder: 3,
    },
  });
  const [module] = await Module.findOrCreate({
    where: { slug: MESSAGE_CENTER_MODULE },
    defaults: {
      name: "Message Center",
      description:
        "Read conversations, send messages and manage recipient groups",
      componentRef: "MessageCenter",
      pageId: page.id,
      sortOrder: 1,
      status: true,
    },
  });
  const roles = await UserType.findAll({
    where: {
      slug: {
        [Op.in]: [
          "admin",
          "administrator",
          "owner",
          "manager",
          "assistant-manager",
          "assistant_manager",
        ],
      },
      status: true,
    },
  });
  for (const key of ["view", "create", "update", "delete"]) {
    const [action] = await Action.findOrCreate({
      where: { key },
      defaults: {
        name: key[0].toUpperCase() + key.slice(1),
        description: `${key} records`,
        isAssignable: true,
        status: true,
      },
    });
    await ModuleAction.findOrCreate({
      where: { moduleId: module.id, actionId: action.id },
      defaults: { enabled: true },
    });
    for (const role of roles) {
      await RolePagePermission.findOrCreate({
        where: { userTypeId: role.id, pageId: page.id },
        defaults: { canView: true, status: true },
      });
      await RoleModulePermission.findOrCreate({
        where: {
          userTypeId: role.id,
          moduleId: module.id,
          actionId: action.id,
        },
        defaults: { allowed: true, status: true },
      });
    }
  }
}
export async function assertMessageAccess(
  req: AuthenticatedRequest,
  action = "view",
): Promise<void> {
  await refreshConfigCacheKeys(["MESSAGE_CENTER_ENABLED"]);
  if (getConfigValue("MESSAGE_CENTER_ENABLED") !== true)
    throw new HttpError(503, "Message Center is disabled in Control Panel.");
  const actor = req.authContext;
  if (
    !actor?.id ||
    !actor.userTypeId ||
    (await getAllowedProductTypeIds(req)) !== null
  )
    throw new HttpError(
      403,
      "Message Center requires company-wide inbox access.",
    );
  const user = await User.findByPk(actor.id, {
    attributes: ["id", "status", "approved", "userTypeId"],
  });
  if (!user?.status || !user.approved || user.userTypeId !== actor.userTypeId)
    throw new HttpError(
      403,
      "Your account or role has changed. Sign in again.",
    );
  if (
    !(await UserType.findByPk(actor.userTypeId, { attributes: ["status"] }))
      ?.status
  )
    throw new HttpError(403, "Your account role is inactive.");
  const page = await Page.findOne({
    where: { slug: "message-center", status: true },
  });
  if (
    !page ||
    !(await RolePagePermission.findOne({
      where: {
        userTypeId: actor.userTypeId,
        pageId: page.id,
        status: true,
        canView: true,
      },
    })) ||
    !(await hasModuleActionPermission(req, MESSAGE_CENTER_MODULE, action))
  )
    throw new HttpError(
      403,
      "You do not have permission to use Message Center.",
    );
}
export async function requestForActor(
  actorId: number,
): Promise<AuthenticatedRequest> {
  const user = await User.findByPk(actorId, {
    attributes: ["id", "userTypeId", "status", "approved"],
  });
  if (!user?.userTypeId || !user.status || !user.approved)
    throw new HttpError(403, "The sender account is inactive.");
  const role = await UserType.findByPk(user.userTypeId, { attributes: ["slug", "status"] });
  if (!role?.status) throw new HttpError(403, "The sender account role is inactive.");
  return {
    authContext: { id: user.id, userTypeId: user.userTypeId, roleSlug: role.slug },
  } as AuthenticatedRequest;
}
