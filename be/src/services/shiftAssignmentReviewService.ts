import { Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import ScheduleWeek from '../models/ScheduleWeek.js';
import ShiftInstance from '../models/ShiftInstance.js';
import ShiftAssignment from '../models/ShiftAssignment.js';
import ShiftTemplate from '../models/ShiftTemplate.js';
import ShiftType from '../models/ShiftType.js';
import User from '../models/User.js';
import StaffProfile from '../models/StaffProfile.js';
import Availability from '../models/Availability.js';
import ShiftRole from '../models/ShiftRole.js';
import UserShiftRole from '../models/UserShiftRole.js';
import { resultDigest } from '../utils/canonicalJson.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { reviewedAssignmentsSchema } from '../utils/reviewedAssignments.js';
const sortedIds = (values: number[]) => [...new Set(values)].sort((a,b) => a-b);
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

/** Captures the business sources used by the existing assignment service. No
 * temporary inserts, export creation, owner synchronization or notifications.
 * A reviewed batch is deliberately restricted to one existing schedule week. */
export async function assignmentReviewSource(raw: unknown, transaction: Transaction, lock = false) {
  const parsed = reviewedAssignmentsSchema.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, 'Provide a non-empty, valid staff assignment batch.');
  // Callers refresh the live limit before opening their transaction, so a busy
  // pool never needs a second connection while holding the reviewed source locks.
  const limit = Number(getConfigValue('SCHED_ASSIGNMENT_REVIEW_LIMIT') ?? 100);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new HttpError(503, 'The assignment review limit is not configured correctly.');
  if (parsed.data.length > limit) throw new HttpError(413, `Review at most ${limit} assignments at a time.`);
  const proposals = parsed.data;
  const instanceIds = sortedIds(proposals.map(p => p.shiftInstanceId));
  const userIds = sortedIds(proposals.map(p => p.userId));
  const initial = await ShiftInstance.findAll({where:{id:instanceIds},attributes:['id','scheduleWeekId'],transaction});
  if (initial.length !== instanceIds.length) throw new HttpError(404, 'A selected shift no longer exists.');
  const weekIds = sortedIds(initial.map(row => row.scheduleWeekId));
  if (weekIds.length !== 1) throw new HttpError(400, 'Review assignments for one schedule week at a time.');
  const locked = lock ? {lock:transaction.LOCK.UPDATE} : {};
  // Parent locks fence concurrent FK inserts; row locks fence updates/deletes.
  // Deterministic order is also used by both preview and execution snapshots.
  const weeks = await ScheduleWeek.findAll({where:{id:weekIds},order:[['id','ASC']],transaction,...locked});
  if (weeks.length !== 1) throw new HttpError(404, 'The schedule week no longer exists.');
  const users = await User.findAll({where:{id:userIds},attributes:['id','firstName','lastName','status','arrivalDate','departureDate'],order:[['id','ASC']],transaction,...locked});
  const instances = await ShiftInstance.findAll({where:{scheduleWeekId:weekIds},order:[['id','ASC']],transaction,...locked});
  if (instanceIds.some(instanceId => !instances.some(row => row.id === instanceId))) throw new HttpError(409, 'A shift moved to a different week. Prepare a new review.');
  const allInstanceIds = instances.map(row => row.id);
  const templates = await ShiftTemplate.findAll({where:{id:sortedIds(instances.flatMap(row => row.shiftTemplateId == null ? [] : [row.shiftTemplateId]))},order:[['id','ASC']],transaction,...locked});
  const types = await ShiftType.findAll({where:{id:sortedIds(instances.map(row => row.shiftTypeId))},order:[['id','ASC']],transaction,...locked});
  const roles = await ShiftRole.findAll({order:[['id','ASC']],transaction,...locked});
  const profiles = await StaffProfile.findAll({where:{userId:userIds},attributes:['userId','active','staffType','livesInAccom'],order:[['userId','ASC']],transaction,...locked});
  const roleLinks = await UserShiftRole.findAll({where:{userId:userIds},order:[['userId','ASC'],['shiftRoleId','ASC']],transaction,...locked});
  const availability = await Availability.findAll({where:{userId:userIds,scheduleWeekId:weekIds},order:[['id','ASC']],transaction,...locked});
  const assignments = await ShiftAssignment.findAll({where:{shiftInstanceId:allInstanceIds},order:[['id','ASC']],transaction,...locked});
  const source = plain({proposals,weeks,users,instances,templates,types,roles,profiles,roleLinks,availability,assignments});
  const fingerprint = resultDigest(source);
  return {fingerprint,source,proposals,week:weeks[0],users,instances,assignments};
}

export async function previewShiftAssignments(raw: unknown) {
  await refreshConfigCacheKeys(['SCHED_ASSIGNMENT_REVIEW_LIMIT']);
  return sequelize.transaction({isolationLevel:Transaction.ISOLATION_LEVELS.REPEATABLE_READ}, async transaction => {
    const review = await assignmentReviewSource(raw,transaction);
    if (review.week.state === 'published') throw new HttpError(400, 'Published weeks must be reopened before assignments can change.');
    return {
      expectedSnapshot:review.fingerprint,
      week:{id:review.week.id,year:review.week.year,isoWeek:review.week.isoWeek,state:review.week.state,timeZone:review.week.tz},
      proposed:review.proposals.map(proposal => {
        const user = review.users.find(row => row.id === proposal.userId);
        const shift = review.instances.find(row => row.id === proposal.shiftInstanceId)!;
        return {...proposal,staffName:user ? `${user.firstName} ${user.lastName}`.trim() : null,
          date:shift.date,timeStart:shift.timeStart,timeEnd:shift.timeEnd,
          existingAssignments:plain(review.assignments.filter(row => row.shiftInstanceId === shift.id))};
      }),
      effects:['The existing active-staff, role, stay, overlap, availability and slot checks run atomically when saving.',
        'A changed source rejects the reviewed action. No schedule is published and no staff notification is sent.'],
    };
  });
}
