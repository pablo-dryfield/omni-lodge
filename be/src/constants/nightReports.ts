export const DID_NOT_OPERATE_NOTE = "The activity didn't operate.";

export const isDidNotOperateNote = (notes: string | null) =>
  notes?.trim().toLowerCase() === DID_NOT_OPERATE_NOTE.toLowerCase();
