export const SUPPORTED_UPLOAD_EXTS = new Set([
  ".udf",
  ".tif",
  ".tiff",
  ".pdf",
  ".docx",
  ".rtf",
  ".txt",
  ".md",
  ".png",
  ".jpg",
  ".jpeg",
  ".bmp",
  ".webp",
]);

export interface FolderScanResult {
  accepted: File[];
  skippedCount: number;
  folderCount: number;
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
  if (!incoming) return { accepted: [], skippedCount: 0, folderCount: 0 };
  const arr = Array.from(incoming);
  const accepted: File[] = [];
  let skippedCount = 0;
  const folders = new Set<string>();

  for (const f of arr) {
    const rel = (f as any).webkitRelativePath as string | undefined;
    if (rel && rel.includes("/")) {
      folders.add(rel.split("/")[0]);
    }
    if (isSupportedUploadFile(f)) {
      accepted.push(f);
    } else {
      skippedCount += 1;
    }
  }
  return { accepted, skippedCount, folderCount: folders.size };
}

export function mergeUniqueFiles(existing: File[], incoming: File[]): File[] {
  const seen = new Set(
    existing.map((f) => `${(f as any).webkitRelativePath || f.name}::${f.size}::${f.lastModified}`)
  );
  const next = [...existing];
  for (const f of incoming) {
    const key = `${(f as any).webkitRelativePath || f.name}::${f.size}::${f.lastModified}`;
    if (!seen.has(key)) {
      seen.add(key);
      next.push(f);
    }
  }
  return next;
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

async function traverseEntry(entry: any, prefix = ""): Promise<{ files: File[]; skipped: number }> {
  if (!entry) return { files: [], skipped: 0 };
  if (entry.isFile) {
    return new Promise((resolve) => {
      entry.file(
        (file: File) => {
          if (isSupportedUploadFile(file)) {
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
            resolve({ files: [file], skipped: 0 });
          } else {
            resolve({ files: [], skipped: 1 });
          }
        },
        () => resolve({ files: [], skipped: 0 })
      );
    });
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const allFiles: File[] = [];
    let skipped = 0;
    const nextPrefix = `${prefix}${entry.name}/`;
    for (const child of children) {
      const sub = await traverseEntry(child, nextPrefix);
      allFiles.push(...sub.files);
      skipped += sub.skipped;
    }
    return { files: allFiles, skipped };
  }
  return { files: [], skipped: 0 };
}

/**
 * Sürükle-bırak (DataTransfer) içinden tek/çoklu dosyaları VE birden fazla klasörü
 * alt klasörleriyle birlikte özyinelemeli olarak tarar.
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
  let folderCount = 0;

  for (const entry of entries) {
    if (entry.isDirectory) folderCount += 1;
    const res = await traverseEntry(entry);
    accepted.push(...res.files);
    skippedCount += res.skipped;
  }

  return { accepted, skippedCount, folderCount };
}
