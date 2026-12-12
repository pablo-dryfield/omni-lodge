import HttpError from "../../errors/HttpError.js";
let active = 0;
const pending: Array<() => void> = [];
export async function withMediaCapacity<T>(work: () => Promise<T>): Promise<T> {
  if (active >= 2) {
    if (pending.length >= 8)
      throw new HttpError(
        503,
        "Media processing is busy. Please try again shortly.",
      );
    await new Promise<void>((resolve) => pending.push(resolve));
  } else active++;
  try {
    return await work();
  } finally {
    const next = pending.shift();
    if (next) next();
    else active--;
  }
}
