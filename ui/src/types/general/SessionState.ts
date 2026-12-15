export type SessionStaffType =
  | 'volunteer'
  | 'long_term'
  | 'assistant_manager'
  | 'manager'
  | 'guide';

export type SessionState = {
  affiliatePartner?: { partnerId: number; name: string } | null;
  user: string;
  authenticated: boolean;
  checkingSession: boolean;
  loggedUserId: number;
  roleSlug?: string | null;
  roleName?: string | null;
  userTypeId?: number | null;
  staffType: SessionStaffType | null;
  firstName?: string | null;
  lastName?: string | null;
  hasStoredProfilePhoto: boolean;
  profilePhotoVersion?: string | null;
  notificationInboxPollingEnabled: boolean;
  badgeCampaignBaseUrl: string | null;
  error: string | null;
};

export type SessionResponse = {
  affiliatePartner?: { partnerId: number; name: string } | null;
  authenticated: boolean;
  userId: number;
  firstName?: string | null;
  lastName?: string | null;
  roleSlug?: string | null;
  roleName?: string | null;
  userTypeId?: number | null;
  staffType?: SessionStaffType | null;
  hasStoredProfilePhoto?: boolean;
  profilePhotoVersion?: string | null;
  notificationInboxPollingEnabled?: boolean;
  badgeCampaignBaseUrl?: string | null;
};
