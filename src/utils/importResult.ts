export type ImportRejectionReason =
  | 'limit'
  | 'format'
  | 'size'
  | 'pixels'
  | 'failed'
  | 'rejected';

export interface RejectedImportFile {
  file: File;
  reason: ImportRejectionReason;
}

/** Structured result used by system-share imports to retain every rejected file. */
export interface FileImportResult {
  accepted: File[];
  rejected: RejectedImportFile[];
  /** The import was not started because another import is still running. */
  deferred?: boolean;
}
