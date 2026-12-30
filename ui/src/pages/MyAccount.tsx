import { fetchOwnAccount, updateOwnAccount, type OwnAccount } from '../api/ownAccount';
import { isExternalPortalRole } from '../utils/externalPortalAccess';
import AccountSection from '../components/account/AccountSection';
import accountStyles from '../components/account/MyAccount.module.css';
import React, { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Avatar,
  Badge,
  Box,
  Button,
  Card,
  Container,
  FileInput,
  Group,
  LoadingOverlay,
  PasswordInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { IconAlertCircle, IconBriefcase, IconCamera, IconDeviceFloppy, IconIdBadge, IconPrinter, IconRefresh, IconShieldLock, IconUserCircle, IconUsersGroup } from "@tabler/icons-react";
import QRCode from "qrcode";

import { fetchUsers, sendUserBadgeToPrint, updateUser } from "../actions/userActions";
import { fetchUserTypes } from "../actions/userTypeActions";
import { fetchStaffProfiles } from "../actions/staffProfileActions";
import { setSessionProfilePhotoState, setUserState } from "../actions/sessionActions";
import { useShiftRoleAssignments, useShiftRoles } from "../api/shiftRoles";
import type { StaffProfile } from "../types/staffProfiles/StaffProfile";
import type { User } from "../types/users/User";
import type { UserType } from "../types/userTypes/UserType";
import type { ShiftRole } from "../types/shiftRoles/ShiftRole";
import type { UserShiftRoleAssignment } from "../types/shiftRoles/UserShiftRoleAssignment";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { compressImageFile } from "../utils/imageCompression";
import { buildUserProfilePhotoUrl } from "../utils/profilePhoto";
import { buildBadgeCampaignUrl } from "../utils/badgeCampaignUrl";
import PhoneCodeSelectField from "../components/common/PhoneCodeSelectField";
import { PRONOUN_OPTIONS } from "../constants/pronouns";
import { DISCOVERY_SOURCE_OPTIONS } from "../constants/discoverySources";
import { EMAIL_REGEX, normalizePhoneNumber, isPhoneNumberValid } from "../utils/contactValidation";
import { DEFAULT_PHONE_CODE } from "../constants/phoneCodes";
import { buildPhoneFromParts, splitPhoneNumber } from "../utils/phone";
import { StaffBadgeFrontPreview } from "../components/badges/StaffBadgeFrontPreview";
import StaffFreeAccountCard from "../components/account/StaffFreeAccountCard";

type FeedbackState = { type: "success" | "error"; message: string } | null;

const formatDateForInput = (value?: string | Date | null) => {
  if (!value) {
    return "";
  }
  if (typeof value === "string" && value.length >= 10) {
    return value.slice(0, 10);
  }
  try {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return date.toISOString().slice(0, 10);
  } catch {
    return "";
  }
};

type UserFormState = {
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  countryOfCitizenship: string;
  dateOfBirth: string;
  preferredPronouns: string;
  whatsappHandle: string;
  emergencyContactName: string;
  emergencyContactRelationship: string;
  emergencyContactPhone: string;
  emergencyContactEmail: string;
  arrivalDate: string;
  departureDate: string;
  dietaryRestrictions: string;
  allergies: string;
  medicalNotes: string;
  facebookProfileUrl: string;
  instagramProfileUrl: string;
  discoverySource: string;
};

type BadgeFormState = {
  badgeName: string;
  badgePrefixEmoji: string;
  badgeSuffixEmoji: string;
};

const PROFILE_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const PROFILE_PHOTO_COMPRESSION_OPTIONS = {
  maxWidth: 1600,
  maxHeight: 1600,
  quality: 0.8,
  maxSizeBytes: 700 * 1024,
  force: true,
  outputMimeType: "image/jpeg" as const,
};

const BADGE_TEMPLATE_SRC = "/assets/badges/ktk-guide-badge.svg";
const BADGE_MEDIA_TEMPLATE_SRC = "/assets/badges/ktk-media-badge.svg";
const BADGE_BACKSIDE_TEMPLATE_SRC = "/assets/badges/ktk-backside-badge.png";
const BADGE_BACKSIDE_QR_STYLE = {
  left: "30.7258%",
  top: "19.4508%",
  width: "36.4516%",
  height: "25.8581%",
} as const;


const userFieldMap: Record<keyof UserFormState, keyof User> = {
  username: "username",
  firstName: "firstName",
  lastName: "lastName",
  email: "email",
  phone: "phone",
  countryOfCitizenship: "countryOfCitizenship",
  dateOfBirth: "dateOfBirth",
  preferredPronouns: "preferredPronouns",
  whatsappHandle: "whatsappHandle",
  emergencyContactName: "emergencyContactName",
  emergencyContactRelationship: "emergencyContactRelationship",
  emergencyContactPhone: "emergencyContactPhone",
  emergencyContactEmail: "emergencyContactEmail",
  arrivalDate: "arrivalDate",
  departureDate: "departureDate",
  dietaryRestrictions: "dietaryRestrictions",
  allergies: "allergies",
  medicalNotes: "medicalNotes",
  facebookProfileUrl: "facebookProfileUrl",
  instagramProfileUrl: "instagramProfileUrl",
  discoverySource: "discoverySource",
};
const nullableUserFields: Array<keyof User> = [
  "phone",
  "countryOfCitizenship",
  "dateOfBirth",
  "preferredPronouns",
  "whatsappHandle",
  "emergencyContactName",
  "emergencyContactRelationship",
  "emergencyContactPhone",
  "emergencyContactEmail",
  "arrivalDate",
  "departureDate",
  "dietaryRestrictions",
  "allergies",
  "medicalNotes",
  "facebookProfileUrl",
  "instagramProfileUrl",
  "discoverySource",
];

const buildUserFormState = (user?: Partial<User>): UserFormState => ({
  username: user?.username ?? "",
  firstName: user?.firstName ?? "",
  lastName: user?.lastName ?? "",
  email: user?.email ?? "",
  phone: user?.phone ?? "",
  countryOfCitizenship: user?.countryOfCitizenship ?? "",
  dateOfBirth: formatDateForInput(user?.dateOfBirth ?? null),
  preferredPronouns: user?.preferredPronouns ?? "",
  whatsappHandle: user?.whatsappHandle ?? "",
  emergencyContactName: user?.emergencyContactName ?? "",
  emergencyContactRelationship: user?.emergencyContactRelationship ?? "",
  emergencyContactPhone: user?.emergencyContactPhone ?? "",
  emergencyContactEmail: user?.emergencyContactEmail ?? "",
  arrivalDate: formatDateForInput(user?.arrivalDate ?? null),
  departureDate: formatDateForInput(user?.departureDate ?? null),
  dietaryRestrictions: user?.dietaryRestrictions ?? "",
  allergies: user?.allergies ?? "",
  medicalNotes: user?.medicalNotes ?? "",
  facebookProfileUrl: user?.facebookProfileUrl ?? "",
  instagramProfileUrl: user?.instagramProfileUrl ?? "",
  discoverySource: user?.discoverySource ?? "",
});

const buildBadgeFormState = (user?: Partial<User>): BadgeFormState => ({
  badgeName: user?.badgeName ?? "",
  badgePrefixEmoji: user?.badgePrefixEmoji ?? "",
  badgeSuffixEmoji: user?.badgeSuffixEmoji ?? "",
});

const normalizeBadgeVariantValue = (value?: string | null) =>
  compareString(value).trim().toLowerCase().replace(/[_\s]+/g, "-").replace(/-+/g, "-");

const isSocialMediaUserType = (userType?: Partial<UserType> | null) => {
  const slug = normalizeBadgeVariantValue(userType?.slug);
  const name = normalizeBadgeVariantValue(userType?.name);
  return slug === "social-media" || name === "social-media";
};

const isSocialMediaRequestedUserType = (value?: string | null) =>
  normalizeBadgeVariantValue(value) === "social-media";

const normalizeBadgeCampaignValue = (sourceName: string) => {
  const trimmed = compareString(sourceName).trim();
  if (!trimmed) {
    return "Staff";
  }
  const lowerCased = trimmed.toLocaleLowerCase();
  return `${lowerCased.charAt(0).toLocaleUpperCase()}${lowerCased.slice(1)}`;
};

const buildBadgeCampaignSourceName = (firstName?: string | null, userId?: number | null) => {
  const normalizedFirstName = normalizeBadgeCampaignValue(firstName ?? "");
  return userId ? `${normalizedFirstName}_${userId}` : normalizedFirstName;
};

const buildNormalizedBadgeValues = (badgeForm: BadgeFormState) => {
  const badgeName = compareString(badgeForm.badgeName).trim();
  const badgePrefixEmoji = compareString(badgeForm.badgePrefixEmoji).trim();
  const badgeSuffixEmoji = compareString(badgeForm.badgeSuffixEmoji).trim();

  return {
    badgeName,
    badgePrefixEmoji,
    badgeSuffixEmoji,
  };
};

const buildBadgeUpdatePayload = (
  baseline: BadgeFormState,
  badgeForm: BadgeFormState,
): Partial<User> => {
  const payload: Partial<User> = {};
  const normalized = buildNormalizedBadgeValues(badgeForm);

  if (compareString(baseline.badgeName) !== normalized.badgeName) {
    payload.badgeName = normalized.badgeName.length > 0 ? normalized.badgeName : null;
  }
  if (compareString(baseline.badgePrefixEmoji) !== normalized.badgePrefixEmoji) {
    payload.badgePrefixEmoji =
      normalized.badgePrefixEmoji.length > 0 ? normalized.badgePrefixEmoji : null;
  }
  if (compareString(baseline.badgeSuffixEmoji) !== normalized.badgeSuffixEmoji) {
    payload.badgeSuffixEmoji =
      normalized.badgeSuffixEmoji.length > 0 ? normalized.badgeSuffixEmoji : null;
  }

  return payload;
};

const toMessage = (error: unknown, fallback = "Something went wrong") => {
  if (typeof error === "string") {
    return error;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return fallback;
};

const createNameFromUser = (user?: Partial<User>) => {
  const first = user?.firstName?.trim();
  const last = user?.lastName?.trim();
  if (first && last) {
    return `${first} ${last}`;
  }
  return user?.username ?? user?.email ?? user?.firstName ?? "Unknown user";
};

const makeInitials = (name: string | undefined) => {
  if (!name) {
    return "OL";
  }
  const segments = name.split(" ").filter(Boolean);
  if (segments.length === 0) {
    return "OL";
  }
  if (segments.length === 1) {
    return segments[0].slice(0, 2).toUpperCase();
  }
  return `${segments[0][0]}${segments[segments.length - 1][0]}`.toUpperCase();
};

const compareString = (value?: string | null) => value ?? "";

const derivePronounState = (value?: string | null) => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return { selection: "", custom: "" };
  }
  const matched = PRONOUN_OPTIONS.find(
    (option) => option.value.toLowerCase() === trimmed.toLowerCase(),
  );
  if (matched) {
    return { selection: matched.value, custom: "" };
  }
  return { selection: "custom", custom: trimmed };
};

const MyAccount = () => {
  const dispatch = useAppDispatch();
  const { loggedUserId, badgeCampaignBaseUrl, roleSlug } = useAppSelector((state) => state.session);
  const externalAccount = isExternalPortalRole(roleSlug);
  const [selfProfile, setSelfProfile] = useState<OwnAccount | null>(null);
  const [selfProfileError, setSelfProfileError] = useState<string | null>(null);
  const [selfProfileLoading, setSelfProfileLoading] = useState(false);
  const [selfProfileRevision, setSelfProfileRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setSelfProfile(null); setSelfProfileError(null);
    if (!externalAccount || !loggedUserId) return;
    setSelfProfileLoading(true);
    fetchOwnAccount().then(value => { if (current) setSelfProfile(value); })
      .catch(error => { if (current) setSelfProfileError(toMessage(error, 'Unable to load your account.')); })
      .finally(() => { if (current) setSelfProfileLoading(false); });
    return () => { current = false; };
  }, [externalAccount, loggedUserId, selfProfileRevision]);
  const saveSelfProfile = async (data: Partial<User> | FormData | { removeProfilePhoto: boolean }): Promise<OwnAccount> => {
    if (!selfProfile) throw new Error('Reload your account before saving.');
    const next = await updateOwnAccount(data, selfProfile.version);
    setSelfProfile(next);
    return next;
  };
  const usersState = useAppSelector((state) => state.users)[0];
  const staffProfilesState = useAppSelector((state) => state.staffProfiles)[0];
  const userTypesState = useAppSelector((state) => state.userTypes?.[0]);

  const shiftRolesQuery = useShiftRoles({ enabled: !externalAccount && Boolean(loggedUserId) });
  const shiftRoleAssignmentsQuery = useShiftRoleAssignments({ enabled: !externalAccount && Boolean(loggedUserId) });

  const userRecords = useMemo(
    () => (usersState.data?.[0]?.data ?? []) as Partial<User>[],
    [usersState],
  );
  const staffProfileRecords = useMemo(
    () => (staffProfilesState.data?.[0]?.data ?? []) as Partial<StaffProfile>[],
    [staffProfilesState],
  );
  const userTypes = useMemo(
    () => (userTypesState.data?.[0]?.data ?? []) as Partial<UserType>[],
    [userTypesState?.data],
  );

  const currentUser = useMemo(
    () => externalAccount ? selfProfile ?? undefined : userRecords.find((record) => record.id === loggedUserId),
    [externalAccount, selfProfile, userRecords, loggedUserId],
  );
  const currentUserType = useMemo(
    () => userTypes.find((record) => record.id === currentUser?.userTypeId),
    [currentUser?.userTypeId, userTypes],
  );
  const badgeTemplateSrc = isSocialMediaUserType(currentUserType) || isSocialMediaRequestedUserType(currentUser?.requestedUserType)
    ? BADGE_MEDIA_TEMPLATE_SRC
    : BADGE_TEMPLATE_SRC;
  const remoteProfilePhotoUrl = useMemo(
    () => buildUserProfilePhotoUrl({ user: externalAccount && selfProfile ? { ...selfProfile, hasStoredProfilePhoto: selfProfile.hasStoredProfilePhoto } : currentUser,
      ...(externalAccount ? { resourcePath: '/session/profile-photo', cacheOverride: selfProfile?.profilePhotoVersion ?? undefined } : {}) }),
    [currentUser, externalAccount, selfProfile],
  );
  const currentStaffProfile = useMemo(
    () => staffProfileRecords.find((record) => record.userId === loggedUserId),
    [staffProfileRecords, loggedUserId],
  );
  const shiftRoleRecords = useMemo(
    () => (shiftRolesQuery.data?.[0]?.data ?? []) as ShiftRole[],
    [shiftRolesQuery.data],
  );
  const userRoleAssignment = useMemo(() => {
    const assignments = (shiftRoleAssignmentsQuery.data?.[0]?.data ?? []) as UserShiftRoleAssignment[];
    return assignments.find((assignment) => assignment.userId === loggedUserId);
  }, [shiftRoleAssignmentsQuery.data, loggedUserId]);

  const userBaseline = useMemo(() => buildUserFormState(currentUser), [currentUser]);
  const badgeBaseline = useMemo(() => buildBadgeFormState(currentUser), [currentUser]);

  const pronounBaselineState = useMemo(
    () => derivePronounState(userBaseline.preferredPronouns),
    [userBaseline.preferredPronouns],
  );
  const [userForm, setUserForm] = useState<UserFormState>(userBaseline);
  const [pronounSelection, setPronounSelection] = useState(pronounBaselineState.selection);
  const [customPronouns, setCustomPronouns] = useState(pronounBaselineState.custom);
  const [pronounTouched, setPronounTouched] = useState(false);
  const [profilePhotoFile, setProfilePhotoFile] = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState<string | null>(remoteProfilePhotoUrl);
  const [profilePhotoError, setProfilePhotoError] = useState<string | null>(null);
  const [profilePhotoDirty, setProfilePhotoDirty] = useState(false);
  const [removePhotoRequested, setRemovePhotoRequested] = useState(false);
  const [photoFeedback, setPhotoFeedback] = useState<FeedbackState>(null);
  const [photoSaving, setPhotoSaving] = useState(false);
  const photoObjectUrlRef = useRef<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [emergencyPhoneError, setEmergencyPhoneError] = useState<string | null>(null);
  const [emergencyEmailError, setEmergencyEmailError] = useState<string | null>(null);
  const [phoneCountryCode, setPhoneCountryCode] = useState(DEFAULT_PHONE_CODE);
  const [phoneLocalNumber, setPhoneLocalNumber] = useState("");
  const [emergencyPhoneCountryCode, setEmergencyPhoneCountryCode] = useState(DEFAULT_PHONE_CODE);
  const [emergencyPhoneLocalNumber, setEmergencyPhoneLocalNumber] = useState("");
  const [useSameWhatsappNumber, setUseSameWhatsappNumber] = useState(true);
  const [whatsappCountryCode, setWhatsappCountryCode] = useState(DEFAULT_PHONE_CODE);
  const [whatsappLocalNumber, setWhatsappLocalNumber] = useState("");
  const [whatsappPhoneError, setWhatsappPhoneError] = useState<string | null>(null);

  useEffect(() => setUserForm(userBaseline), [userBaseline]);
  useEffect(() => setBadgeForm(badgeBaseline), [badgeBaseline]);

  useEffect(() => {
    const phoneParts = splitPhoneNumber(userBaseline.phone);
    setPhoneCountryCode(phoneParts.code);
    setPhoneLocalNumber(phoneParts.digits);
    const emergencyParts = splitPhoneNumber(userBaseline.emergencyContactPhone);
    setEmergencyPhoneCountryCode(emergencyParts.code);
    setEmergencyPhoneLocalNumber(emergencyParts.digits);
  }, [userBaseline.phone, userBaseline.emergencyContactPhone]);
  useEffect(() => {
    const normalizedPhone = normalizePhoneNumber(compareString(userBaseline.phone));
    const normalizedWhatsapp = normalizePhoneNumber(compareString(userBaseline.whatsappHandle));
    const same = normalizedWhatsapp.length === 0 || normalizedWhatsapp === normalizedPhone;
    const phoneParts = splitPhoneNumber(userBaseline.phone);
    const whatsappParts = splitPhoneNumber(userBaseline.whatsappHandle);
    setUseSameWhatsappNumber(same);
    setWhatsappCountryCode(same ? phoneParts.code : whatsappParts.code);
    setWhatsappLocalNumber(same ? phoneParts.digits : whatsappParts.digits);
    setWhatsappPhoneError(null);
  }, [userBaseline.phone, userBaseline.whatsappHandle]);
  useEffect(() => {
    setPronounSelection(pronounBaselineState.selection);
    setCustomPronouns(pronounBaselineState.custom);
    setPronounTouched(false);
  }, [pronounBaselineState]);
  useEffect(() => {
    if (!profilePhotoDirty && !profilePhotoFile) {
      setProfilePhotoPreview(remoteProfilePhotoUrl);
    }
  }, [remoteProfilePhotoUrl, profilePhotoDirty, profilePhotoFile]);
  useEffect(
    () => () => {
      if (photoObjectUrlRef.current) {
        URL.revokeObjectURL(photoObjectUrlRef.current);
        photoObjectUrlRef.current = null;
      }
    },
    [],
  );
  useEffect(() => {
    setEmailError(null);
    setPhoneError(null);
    setEmergencyPhoneError(null);
    setEmergencyEmailError(null);
    setWhatsappPhoneError(null);
  }, [userBaseline]);
  useEffect(() => {
    if (!useSameWhatsappNumber) {
      return;
    }
    const normalizedPhone = normalizePhoneNumber(compareString(userForm.phone));
    const currentWhatsapp = compareString(userForm.whatsappHandle);
    if (currentWhatsapp !== normalizedPhone) {
      setUserForm((prev) => ({ ...prev, whatsappHandle: normalizedPhone }));
    }
    const phoneParts = splitPhoneNumber(userForm.phone);
    setWhatsappCountryCode(phoneParts.code);
    setWhatsappLocalNumber(phoneParts.digits);
    setWhatsappPhoneError(null);
  }, [useSameWhatsappNumber, userForm.phone, userForm.whatsappHandle]);

  const [userFeedback, setUserFeedback] = useState<FeedbackState>(null);
  const [userSaving, setUserSaving] = useState(false);
  const [badgeForm, setBadgeForm] = useState<BadgeFormState>({
    badgeName: "",
    badgePrefixEmoji: "",
    badgeSuffixEmoji: "",
  });
  const [badgeFeedback, setBadgeFeedback] = useState<FeedbackState>(null);
  const [badgeSaving, setBadgeSaving] = useState(false);
  const [badgePrintSending, setBadgePrintSending] = useState(false);
  const [badgeBacksideQrSrc, setBadgeBacksideQrSrc] = useState<string | null>(null);
  const [passwordForm, setPasswordForm] = useState({ newPassword: "", confirmPassword: "" });
  const [passwordFeedback, setPasswordFeedback] = useState<FeedbackState>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const [usersRequested, setUsersRequested] = useState(false);
  const [userTypesRequested, setUserTypesRequested] = useState(false);
  const [staffProfilesRequested, setStaffProfilesRequested] = useState(false);

  useEffect(() => {
    if (!externalAccount && loggedUserId && !currentUser && !usersState.loading && !usersRequested) {
      setUsersRequested(true);
      dispatch(fetchUsers());
    }
  }, [dispatch, externalAccount, loggedUserId, currentUser, usersRequested, usersState.loading]);

  useEffect(() => {
    if (!externalAccount && userTypesState && !userTypesState.loading && userTypes.length === 0 && !userTypesRequested) {
      setUserTypesRequested(true);
      dispatch(fetchUserTypes());
    }
  }, [dispatch, externalAccount, userTypes.length, userTypesRequested, userTypesState]);

  useEffect(() => {
    if (!externalAccount && loggedUserId && !currentStaffProfile && !staffProfilesState.loading && !staffProfilesRequested) {
      setStaffProfilesRequested(true);
      dispatch(fetchStaffProfiles());
    }
  }, [dispatch, externalAccount, loggedUserId, currentStaffProfile, staffProfilesRequested, staffProfilesState.loading]);

  const initialLoading = externalAccount ? selfProfileLoading || (!selfProfile && !selfProfileError) :
    (usersState.loading && !currentUser) ||
    (staffProfilesState.loading && !currentStaffProfile) ||
    shiftRolesQuery.isLoading ||
    shiftRoleAssignmentsQuery.isLoading;

  const shiftRoleNameMap = useMemo(() => {
    const entries = new Map<number, string>();
    shiftRoleRecords.forEach((role) => {
      if (role?.id) {
        entries.set(role.id, role.name ?? `Role #${role.id}`);
      }
    });
    return entries;
  }, [shiftRoleRecords]);

  const assignedRoleEntries = useMemo(() => {
    if (!userRoleAssignment?.roleIds) {
      return [];
    }
    return userRoleAssignment.roleIds
      .map((roleId) => ({
        id: roleId,
        label: shiftRoleNameMap.get(roleId) ?? `Role #${roleId}`,
      }));
  }, [userRoleAssignment, shiftRoleNameMap]);

  const staffTypeLabel = currentStaffProfile?.staffType
    ? currentStaffProfile.staffType === "long_term"
      ? "Long-term"
      : "Volunteer"
    : "Not set";

  const livesInAccomLabel =
    currentStaffProfile?.livesInAccom === undefined || currentStaffProfile?.livesInAccom === null
      ? "Not set"
      : currentStaffProfile.livesInAccom
        ? "Yes"
        : "No";

  const staffActiveState = currentStaffProfile?.active;
  const staffActiveLabel =
    staffActiveState === undefined || staffActiveState === null
      ? "Not set"
      : staffActiveState
        ? "Active"
        : "Inactive";
  const staffActiveColor =
    staffActiveState === undefined || staffActiveState === null
      ? "gray"
      : staffActiveState
        ? "teal"
        : "red";

  const userDirty = useMemo(
    () =>
      Object.keys(userForm).some((key) => {
        const typedKey = key as keyof UserFormState;
        return compareString(userForm[typedKey]) !== compareString(userBaseline[typedKey]);
      }),
    [userForm, userBaseline],
  );

  const badgeDirty = useMemo(
    () =>
      compareString(badgeForm.badgeName) !== compareString(badgeBaseline.badgeName) ||
      compareString(badgeForm.badgePrefixEmoji) !== compareString(badgeBaseline.badgePrefixEmoji) ||
      compareString(badgeForm.badgeSuffixEmoji) !== compareString(badgeBaseline.badgeSuffixEmoji),
    [badgeBaseline, badgeForm],
  );

  const saveUser = async () => {
    if (!loggedUserId || !currentUser || !userDirty) {
      return;
    }
    let validationFailed = false;
    if (!emailIsValid) {
      setEmailError(emailValue.length === 0 ? "Email is required" : "Enter a valid email");
      validationFailed = true;
    } else {
      setEmailError(null);
    }
    if (!phoneIsValid) {
      setPhoneError(
        compareString(userForm.phone).length === 0
          ? "Phone number is required"
          : "Enter a valid phone number",
      );
      validationFailed = true;
    } else {
      setPhoneError(null);
    }
    if (!externalAccount && !emergencyPhoneIsValid) {
      setEmergencyPhoneError(
        compareString(userForm.emergencyContactPhone).length === 0
          ? "Emergency phone is required"
          : "Enter a valid phone number",
      );
      validationFailed = true;
    } else {
      setEmergencyPhoneError(null);
    }
    if (!externalAccount && !emergencyEmailIsValid) {
      setEmergencyEmailError("Enter a valid email");
      validationFailed = true;
    } else {
      setEmergencyEmailError(null);
    }
    if (!useSameWhatsappNumber && !whatsappIsValid) {
      setWhatsappPhoneError(
        whatsappLocalNumber.length === 0
          ? "WhatsApp number is required"
          : "Enter a valid phone number",
      );
      validationFailed = true;
    } else if (!useSameWhatsappNumber) {
      setWhatsappPhoneError(null);
    }
    if (!pronounsAreValid) {
      setPronounTouched(true);
      validationFailed = true;
    }
    if (validationFailed) {
      setUserFeedback({ type: "error", message: "Fix the highlighted fields before saving." });
      return;
    }
    const payload: Partial<User> = {};
    (Object.keys(userForm) as Array<keyof UserFormState>).forEach((key) => {
      const baseValue = compareString(userBaseline[key]);
      const nextValue = compareString(userForm[key]);
      if (baseValue !== nextValue) {
        const mappedKey = userFieldMap[key];
        const trimmed = nextValue.trim();
        const allowNull = nullableUserFields.includes(mappedKey);
        let finalValue: string | null = allowNull && trimmed === "" ? null : trimmed;
        if (
          finalValue &&
          (mappedKey === "phone" ||
            mappedKey === "emergencyContactPhone" ||
            mappedKey === "whatsappHandle")
        ) {
          finalValue = normalizePhoneNumber(finalValue);
        }
        (payload as Record<string, string | null>)[mappedKey as string] = finalValue;
      }
    });
    if (Object.keys(payload).length === 0) {
      setUserFeedback({ type: "success", message: "Everything is already up to date." });
      return;
    }
    setUserFeedback(null);
    setUserSaving(true);
    try {
      if (externalAccount) await saveSelfProfile(payload);
      else await dispatch(updateUser({ userId: loggedUserId, userData: payload })).unwrap();
      const combined = `${compareString(userForm.firstName)} ${compareString(userForm.lastName)}`.trim();
      if (combined) {
        dispatch(setUserState(combined));
      }
      setUserFeedback({ type: "success", message: "Profile updated successfully." });
    } catch (error) {
      setUserFeedback({ type: "error", message: toMessage(error, "Unable to save user changes.") });
    } finally {
      setUserSaving(false);
    }
  };

  const saveBadge = async () => {
    if (!loggedUserId || !currentUser || !badgeDirty) {
      return;
    }

    const payload = buildBadgeUpdatePayload(badgeBaseline, badgeForm);

    if (Object.keys(payload).length === 0) {
      setBadgeFeedback({ type: "success", message: "Nothing to update." });
      return;
    }

    setBadgeFeedback(null);
    setBadgeSaving(true);
    try {
      await dispatch(updateUser({ userId: loggedUserId, userData: payload })).unwrap();
      setBadgeFeedback({ type: "success", message: "Badge updated successfully." });
    } catch (error) {
      setBadgeFeedback({ type: "error", message: toMessage(error, "Unable to save badge changes.") });
    } finally {
      setBadgeSaving(false);
    }
  };

  const handleSendBadgeToPrint = async () => {
    if (!loggedUserId || !currentUser) {
      return;
    }

    const normalized = buildNormalizedBadgeValues(badgeForm);
    if (!normalized.badgeName) {
      setBadgeFeedback({ type: "error", message: "Badge name is required before sending to print." });
      return;
    }

    const payload = buildBadgeUpdatePayload(badgeBaseline, badgeForm);

    setBadgeFeedback(null);
    setBadgePrintSending(true);
    try {
      if (Object.keys(payload).length > 0) {
        await dispatch(updateUser({ userId: loggedUserId, userData: payload })).unwrap();
      }

      await dispatch(
        sendUserBadgeToPrint({
          userId: loggedUserId,
          badgeData: {
            badgeName: normalized.badgeName,
            badgePrefixEmoji: normalized.badgePrefixEmoji || null,
            badgeSuffixEmoji: normalized.badgeSuffixEmoji || null,
            campaignSourceName: buildBadgeCampaignSourceName(currentUser.firstName, loggedUserId),
          },
        }),
      ).unwrap();

      setBadgeFeedback({
        type: "success",
        message:
          Object.keys(payload).length > 0
            ? "Badge updated and sent to print."
            : "Badge sent to print.",
      });
    } catch (error) {
      setBadgeFeedback({ type: "error", message: toMessage(error, "Unable to send badge to print.") });
    } finally {
      setBadgePrintSending(false);
    }
  };

  const handleUserEmailChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;
    setUserForm((prev) => ({ ...prev, email: value }));
    if (value.trim().length === 0) {
      setEmailError("Email is required");
      return;
    }
    setEmailError(EMAIL_REGEX.test(value.trim().toLowerCase()) ? null : "Enter a valid email");
  };

  const handleUserEmailBlur = () => {
    const value = emailValue;
    if (value.length === 0) {
      setEmailError("Email is required");
    } else if (!EMAIL_REGEX.test(value.toLowerCase())) {
      setEmailError("Enter a valid email");
    }
  };

  const updatePhoneFromParts = (code: string, digits: string) => {
    const cleanedDigits = digits.replace(/\D/g, "");
    if (cleanedDigits.length === 0) {
      setUserForm((prev) => ({ ...prev, phone: "" }));
      return "";
    }
    const full = buildPhoneFromParts(code, cleanedDigits);
    setUserForm((prev) => ({ ...prev, phone: full }));
    return full;
  };

  const updateEmergencyPhoneFromParts = (code: string, digits: string) => {
    const cleanedDigits = digits.replace(/\D/g, "");
    if (cleanedDigits.length === 0) {
      setUserForm((prev) => ({ ...prev, emergencyContactPhone: "" }));
      return "";
    }
    const full = buildPhoneFromParts(code, cleanedDigits);
    setUserForm((prev) => ({ ...prev, emergencyContactPhone: full }));
    return full;
  };

  const handlePhoneLocalNumberChange = (event: ChangeEvent<HTMLInputElement>) => {
    const digitsOnly = event.currentTarget.value.replace(/\D/g, "");
    setPhoneLocalNumber(digitsOnly);
    if (digitsOnly.length === 0) {
      setUserForm((prev) => ({ ...prev, phone: "" }));
      setPhoneError("Phone number is required");
      return;
    }
    const full = updatePhoneFromParts(phoneCountryCode, digitsOnly);
    setPhoneError(
      isPhoneNumberValid(normalizePhoneNumber(full)) ? null : "Enter a valid phone number",
    );
  };

  const handlePhoneCountryCodeChange = (code: string) => {
    setPhoneCountryCode(code);
    if (phoneLocalNumber.length === 0) {
      setUserForm((prev) => ({ ...prev, phone: "" }));
      return;
    }
    const full = updatePhoneFromParts(code, phoneLocalNumber);
    setPhoneError(
      isPhoneNumberValid(normalizePhoneNumber(full)) ? null : "Enter a valid phone number",
    );
  };

  const handlePhoneBlur = () => {
    if (phoneLocalNumber.length === 0) {
      setPhoneError("Phone number is required");
      return;
    }
    const value = compareString(userForm.phone);
    if (!isPhoneNumberValid(normalizePhoneNumber(value))) {
      setPhoneError("Enter a valid phone number");
    }
  };

  const handleEmergencyPhoneLocalChange = (event: ChangeEvent<HTMLInputElement>) => {
    const digitsOnly = event.currentTarget.value.replace(/\D/g, "");
    setEmergencyPhoneLocalNumber(digitsOnly);
    if (digitsOnly.length === 0) {
      setUserForm((prev) => ({ ...prev, emergencyContactPhone: "" }));
      setEmergencyPhoneError("Emergency phone is required");
      return;
    }
    const full = updateEmergencyPhoneFromParts(emergencyPhoneCountryCode, digitsOnly);
    setEmergencyPhoneError(
      isPhoneNumberValid(normalizePhoneNumber(full)) ? null : "Enter a valid phone number",
    );
  };

  const handleEmergencyPhoneCountryCodeChange = (code: string) => {
    setEmergencyPhoneCountryCode(code);
    if (emergencyPhoneLocalNumber.length === 0) {
      setUserForm((prev) => ({ ...prev, emergencyContactPhone: "" }));
      return;
    }
    const full = updateEmergencyPhoneFromParts(code, emergencyPhoneLocalNumber);
    setEmergencyPhoneError(
      isPhoneNumberValid(normalizePhoneNumber(full)) ? null : "Enter a valid phone number",
    );
  };

  const handleEmergencyPhoneBlur = () => {
    if (emergencyPhoneLocalNumber.length === 0) {
      setEmergencyPhoneError("Emergency phone is required");
      return;
    }
    const value = compareString(userForm.emergencyContactPhone);
    if (!isPhoneNumberValid(normalizePhoneNumber(value))) {
      setEmergencyPhoneError("Enter a valid phone number");
    }
  };

  const updateWhatsappFromParts = (code: string, digits: string) => {
    const cleanedDigits = digits.replace(/\D/g, "");
    if (cleanedDigits.length === 0) {
      setUserForm((prev) => ({ ...prev, whatsappHandle: "" }));
      return "";
    }
    const full = buildPhoneFromParts(code, cleanedDigits);
    setUserForm((prev) => ({ ...prev, whatsappHandle: full }));
    return full;
  };

  const handleUseSameWhatsappToggle = (checked: boolean) => {
    setUseSameWhatsappNumber(checked);
    if (checked) {
      const normalizedPhone = normalizePhoneNumber(compareString(userForm.phone));
      setUserForm((prev) => ({ ...prev, whatsappHandle: normalizedPhone }));
      setWhatsappPhoneError(null);
      return;
    }
    const sourceValue = compareString(userForm.whatsappHandle) || compareString(userForm.phone);
    const parts = splitPhoneNumber(sourceValue);
    setWhatsappCountryCode(parts.code);
    setWhatsappLocalNumber(parts.digits);
    if (parts.digits.length === 0) {
      setUserForm((prev) => ({ ...prev, whatsappHandle: "" }));
      setWhatsappPhoneError("WhatsApp number is required");
    } else {
      const full = buildPhoneFromParts(parts.code, parts.digits);
      setUserForm((prev) => ({ ...prev, whatsappHandle: full }));
      setWhatsappPhoneError(
        isPhoneNumberValid(normalizePhoneNumber(full)) ? null : "Enter a valid phone number",
      );
    }
  };

  const handleWhatsappCountryCodeChange = (code: string) => {
    setWhatsappCountryCode(code);
    if (useSameWhatsappNumber) {
      return;
    }
    if (whatsappLocalNumber.length === 0) {
      setUserForm((prev) => ({ ...prev, whatsappHandle: "" }));
      return;
    }
    const full = updateWhatsappFromParts(code, whatsappLocalNumber);
    setWhatsappPhoneError(
      isPhoneNumberValid(normalizePhoneNumber(full)) ? null : "Enter a valid phone number",
    );
  };

  const handleWhatsappLocalNumberChange = (event: ChangeEvent<HTMLInputElement>) => {
    const digitsOnly = event.currentTarget.value.replace(/\D/g, "");
    setWhatsappLocalNumber(digitsOnly);
    if (useSameWhatsappNumber) {
      return;
    }
    if (digitsOnly.length === 0) {
      setUserForm((prev) => ({ ...prev, whatsappHandle: "" }));
      setWhatsappPhoneError("WhatsApp number is required");
      return;
    }
    const full = updateWhatsappFromParts(whatsappCountryCode, digitsOnly);
    setWhatsappPhoneError(
      isPhoneNumberValid(normalizePhoneNumber(full)) ? null : "Enter a valid phone number",
    );
  };

  const handleWhatsappBlur = () => {
    if (useSameWhatsappNumber) {
      return;
    }
    if (whatsappLocalNumber.length === 0) {
      setWhatsappPhoneError("WhatsApp number is required");
      return;
    }
    const value = compareString(userForm.whatsappHandle);
    if (!isPhoneNumberValid(normalizePhoneNumber(value))) {
      setWhatsappPhoneError("Enter a valid phone number");
    }
  };

  const handleEmergencyEmailChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;
    setUserForm((prev) => ({ ...prev, emergencyContactEmail: value }));
    if (value.trim().length === 0) {
      setEmergencyEmailError(null);
      return;
    }
    setEmergencyEmailError(
      EMAIL_REGEX.test(value.trim().toLowerCase()) ? null : "Enter a valid email",
    );
  };

  const handleEmergencyEmailBlur = () => {
    const value = compareString(userForm.emergencyContactEmail);
    if (value.length === 0) {
      setEmergencyEmailError(null);
    } else if (!EMAIL_REGEX.test(value.toLowerCase())) {
      setEmergencyEmailError("Enter a valid email");
    }
  };

  const handlePronounSelectionChange = (value: string | null) => {
    const normalized = value ?? "";
    setPronounTouched(true);
    setPronounSelection(normalized);
    if (normalized === "custom") {
      setUserForm((prev) => ({ ...prev, preferredPronouns: customPronouns }));
    } else {
      setCustomPronouns("");
      setUserForm((prev) => ({ ...prev, preferredPronouns: normalized }));
    }
  };

  const handleCustomPronounChange = (event: ChangeEvent<HTMLInputElement>) => {
    const value = event.currentTarget.value;
    setPronounTouched(true);
    setCustomPronouns(value);
    if (pronounSelection === "custom") {
      setUserForm((prev) => ({ ...prev, preferredPronouns: value }));
    }
  };

  const handleProfilePhotoChange = (file: File | null) => {
    setPhotoFeedback(null);
    setProfilePhotoError(null);
    if (!file) {
      if (photoObjectUrlRef.current) {
        URL.revokeObjectURL(photoObjectUrlRef.current);
        photoObjectUrlRef.current = null;
      }
      setProfilePhotoFile(null);
      setProfilePhotoDirty(false);
      setRemovePhotoRequested(false);
      setProfilePhotoPreview(remoteProfilePhotoUrl);
      return;
    }

    if (!file.type.startsWith("image/")) {
      setProfilePhotoError("Upload an image file (JPG, PNG, HEIC, or WEBP)");
      return;
    }

    if (file.size > PROFILE_PHOTO_MAX_BYTES) {
      setProfilePhotoError("Image must be 10 MB or less");
      return;
    }

    if (photoObjectUrlRef.current) {
      URL.revokeObjectURL(photoObjectUrlRef.current);
    }

    const nextUrl = URL.createObjectURL(file);
    photoObjectUrlRef.current = nextUrl;
    setProfilePhotoFile(file);
    setProfilePhotoPreview(nextUrl);
    setProfilePhotoDirty(true);
    setRemovePhotoRequested(false);
  };

  const handleRemoveProfilePhoto = () => {
    if (photoObjectUrlRef.current) {
      URL.revokeObjectURL(photoObjectUrlRef.current);
      photoObjectUrlRef.current = null;
    }
    setProfilePhotoFile(null);
    setProfilePhotoPreview(null);
    setProfilePhotoDirty(true);
    setRemovePhotoRequested(true);
    setPhotoFeedback(null);
    setProfilePhotoError(null);
  };

  const handleResetProfilePhoto = () => {
    if (photoObjectUrlRef.current) {
      URL.revokeObjectURL(photoObjectUrlRef.current);
      photoObjectUrlRef.current = null;
    }
    setProfilePhotoFile(null);
    setProfilePhotoPreview(remoteProfilePhotoUrl);
    setProfilePhotoDirty(false);
    setRemovePhotoRequested(false);
    setPhotoFeedback(null);
    setProfilePhotoError(null);
  };

  const saveProfilePhoto = async () => {
    if (!loggedUserId || (!profilePhotoFile && !removePhotoRequested)) {
      return;
    }
    setPhotoFeedback(null);
    setPhotoSaving(true);
    try {
      let updatedUser: Partial<User>;
      if (profilePhotoFile) {
        let uploadFile = profilePhotoFile;
        try {
          uploadFile = await compressImageFile(profilePhotoFile, PROFILE_PHOTO_COMPRESSION_OPTIONS);
        } catch (compressionError) {
          console.error("Failed to compress profile photo before upload", compressionError);
        }
        const formData = new FormData();
        formData.append("profilePhoto", uploadFile);
        updatedUser = externalAccount ? await saveSelfProfile(formData) : await dispatch(updateUser({ userId: loggedUserId, userData: formData })).unwrap();
      } else if (removePhotoRequested) {
        updatedUser = externalAccount ? await saveSelfProfile({ removeProfilePhoto: true }) : await dispatch(
          updateUser({ userId: loggedUserId, userData: { profilePhotoUrl: null, profilePhotoPath: null } }),
        ).unwrap();
      } else {
        return;
      }
      const hasStoredProfilePhoto = externalAccount ? Boolean((updatedUser as OwnAccount).hasStoredProfilePhoto) : typeof updatedUser.profilePhotoPath === "string"
        && updatedUser.profilePhotoPath.trim().length > 0;
      dispatch(setSessionProfilePhotoState(
        hasStoredProfilePhoto,
        hasStoredProfilePhoto ? externalAccount ? (updatedUser as OwnAccount).profilePhotoVersion : `${updatedUser.id ?? loggedUserId}-${Date.now()}` : null,
      ));
      setPhotoFeedback({
        type: "success",
        message: profilePhotoFile ? "Profile photo updated." : "Profile photo removed.",
      });
      if (photoObjectUrlRef.current) {
        URL.revokeObjectURL(photoObjectUrlRef.current);
        photoObjectUrlRef.current = null;
      }
      setProfilePhotoFile(null);
      setProfilePhotoDirty(false);
      setRemovePhotoRequested(false);
    } catch (error) {
      setPhotoFeedback({ type: "error", message: toMessage(error, "Unable to update photo.") });
    } finally {
      setPhotoSaving(false);
    }
  };

  const passwordRequirementsMet =
    passwordForm.newPassword.trim().length >= 8 &&
    passwordForm.newPassword === passwordForm.confirmPassword &&
    passwordForm.newPassword.trim().length > 0;

  const passwordMismatch =
    passwordForm.confirmPassword.length > 0 &&
    passwordForm.newPassword !== passwordForm.confirmPassword;

  const savePassword = async () => {
    if (!loggedUserId || !passwordRequirementsMet) {
      return;
    }
    setPasswordFeedback(null);
    setPasswordSaving(true);
    try {
      if (externalAccount) await saveSelfProfile({ password: passwordForm.newPassword });
      else await dispatch(updateUser({ userId: loggedUserId, userData: { password: passwordForm.newPassword } })).unwrap();
      setPasswordFeedback({ type: "success", message: "Password updated successfully." });
      setPasswordForm({ newPassword: "", confirmPassword: "" });
    } catch (error) {
      setPasswordFeedback({
        type: "error",
        message: toMessage(error, "Unable to update password."),
      });
    } finally {
      setPasswordSaving(false);
    }
  };

  const normalizedPhoneValue = normalizePhoneNumber(compareString(userForm.phone));
  const normalizedEmergencyPhoneValue = normalizePhoneNumber(compareString(userForm.emergencyContactPhone));
  const emailValue = compareString(userForm.email);
  const emergencyEmailValue = compareString(userForm.emergencyContactEmail);
  const emailIsValid = emailValue.length > 0 && EMAIL_REGEX.test(emailValue.toLowerCase());
  const phoneIsValid =
    normalizedPhoneValue.length > 0 && isPhoneNumberValid(normalizedPhoneValue);
  const emergencyPhoneIsValid =
    normalizedEmergencyPhoneValue.length > 0 && isPhoneNumberValid(normalizedEmergencyPhoneValue);
  const emergencyEmailIsValid =
    emergencyEmailValue.length === 0 || EMAIL_REGEX.test(emergencyEmailValue.toLowerCase());
  const normalizedWhatsappValue = normalizePhoneNumber(compareString(userForm.whatsappHandle));
  const whatsappIsValid =
    useSameWhatsappNumber ||
    (normalizedWhatsappValue.length > 0 && isPhoneNumberValid(normalizedWhatsappValue));
  const pronounsAreValid =
    pronounSelection.trim().length > 0 &&
    (pronounSelection !== "custom" || customPronouns.trim().length > 0);
  const pronounError =
    pronounTouched && !pronounsAreValid
      ? pronounSelection.trim().length === 0
        ? "Select your pronouns"
        : "Enter your pronouns"
      : null;

  const photoDirty = profilePhotoDirty && (Boolean(profilePhotoFile) || removePhotoRequested);
  const badgePrefixEmoji = compareString(badgeForm.badgePrefixEmoji).trim();
  const badgeName = compareString(badgeForm.badgeName).trim();
  const badgeSuffixEmoji = compareString(badgeForm.badgeSuffixEmoji).trim();
  const badgeRequired = !externalAccount && currentUser?.badgeRequired !== false;

  useEffect(() => {
    if (!badgeRequired) {
      setBadgeBacksideQrSrc(null);
      return;
    }
    let active = true;
    const qrSourceName = buildBadgeCampaignSourceName(currentUser?.firstName, currentUser?.id ?? loggedUserId);

    QRCode.toDataURL(buildBadgeCampaignUrl(badgeCampaignBaseUrl, qrSourceName), {
      errorCorrectionLevel: "M",
      margin: 1,
      color: {
        dark: "#000000",
        light: "#FFFFFF",
      },
    })
      .then((value) => {
        if (active) {
          setBadgeBacksideQrSrc(value);
        }
      })
      .catch(() => {
        if (active) {
          setBadgeBacksideQrSrc(null);
        }
      });

    return () => {
      active = false;
    };
  }, [badgeRequired, badgeCampaignBaseUrl, currentUser?.firstName, currentUser?.id, loggedUserId]);

  if (!loggedUserId) {
    return (
      <Container size="sm" py="xl">
        <Card withBorder radius="lg" shadow="sm">
          <Stack>
            <Title order={3}>My Account</Title>
            <Text c="dimmed">Sign in to view and edit your profile.</Text>
            <Button component="a" href="/login" variant="filled">
              Go to login
            </Button>
          </Stack>
        </Card>
      </Container>
    );
  }

  const fullName = createNameFromUser(currentUser);
  const initials = makeInitials(fullName);

  return (
    <Container size="lg" py={{ base: 'lg', sm: 'xl' }} px={{ base: 'sm', sm: 'lg' }} className={accountStyles.page}>
      <LoadingOverlay visible={initialLoading} overlayProps={{ radius: 'lg', blur: 1 }} zIndex={200}/>
      <Stack gap="lg">
        <Stack gap="sm" align="center" py="sm">
          <Title order={1} size="h2">My Account</Title>
          <Text c="dimmed" size="sm">Manage your profile, contact details and account security.</Text>
        </Stack>
        <nav className={accountStyles.navigation} aria-label="Account Sections">
          {[['account-photo', 'Profile Photo'], ['account-details', 'Personal Details'], ['account-password', 'Password'], ...(badgeRequired ? [['account-badge', 'Badge']] : []), ...(!externalAccount ? [['account-staff', 'Staff Profile'], ['account-roles', 'Shift Roles']] : [])].map(([id, label]) =>
            <Button className={accountStyles.navButton} component="a" href={`#${id}`} key={id} variant="light" radius="xl">{label}</Button>)}
        </nav>
        {(selfProfileError || (!externalAccount && (usersState.error || staffProfilesState.error))) && (
          <Alert
            color="red"
            icon={<IconAlertCircle size={16} />}
            title="Sync issue"
            variant="light"
          >
            <Stack gap="xs">
              {selfProfileError && <Group justify="center"><Text size="sm" c="red.8">{selfProfileError}</Text><Button size="xs" variant="light" onClick={() => setSelfProfileRevision(value => value + 1)}>Retry profile</Button></Group>}
              {!externalAccount && usersState.error && (
                <Group gap="xs" justify="center" wrap="wrap">
                  <Text size="sm" c="red.8">
                    {usersState.error}
                  </Text>
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconRefresh size={14} />}
                    onClick={() => {
                      setUsersRequested(true);
                      dispatch(fetchUsers());
                    }}
                  >
                    Retry profile
                  </Button>
                </Group>
              )}
              {!externalAccount && staffProfilesState.error && (
                <Group gap="xs" justify="center" wrap="wrap">
                  <Text size="sm" c="red.8">
                    {staffProfilesState.error}
                  </Text>
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconRefresh size={14} />}
                    onClick={() => {
                      setStaffProfilesRequested(true);
                      dispatch(fetchStaffProfiles());
                    }}
                  >
                    Retry staff profile
                  </Button>
                </Group>
              )}
            </Stack>
          </Alert>
        )}


        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
          <AccountSection id="account-photo" title="Profile Photo" description="Upload a new photo or update your current avatar." icon={<IconCamera size={23}/>} actions={<>
                  <Button
                    variant="light"
                    size="sm"
                    disabled={!photoDirty || photoSaving}
                    onClick={handleResetProfilePhoto}
                  >
                    Reset
                  </Button>
                  <Button
                    leftSection={<IconDeviceFloppy size={16} />}
                    size="sm"
                    disabled={!photoDirty}
                    loading={photoSaving}
                    onClick={saveProfilePhoto}
                  >
                    Save photo
                  </Button>
                </>}>
            {photoFeedback && (
                <Alert
                  color={photoFeedback.type === "success" ? "teal" : "red"}
                  icon={<IconAlertCircle size={16} />}
                  variant="light"
                >
                  {photoFeedback.message}
                </Alert>
              )}
              <Stack align="center" gap="md">
                <Avatar
                  size={96}
                  radius="50%"
                  src={profilePhotoPreview ?? undefined}
                  style={{
                    background: profilePhotoPreview ? "transparent" : "linear-gradient(135deg, #4dabf7, #2148c0)",
                    color: profilePhotoPreview ? undefined : "white",
                    fontSize: "2rem",
                    fontWeight: 700,
                  }}
                >
                  {!profilePhotoPreview ? initials : null}
                </Avatar>
                <Stack gap="xs" w="100%" maw={460}>
                  <FileInput
                    accept="image/*"
                    label="Upload a new photo"
                    placeholder="Choose an image"
                    value={profilePhotoFile}
                    onChange={handleProfilePhotoChange}
                    clearable
                  />
                  <Group justify="center" gap="xs">
                    {(profilePhotoFile || removePhotoRequested) && (
                      <Button variant="light" size="xs" onClick={handleResetProfilePhoto} disabled={photoSaving}>
                        Cancel changes
                      </Button>
                    )}
                    {(profilePhotoPreview || remoteProfilePhotoUrl) && !removePhotoRequested && (
                      <Button
                        variant="subtle"
                        size="xs"
                        color="gray"
                        onClick={handleRemoveProfilePhoto}
                        disabled={photoSaving}
                      >
                        Remove current photo
                      </Button>
                    )}
                  </Group>
                  <Text size="xs" c={profilePhotoError ? "red.6" : "dimmed"}>
                    {profilePhotoError ?? "JPG, PNG, HEIC, or WEBP up to 10 MB."}
                  </Text>
                </Stack>
              </Stack>
          </AccountSection>
          <AccountSection id="account-password" title="Password" description="Use a unique password to keep your account secure." icon={<IconShieldLock size={23}/>} actions={<><Button
                  leftSection={<IconDeviceFloppy size={16} />}
                  size="sm"
                  onClick={savePassword}
                  disabled={!passwordRequirementsMet || passwordSaving}
                  loading={passwordSaving}
                >
                  Update password
                </Button>
              </>}>
            {passwordFeedback && (
                <Alert
                  color={passwordFeedback.type === "success" ? "teal" : "red"}
                  icon={<IconAlertCircle size={16} />}
                  variant="light"
                >
                  {passwordFeedback.message}
                </Alert>
              )}
              <SimpleGrid cols={1} spacing="md">
                <PasswordInput autoComplete="new-password"
                  label="New password"
                  placeholder="New password"
                  value={passwordForm.newPassword}
                  onChange={(event) =>
                    setPasswordForm((prev) => ({ ...prev, newPassword: event.currentTarget.value }))
                  }
                />
                <PasswordInput autoComplete="new-password"
                  label="Confirm password"
                  placeholder="Repeat password"
                  value={passwordForm.confirmPassword}
                  onChange={(event) =>
                    setPasswordForm((prev) => ({
                      ...prev,
                      confirmPassword: event.currentTarget.value,
                    }))
                  }
                />
              </SimpleGrid>
              <Text size="xs" c={passwordMismatch ? "red.6" : "dimmed"}>
                {passwordMismatch
                  ? "Passwords do not match."
                  : "Password must have at least 8 characters."}
              </Text>
          </AccountSection>
        </SimpleGrid>
        <AccountSection id="account-details" title="Personal Details" description="Keep your contact details up to date." icon={<IconUserCircle size={23}/>} actions={<>
                  <Button
                    variant="light"
                    size="sm"
                    disabled={!userDirty || userSaving}
                    onClick={() => {
                      setUserForm(userBaseline);
                      setPronounSelection(pronounBaselineState.selection);
                      setCustomPronouns(pronounBaselineState.custom);
                      setPronounTouched(false);
                      setEmailError(null);
                      setPhoneError(null);
                      setEmergencyPhoneError(null);
                      setEmergencyEmailError(null);
                      const nextPhoneParts = splitPhoneNumber(userBaseline.phone);
                      setPhoneCountryCode(nextPhoneParts.code);
                      setPhoneLocalNumber(nextPhoneParts.digits);
                      const nextEmergencyParts = splitPhoneNumber(userBaseline.emergencyContactPhone);
                      setEmergencyPhoneCountryCode(nextEmergencyParts.code);
                      setEmergencyPhoneLocalNumber(nextEmergencyParts.digits);
                      const normalizedBaselinePhone = normalizePhoneNumber(compareString(userBaseline.phone));
                      const normalizedBaselineWhatsapp = normalizePhoneNumber(
                        compareString(userBaseline.whatsappHandle),
                      );
                      const baselineWhatsappSame =
                        normalizedBaselineWhatsapp.length === 0 ||
                        normalizedBaselineWhatsapp === normalizedBaselinePhone;
                      setUseSameWhatsappNumber(baselineWhatsappSame);
                      const nextWhatsappParts = splitPhoneNumber(userBaseline.whatsappHandle);
                      setWhatsappCountryCode(baselineWhatsappSame ? nextPhoneParts.code : nextWhatsappParts.code);
                      setWhatsappLocalNumber(baselineWhatsappSame ? nextPhoneParts.digits : nextWhatsappParts.digits);
                      setWhatsappPhoneError(null);
                    }}
                  >
                    Reset
                  </Button>
                  <Button
                    leftSection={<IconDeviceFloppy size={16} />}
                    size="sm"
                    onClick={saveUser}
                    disabled={!userDirty}
                    loading={userSaving}
                  >
                    Save changes
                  </Button>
                </>}>
          {userFeedback && <Alert color={userFeedback.type === 'success' ? 'teal' : 'red'} icon={<IconAlertCircle size={16}/>} variant="light">{userFeedback.message}</Alert>}
          <Stack gap="lg"><fieldset className={accountStyles.fieldGroup}><legend>Basic Details</legend><div className={accountStyles.fields}>
<TextInput
                  label="First name"
                  placeholder="John"
                  value={userForm.firstName}
                  onChange={(event) =>
                    setUserForm((prev) => ({ ...prev, firstName: event.currentTarget.value }))
                  }
                />
<TextInput
                  label="Last name"
                  placeholder="Smith"
                  value={userForm.lastName}
                  onChange={(event) =>
                    setUserForm((prev) => ({ ...prev, lastName: event.currentTarget.value }))
                  }
                />
<TextInput
                  label="Username"
                  placeholder="Your OmniLodge username"
                  value={userForm.username}
                  onChange={(event) =>
                    setUserForm((prev) => ({ ...prev, username: event.currentTarget.value }))
                  }
                />
<TextInput type="email" autoComplete="email"
                  label="Email"
                  placeholder="you@example.com"
                  value={userForm.email}
                  onChange={handleUserEmailChange}
                  onBlur={handleUserEmailBlur}
                  error={emailError ?? undefined}
                />
<TextInput
                  label="Country of citizenship"
                  placeholder="Country"
                  value={userForm.countryOfCitizenship}
                  onChange={(event) =>
                    setUserForm((prev) => ({
                      ...prev,
                      countryOfCitizenship: event.currentTarget.value,
                    }))
                  }
                />
<TextInput
                  label="Date of birth"
                  placeholder="YYYY-MM-DD"
                  type="date"
                  value={userForm.dateOfBirth}
                  onChange={(event) =>
                    setUserForm((prev) => ({
                      ...prev,
                      dateOfBirth: event.currentTarget.value,
                    }))
                  }
                />
<Select classNames={{ option: accountStyles.centeredOption }}
                  label="Preferred pronouns"
                  placeholder="Select pronouns"
                  data={PRONOUN_OPTIONS}
                  value={pronounSelection || null}
                  onChange={handlePronounSelectionChange}
                  error={pronounError ?? undefined}
                />
{pronounSelection === "custom" && (
<TextInput
                  label="Self-described pronouns"
                  placeholder="e.g. Ze / Zir"
                  value={customPronouns}
                  onChange={handleCustomPronounChange}
                  error={pronounError ?? undefined}
                />
)}
</div></fieldset>
<fieldset className={accountStyles.fieldGroup}><legend>Contact Details</legend><div className={accountStyles.fields}>
<PhoneCodeSelectField textAlign="center" optionClassName={accountStyles.centeredOption}
                  label="Phone country code"
                  value={phoneCountryCode}
                  onChange={handlePhoneCountryCodeChange}
                  placeholder="+48"
                />
<TextInput inputMode="tel"
                  label="Phone number"
                  placeholder="555123456"
                  value={phoneLocalNumber}
                  onChange={handlePhoneLocalNumberChange}
                  onBlur={handlePhoneBlur}
                  error={phoneError ?? undefined}
                />
<Box className={accountStyles.fullRow}>
                  <Stack gap="xs">
                    <Switch
                      label="Use same number for WhatsApp"
                      checked={useSameWhatsappNumber}
                      onChange={(event) => handleUseSameWhatsappToggle(event.currentTarget.checked)}
                    />
                    {!useSameWhatsappNumber && (
                      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                        <PhoneCodeSelectField textAlign="center" optionClassName={accountStyles.centeredOption}
                          label="WhatsApp country code"
                          value={whatsappCountryCode}
                          onChange={handleWhatsappCountryCodeChange}
                          placeholder="+48"
                        />
                        <TextInput inputMode="tel"
                          label="WhatsApp number"
                          placeholder="555123456"
                          value={whatsappLocalNumber}
                          onChange={handleWhatsappLocalNumberChange}
                          onBlur={handleWhatsappBlur}
                          error={whatsappPhoneError ?? undefined}
                        />
                      </SimpleGrid>
                    )}
                    <Text size="xs" c={whatsappPhoneError ? "red.6" : "dimmed"}>
                      {useSameWhatsappNumber
                        ? "We'll use your primary phone number for WhatsApp."
                        : whatsappPhoneError ?? "Digits only; we'll format it automatically."}
                    </Text>
                  </Stack>
                </Box>
</div></fieldset>
{!externalAccount && (<fieldset className={accountStyles.fieldGroup}><legend>Emergency Contact</legend><div className={accountStyles.fields}>
<TextInput
                  label="Emergency contact name"
                  placeholder="Emergency contact"
                  value={userForm.emergencyContactName}
                  onChange={(event) =>
                    setUserForm((prev) => ({
                      ...prev,
                      emergencyContactName: event.currentTarget.value,
                    }))
                  }
                />
<TextInput
                  label="Emergency contact relationship"
                  placeholder="Parent, sibling..."
                  value={userForm.emergencyContactRelationship}
                  onChange={(event) =>
                    setUserForm((prev) => ({
                      ...prev,
                      emergencyContactRelationship: event.currentTarget.value,
                    }))
                  }
                />
<PhoneCodeSelectField textAlign="center" optionClassName={accountStyles.centeredOption}
                  label="Emergency phone country code"
                  value={emergencyPhoneCountryCode}
                  onChange={handleEmergencyPhoneCountryCodeChange}
                  placeholder="+48"
                />
<TextInput inputMode="tel"
                  label="Emergency contact phone"
                  placeholder="555123456"
                  value={emergencyPhoneLocalNumber}
                  onChange={handleEmergencyPhoneLocalChange}
                  onBlur={handleEmergencyPhoneBlur}
                  error={emergencyPhoneError ?? undefined}
                />
<TextInput
                  label="Emergency contact email"
                  placeholder="emergency@domain.com"
                  value={userForm.emergencyContactEmail}
                  onChange={handleEmergencyEmailChange}
                  onBlur={handleEmergencyEmailBlur}
                  error={emergencyEmailError ?? undefined}
                />
</div></fieldset>)}
{!externalAccount && (<fieldset className={accountStyles.fieldGroup}><legend>Your Stay</legend><div className={accountStyles.fields}>
<TextInput
                  label="Arrival date"
                  type="date"
                  value={userForm.arrivalDate}
                  onChange={(event) =>
                    setUserForm((prev) => ({ ...prev, arrivalDate: event.currentTarget.value }))
                  }
                  placeholder="YYYY-MM-DD"
                />
<TextInput
                  label="Departure date"
                  type="date"
                  value={userForm.departureDate}
                  onChange={(event) =>
                    setUserForm((prev) => ({ ...prev, departureDate: event.currentTarget.value }))
                  }
                  placeholder="YYYY-MM-DD"
                />
</div></fieldset>)}
{!externalAccount && (<fieldset className={accountStyles.fieldGroup}><legend>Social Profiles</legend><div className={accountStyles.fields}>
<Select classNames={{ option: accountStyles.centeredOption }}
                  label="Discovery source"
                  placeholder="How you heard about OmniLodge"
                  data={DISCOVERY_SOURCE_OPTIONS}
                  value={userForm.discoverySource || null}
                  onChange={(value) =>
                    setUserForm((prev) => ({
                      ...prev,
                      discoverySource: value ?? "",
                    }))
                  }
                  searchable
                  clearable
                />
<TextInput
                  label="Facebook profile URL"
                  placeholder="https://facebook.com/username"
                  value={userForm.facebookProfileUrl}
                  onChange={(event) =>
                    setUserForm((prev) => ({
                      ...prev,
                      facebookProfileUrl: event.currentTarget.value,
                    }))
                  }
                />
<TextInput
                  label="Instagram profile URL"
                  placeholder="https://instagram.com/username"
                  value={userForm.instagramProfileUrl}
                  onChange={(event) =>
                    setUserForm((prev) => ({
                      ...prev,
                      instagramProfileUrl: event.currentTarget.value,
                    }))
                  }
                />
</div></fieldset>)}
{!externalAccount && (<fieldset className={accountStyles.fieldGroup}><legend>Dietary & Health Information</legend><div className={accountStyles.fields}>
<Textarea
                label="Dietary restrictions"
                placeholder="Vegan, gluten-free, etc."
                minRows={2}
                value={userForm.dietaryRestrictions}
                onChange={(event) =>
                  setUserForm((prev) => ({ ...prev, dietaryRestrictions: event.currentTarget.value }))
                }
              />
<Textarea
                label="Allergies"
                placeholder="List any allergies we should know about"
                minRows={2}
                value={userForm.allergies}
                onChange={(event) =>
                  setUserForm((prev) => ({ ...prev, allergies: event.currentTarget.value }))
                }
              />
<Textarea
                label="Medical notes"
                placeholder="Optional medical information for coordinators"
                minRows={2}
                value={userForm.medicalNotes}
                onChange={(event) =>
                  setUserForm((prev) => ({ ...prev, medicalNotes: event.currentTarget.value }))
                }
              />
</div></fieldset>)}</Stack>
        </AccountSection>
        {badgeRequired && <AccountSection id="account-badge" title="Badge" description="Customize the text and emojis printed on your staff badge." icon={<IconIdBadge size={23}/>} actions={<>
                  <Button
                    variant="light"
                    size="sm"
                    disabled={!badgeDirty || badgeSaving || badgePrintSending}
                    onClick={() => {
                      setBadgeForm(badgeBaseline);
                      setBadgeFeedback(null);
                    }}
                  >
                    Reset
                  </Button>
                  <Button
                    leftSection={<IconPrinter size={16} />}
                    size="sm"
                    variant="light"
                    onClick={handleSendBadgeToPrint}
                    disabled={badgeSaving}
                    loading={badgePrintSending}
                  >
                    Send to Print
                  </Button>
                  <Button
                    leftSection={<IconDeviceFloppy size={16} />}
                    size="sm"
                    onClick={saveBadge}
                    disabled={!badgeDirty || badgePrintSending}
                    loading={badgeSaving}
                  >
                    Save badge
                  </Button>
                </>}>
          {badgeFeedback && (
                <Alert
                  color={badgeFeedback.type === "success" ? "teal" : "red"}
                  icon={<IconAlertCircle size={16} />}
                  variant="light"
                >
                  {badgeFeedback.message}
                </Alert>
              )}
              <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg" style={{ alignItems: "center" }}>
                <Stack gap="md" align="center">
                  <StaffBadgeFrontPreview
                    templateSrc={badgeTemplateSrc}
                    badgeName={badgeName}
                    prefixEmoji={badgePrefixEmoji}
                    suffixEmoji={badgeSuffixEmoji}
                    maxWidth={420}
                  />
                  <Box
                    style={{
                      position: "relative",
                      width: "100%",
                      maxWidth: 230,
                      marginInline: "auto",
                    }}
                  >
                    <Box
                      component="img"
                      src={BADGE_BACKSIDE_TEMPLATE_SRC}
                      alt="Staff badge backside preview"
                      style={{ display: "block", width: "100%", height: "auto" }}
                    />
                    {badgeBacksideQrSrc ? (
                      <Box
                        component="img"
                        src={badgeBacksideQrSrc}
                        alt="Personalized join the party QR code preview"
                        style={{
                          position: "absolute",
                          ...BADGE_BACKSIDE_QR_STYLE,
                          display: "block",
                          objectFit: "contain",
                        }}
                      />
                    ) : null}
                  </Box>
                </Stack>
                <Stack gap="md">
                  <TextInput
                    label="Badge name"
                    placeholder="Alex Marin"
                    value={badgeForm.badgeName}
                    onChange={(event) =>
                      setBadgeForm((prev) => ({ ...prev, badgeName: event.currentTarget.value }))
                    }
                  />
                  <TextInput
                    label="Prefix emoji"
                    placeholder="Prefix emoji"
                    value={badgeForm.badgePrefixEmoji}
                    onChange={(event) =>
                      setBadgeForm((prev) => ({ ...prev, badgePrefixEmoji: event.currentTarget.value }))
                    }
                  />
                  <TextInput
                    label="Suffix emoji"
                    placeholder="Suffix emoji"
                    value={badgeForm.badgeSuffixEmoji}
                    onChange={(event) =>
                      setBadgeForm((prev) => ({ ...prev, badgeSuffixEmoji: event.currentTarget.value }))
                    }
                  />
                  <Text size="xs" c="dimmed">
                    Leave either emoji field empty if you do not want it printed.
                  </Text>
                </Stack>
              </SimpleGrid>
        </AccountSection>}
        {!externalAccount && (<SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
          <AccountSection id="account-staff" title="Staff Profile" description="Your staff details, managed by the OmniLodge team." icon={<IconBriefcase size={23}/>}>
            <div className={accountStyles.readOnlyValues}>
              <Stack gap={4}><Text size="sm" c="dimmed">Staff type</Text><Text fw={600}>{staffTypeLabel}</Text></Stack>
              <Stack gap={4}><Text size="sm" c="dimmed">Lives in volunteer accommodation</Text><Text fw={600}>{livesInAccomLabel}</Text></Stack>
              <Stack gap={4} align="center"><Text size="sm" c="dimmed">Staff status</Text><Badge color={staffActiveColor} variant="light">{staffActiveLabel}</Badge></Stack>
            </div>
            {!currentStaffProfile && <Text size="sm" c="dimmed">No staff profile has been configured yet.</Text>}
            <Text size="xs" c="dimmed">Contact your coordinator if any of these values need to be updated.</Text>
          </AccountSection>
          <AccountSection id="account-roles" title="Shift Roles" description="Review the roles you are currently cleared to cover." icon={<IconUsersGroup size={23}/>}>
            {shiftRolesQuery.isError || shiftRoleAssignmentsQuery.isError ? (
                <Alert color="red" icon={<IconAlertCircle size={16} />} variant="light">
                  {shiftRolesQuery.isError
                    ? toMessage(shiftRolesQuery.error, "Unable to load shift roles.")
                    : toMessage(
                        shiftRoleAssignmentsQuery.error,
                        "Unable to load your current assignments.",
                      )}
                </Alert>
              ) : assignedRoleEntries.length > 0 ? (
                <Group justify="center" gap="xs" wrap="wrap">
                  {assignedRoleEntries.map((entry) => (
                    <Badge key={entry.id} variant="light">
                      {entry.label}
                    </Badge>
                  ))}
                </Group>
              ) : (
                <Text size="sm" c="dimmed">
                  No shift roles have been assigned yet.
                </Text>
              )}
              <Text size="xs" c="dimmed">
                Reach out to the scheduling team if your availability or permissions change.
              </Text>
          </AccountSection>
        </SimpleGrid>)}
        {!externalAccount && <StaffFreeAccountCard key={loggedUserId}/>}
        <Group justify="center"><Button component="a" href="/mcp/connections" variant="light">ChatGPT Connections</Button></Group>
      </Stack>
    </Container>
  );
};

export default MyAccount;
