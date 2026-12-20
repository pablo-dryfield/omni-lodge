import axios from '../utils/axiosInstance';
export type CompetitorListing = { platformId: number; url: string; label: string; method: 'public-page' | 'google-maps' | 'manual'; enabled: boolean };
export type TrackedCompetitor = { id: string; name: string; isOwn: boolean; enabled: boolean; listings: CompetitorListing[] };
export type CompetitorTrackingConfig = { enabled: boolean; hour: number; checksPerDay: number; competitors: TrackedCompetitor[] };
export type CompetitorSource = {
  key: string; competitorId: string; platformId: number; url: string; label: string; enabled: boolean;
  latest: { date: string; reviewCount: number; rating: number | null; ratingMax: number; observedAt: string; method: string } | null;
  dailyChange: number | null;
  check: { status: string; checkedAt: string; error: string | null } | null;
};
export type CompetitorSnapshot = { sourceKey: string; date: string; reviewCount: number; rating: number | null; ratingMax: number; observedAt: string; method: string };
export type CompetitorOverview = {
  config: CompetitorTrackingConfig; today: string; start: string; timeZone: string; schedule: string[]; running: boolean;
  platforms: { id: number; name: string; slug: string; isActive: boolean; platformUrl: string | null }[];
  sources: CompetitorSource[]; snapshots: CompetitorSnapshot[];
};
export const getCompetitors = async (days: number): Promise<CompetitorOverview> => (await axios.get('/competitors', { params: { days } })).data;
export const checkCompetitors = async (sourceKey?:string): Promise<void> => { await axios.post('/competitors/check',sourceKey?{sourceKey}:undefined); };
export const saveCompetitorConfig = async (config: CompetitorTrackingConfig, reason: string): Promise<void> => { await axios.put('/competitors/configuration', { config, reason }); };
export const saveCompetitorObservation = async (sourceKey: string, reviewCount: number, rating: number | null, ratingMax: number, reason: string): Promise<void> => { await axios.post('/competitors/observations', { sourceKey, reviewCount, rating, ratingMax, reason }); };
