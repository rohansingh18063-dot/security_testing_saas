/** Thrown by StorageService.uploadStream when the stream exceeds maxBytes. */
export class StorageLimitError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`Upload exceeds the limit of ${maxBytes} bytes`);
    this.name = 'StorageLimitError';
    this.maxBytes = maxBytes;
  }
}
