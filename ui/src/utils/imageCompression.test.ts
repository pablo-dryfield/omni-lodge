import { compressImageFile } from './imageCompression';

describe('image preparation deadline', () => {
  const originalBitmap = window.createImageBitmap;
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(window, 'createImageBitmap', { configurable: true, writable: true, value: originalBitmap });
  });
  it('releases the form with its original file when a mobile decoder never responds', async () => {
    Object.defineProperty(window, 'createImageBitmap', { configurable: true, writable: true, value: jest.fn(() => new Promise(() => undefined)) });
    const file = new File(['image'], 'payment.jpg', { type: 'image/jpeg' });
    const pending = compressImageFile(file, { force: true });
    jest.advanceTimersByTime(20_000);
    await expect(pending).resolves.toBe(file);
  });
  it('clears the deadline after a non-image file returns immediately', async () => {
    const file = new File(['document'], 'note.txt', { type: 'text/plain' });
    await expect(compressImageFile(file)).resolves.toBe(file);
    expect(jest.getTimerCount()).toBe(0);
  });
});
