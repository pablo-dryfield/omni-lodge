import { bookingTextBmp, extractConfidentGygTextReferences, type BookingTextFrame } from './bookingTextProtocol';

export type BookingTesseractApi = {
  Init(path: string | null, language: string, mode: number, config: string | undefined): number;
  SetPageSegMode(mode: number): void;
  SetVariable(name: string, value: string): boolean;
  SetImageFile(orientation: number, angle: number): number;
  GetUTF8Text(): string;
  GetTSVText(page: number): string;
  Clear(): void; End(): void;
};
export type BookingTesseractModule = {
  FS: { writeFile(path: string, bytes: Uint8Array): void };
  destroy(api: BookingTesseractApi): void;
  TessBaseAPI: new () => BookingTesseractApi;
};

export function createBookingTextEngine(core: BookingTesseractModule, trainedData: Uint8Array) {
  core.FS.writeFile('/eng.traineddata', trainedData);
  const api = new core.TessBaseAPI();
  if (api.Init(null, 'eng', 1, undefined) !== 0) { core.destroy(api); throw new Error('Text model initialization failed'); }
  api.SetPageSegMode(11); // Sparse text: look anywhere in the full camera frame.
  api.SetVariable('user_defined_dpi', '180');
  let closed = false;
  return {
    recognize(frame: BookingTextFrame): string[] {
      if (closed) throw new Error('Text reader is closed');
      const bytes = bookingTextBmp(frame);
      try {
        core.FS.writeFile('/input', bytes);
        if (api.SetImageFile(1, 0) === 1) throw new Error('Camera image could not be read');
        api.GetUTF8Text();
        return extractConfidentGygTextReferences(api.GetTSVText(0));
      } finally { api.Clear(); }
    },
    close() { if (!closed) { closed = true; try { api.End(); } finally { core.destroy(api); } } },
  };
}
