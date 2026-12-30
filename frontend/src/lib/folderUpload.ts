export const SUPPORTED_UPLOAD_EXTS = new Set([
  ".udf",
  ".tif",
  ".tiff",
  ".pdf",
  ".docx",
  ".rtf",
  ".txt",
  ".md",
]);

export const MAX_UPLOAD_FILE_MB = 10;
export const MAX_UPLOAD_FILE_BYTES = MAX_UPLOAD_FILE_MB * 1024 * 1024;

export interface FolderScanResult {
  accepted: File[];
  skippedCount: number;
  skippedJpegCount: number;
  skippedTooLargeCount: number;
  folderCount: number;
}

const BLOCKED_IMAGE_EXTS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".bmp",
  ".webp",
  ".gif",
  ".heic",
  ".heif",
  ".svg",
  ".ico",
]);

export function isJpegFile(file: File): boolean {
  const name = (file.name || "").trim().toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return BLOCKED_IMAGE_EXTS.has(name.slice(dot));
}

export function isSupportedUploadFile(file: File): boolean {
  const name = (file.name || "").trim();
  if (!name || name.startsWith(".") || name.startsWith("~$")) return false;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  const ext = name.slice(dot).toLowerCase();
  return SUPPORTED_UPLOAD_EXTS.has(ext);
}

export function filterSupportedFiles(incoming: FileList | File[] | null): FolderScanResult {
  if (!incoming) return { accepted: [], skippedCount: 0, skippedJpegCount: 0, skippedTooLargeCount: 0, folderCount: 0 };
  const arr = Array.from(incoming);
  const accepted: File[] = [];
  let skippedCount = 0;
  let skippedJpegCount = 0;
  let skippedTooLargeCount = 0;
  const folders = new Set<string>();

  for (const f of arr) {
    const rel = (f as any).webkitRelativePath as string | undefined;
    if (rel && rel.includes("/")) {
      folders.add(rel.split("/")[0]);
    }
    if (isJpegFile(f)) {
      skippedJpegCount += 1;
      skippedCount += 1;
    } else if (!isSupportedUploadFile(f)) {
      skippedCount += 1;
    } else if (f.size > MAX_UPLOAD_FILE_BYTES) {
      skippedTooLargeCount += 1;
      skippedCount += 1;
    } else {
      accepted.push(f);
    }
  }
  return { accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount: folders.size };
}

export function mergeUniqueFiles(existing: File[], incoming: File[]): { files: File[]; duplicateInBatch: number } {
  const seenNames = new Set(existing.map((f) => (f.name || "").trim().toLowerCase()));
  const next = [...existing];
  let duplicateInBatch = 0;
  for (const f of incoming) {
    const key = (f.name || "").trim().toLowerCase();
    if (!seenNames.has(key)) {
      seenNames.add(key);
      next.push(f);
    } else {
      duplicateInBatch += 1;
    }
  }
  return { files: next, duplicateInBatch };
}

function readAllDirectoryEntries(reader: any): Promise<any[]> {
  return new Promise((resolve) => {
    const entries: any[] = [];
    function readBatch() {
      reader.readEntries(
        (batch: any[]) => {
          if (!batch || batch.length === 0) {
            resolve(entries);
          } else {
            entries.push(...batch);
            readBatch();
          }
        },
        () => resolve(entries)
      );
    }
    readBatch();
  });
}

async function traverseEntry(
  entry: any,
  prefix = ""
): Promise<{ files: File[]; skipped: number; skippedJpeg: number; skippedTooLarge: number }> {
  if (!entry) return { files: [], skipped: 0, skippedJpeg: 0, skippedTooLarge: 0 };
  if (entry.isFile) {
    return new Promise((resolve) => {
      entry.file(
        (file: File) => {
          if (isJpegFile(file)) {
            resolve({ files: [], skipped: 1, skippedJpeg: 1, skippedTooLarge: 0 });
          } else if (!isSupportedUploadFile(file)) {
            resolve({ files: [], skipped: 1, skippedJpeg: 0, skippedTooLarge: 0 });
          } else if (file.size > MAX_UPLOAD_FILE_BYTES) {
            resolve({ files: [], skipped: 1, skippedJpeg: 0, skippedTooLarge: 1 });
          } else {
            if (prefix && !(file as any).webkitRelativePath) {
              try {
                Object.defineProperty(file, "webkitRelativePath", {
                  value: `${prefix}${file.name}`,
                  configurable: true,
                });
              } catch {
                // yoksay
              }
            }
            resolve({ files: [file], skipped: 0, skippedJpeg: 0, skippedTooLarge: 0 });
          }
        },
        () => resolve({ files: [], skipped: 0, skippedJpeg: 0, skippedTooLarge: 0 })
      );
    });
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const allFiles: File[] = [];
    let skipped = 0;
    let skippedJpeg = 0;
    let skippedTooLarge = 0;
    const nextPrefix = `${prefix}${entry.name}/`;
    for (const child of children) {
      const sub = await traverseEntry(child, nextPrefix);
      allFiles.push(...sub.files);
      skipped += sub.skipped;
      skippedJpeg += sub.skippedJpeg;
      skippedTooLarge += sub.skippedTooLarge;
    }
    return { files: allFiles, skipped, skippedJpeg, skippedTooLarge };
  }
  return { files: [], skipped: 0, skippedJpeg: 0, skippedTooLarge: 0 };
}

/**
 * Sürükle-bırak (DataTransfer) içinden tek/çoklu dosyaları VE birden fazla klasörü
 * alt klasörleriyle birlikte özyinelemeli olarak tarar. Görsel, 10 MB üstü ve sistem dosyalarını otomatik eler.
 */
export async function extractFilesFromDataTransfer(dt: DataTransfer): Promise<FolderScanResult> {
  const items = dt.items ? Array.from(dt.items) : [];
  const entries = items
    .map((it) => (typeof (it as any).webkitGetAsEntry === "function" ? (it as any).webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entries.length === 0) {
    return filterSupportedFiles(dt.files);
  }

  const accepted: File[] = [];
  let skippedCount = 0;
  let skippedJpegCount = 0;
  let skippedTooLargeCount = 0;
  let folderCount = 0;

  for (const entry of entries) {
    if (entry.isDirectory) folderCount += 1;
    const res = await traverseEntry(entry);
    accepted.push(...res.files);
    skippedCount += res.skipped;
    skippedJpegCount += res.skippedJpeg;
    skippedTooLargeCount += res.skippedTooLarge;
  }

  return { accepted, skippedCount, skippedJpegCount, skippedTooLargeCount, folderCount };
}
