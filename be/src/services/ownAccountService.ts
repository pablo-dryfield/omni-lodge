import bcrypt from 'bcryptjs';
import { UniqueConstraintError } from 'sequelize';
import sequelize from '../config/database.js';
import User from '../models/User.js';
import HttpError from '../errors/HttpError.js';
import { deleteProfilePhoto, storeProfilePhoto, type StoreProfilePhotoResult } from './profilePhotoStorageService.js';
import { validateStaffPayoutReceiptPhoto } from './staffPayoutReceiptValidation.js';
import logger from '../utils/logger.js';

const profileFields = ['username', 'firstName', 'lastName', 'email', 'phone', 'countryOfCitizenship', 'dateOfBirth', 'preferredPronouns', 'whatsappHandle'] as const;
const attributes = ['id', ...profileFields, 'profilePhotoPath', 'updatedAt', 'status', 'approved'];
const allowedFields = new Set<string>([...profileFields, 'password', 'removeProfilePhoto', 'version']);

function projection(user: User) {
  return { id: user.id, ...Object.fromEntries(profileFields.map(field => [field, user.get(field)])),
    updatedAt: user.updatedAt.toISOString(), version: user.updatedAt.toISOString(),
    hasStoredProfilePhoto: Boolean(user.profilePhotoPath?.trim()),
    profilePhotoVersion: user.profilePhotoPath?.trim() ? `${user.id}-${user.updatedAt.getTime()}` : null };
}

export async function getOwnAccount(actorId: number) {
  const user = await User.findByPk(actorId, { attributes });
  if (!user || !user.status || !user.approved) throw new HttpError(403, 'Your account is unavailable.');
  return projection(user);
}

function parseChanges(body: unknown): { values: Record<string, unknown>; version: string; removePhoto: boolean } {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowedFields.has(key))) {
    throw new HttpError(400, 'Only your basic details, contact details, photo and password can be changed here.');
  }
  const data = body as Record<string, unknown>;
  if (typeof data.version !== 'string' || !data.version) throw new HttpError(400, 'Reload your account before saving.');
  const values: Record<string, unknown> = {};
  for (const field of profileFields) {
    if (!(field in data)) continue;
    const raw = data[field];
    if (raw !== null && typeof raw !== 'string') throw new HttpError(400, `Invalid ${field}.`);
    const value = typeof raw === 'string' ? raw.trim() : '';
    const required = ['username', 'firstName', 'lastName', 'email'].includes(field);
    const limit = field === 'username' ? 50 : field === 'email' ? 254 : 100;
    if ((required && !value) || value.length > limit || (field === 'username' && value.length < 3)) throw new HttpError(400, `Invalid ${field}.`);
    if (field === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new HttpError(400, 'Enter a valid email address.');
    if (['phone', 'whatsappHandle'].includes(field) && value && !/^\+[1-9]\d{6,14}$/.test(value)) throw new HttpError(400, 'Use an international phone number starting with +.');
    if (field === 'dateOfBirth' && value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw new HttpError(400, 'Enter a valid date of birth.');
    values[field] = field === 'email' ? value.toLowerCase() : value || null;
  }
  if ('password' in data) {
    if (typeof data.password !== 'string' || data.password.length < 8 || Buffer.byteLength(data.password, 'utf8') > 72) throw new HttpError(400, 'Use a password of at least 8 characters and no more than 72 bytes.');
    values.password = data.password;
  }
  if ('removeProfilePhoto' in data && ![true, false, 'true', 'false'].includes(data.removeProfilePhoto as boolean | string)) throw new HttpError(400, 'Invalid photo option.');
  return { values, version: data.version, removePhoto: data.removeProfilePhoto === true || data.removeProfilePhoto === 'true' };
}

async function discardUnreferencedPhoto(path: string | null | undefined): Promise<void> {
  if (!path) return;
  try { if (await User.count({ where: { profilePhotoPath: path } }) === 0) await deleteProfilePhoto(path); }
  catch { logger.warn('[own-account] Photo cleanup requires review.'); }
}

export async function saveOwnAccount(actorId: number, body: unknown, photo?: Express.Multer.File) {
  const parsed = parseChanges(body);
  const before = await User.findByPk(actorId, { attributes });
  if (!before || !before.status || !before.approved) throw new HttpError(403, 'Your account is unavailable.');
  if (before.updatedAt.toISOString() !== parsed.version) throw new HttpError(409, 'Your account changed. Reload it before saving.');
  if (photo && parsed.removePhoto) throw new HttpError(400, 'Choose a new photo or remove the current photo.');
  if (photo) {
    try { validateStaffPayoutReceiptPhoto(photo); }
    catch { throw new HttpError(400, 'Upload a valid JPG, PNG, WebP, HEIC or HEIF image up to 10 MB.'); }
  }
  if (typeof parsed.values.password === 'string') parsed.values.password = await bcrypt.hash(parsed.values.password, 10);
  let uploaded: StoreProfilePhotoResult | null = null;
  let previousPath: string | null = null;
  try {
    if (photo) uploaded = await storeProfilePhoto({ userId: actorId, originalName: photo.originalname, mimeType: photo.mimetype, data: photo.buffer });
    const result = await sequelize.transaction(async transaction => {
      const user = await User.findByPk(actorId, { attributes, transaction, lock: transaction.LOCK.UPDATE });
      if (!user || !user.status || !user.approved) throw new HttpError(403, 'Your account is unavailable.');
      if (user.updatedAt.toISOString() !== parsed.version) throw new HttpError(409, 'Your account changed. Reload it before saving.');
      if (uploaded || parsed.removePhoto) {
        previousPath = user.profilePhotoPath;
        parsed.values.profilePhotoPath = uploaded?.relativePath ?? null;
        parsed.values.profilePhotoUrl = uploaded?.driveWebViewLink ?? null;
      }
      if (Object.keys(parsed.values).length) await user.update({ ...parsed.values, updatedBy: actorId }, { transaction });
      return projection(user);
    });
    if (previousPath && previousPath !== uploaded?.relativePath) await discardUnreferencedPhoto(previousPath);
    return result;
  } catch (error) {
    if (uploaded) await discardUnreferencedPhoto(uploaded.relativePath);
    if (error instanceof UniqueConstraintError) throw new HttpError(409, 'That username or email is already in use.');
    throw error;
  }
}
