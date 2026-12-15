import axios from '../utils/axiosInstance';
import { apiErrorMessage } from '../utils/apiErrorMessage';
import type { User } from '../types/users/User';

export type OwnAccount = Partial<User> & { id: number; version: string; hasStoredProfilePhoto: boolean; profilePhotoVersion: string | null };
const accountError = (error: unknown): Error => {
  return new Error(apiErrorMessage(error, 'Unable to save or load your account. Please retry.'));
};
export const fetchOwnAccount = async (): Promise<OwnAccount> => {
  try { return (await axios.get<OwnAccount>('/session/account')).data; }
  catch (error) { throw accountError(error); }
};
export async function updateOwnAccount(data: Partial<User> | FormData | { removeProfilePhoto: boolean }, version: string): Promise<OwnAccount> {
  if (data instanceof FormData) data.set('version', version);
  try { return (await axios.put<OwnAccount>('/session/account', data instanceof FormData ? data : { ...data, version })).data; }
  catch (error) { throw accountError(error); }
}
