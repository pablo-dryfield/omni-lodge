import axios from "../utils/axiosInstance";
import { partnerPreviewParams } from "./partners";

export type AffiliatePhoto = { id: string; url: string; alt: string };
export type PhotoScope = { partnerId?: number; userId?: number };
export type PhotoRequest = PhotoScope & { destination: string };

function request({ partnerId, userId, destination }: PhotoRequest) {
  return partnerId
    ? { path: `/partners/${partnerId}/tracking-links/photos`, params: { userId, destination, ...partnerPreviewParams() } }
    : { path: "/affiliates/links/photos", params: { destination } };
}

export async function listPhotos(input: PhotoRequest, signal: AbortSignal) {
  const { path, params } = request(input);
  const { data } = await axios.get<{ photos: AffiliatePhoto[] }>(path, { params, signal, timeout: 15000 });
  return data.photos;
}

export async function fetchPhoto(input: PhotoRequest, photoId: string, signal: AbortSignal) {
  const { path, params } = request(input);
  const { data } = await axios.get<Blob>(path + "/download", {
    params: { ...params, photoId }, responseType: "blob", signal, timeout: 30000,
  });
  if (data.type !== "image/jpeg" || !data.size) throw new Error("Invalid photo");
  return data;
}
