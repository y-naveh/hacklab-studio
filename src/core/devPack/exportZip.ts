import JSZip from 'jszip';
import { PackGroup } from './schema';
import { StoredLevelProgress } from './storage';

export interface ExportableLevel {
  id: string;
  title: string;
  starterCode: string;
  exportFilename?: string;
}

export interface GroupExportResult {
  fileCount: number;
  solvedCount: number;
  zipFilename: string;
  blob: Blob;
}

function sanitizeZipFileName(label: string): string {
  const base = label
    .replace(/\(\.zip\)/gi, '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${base || 'export'}.zip`;
}

/**
 * Dynamically builds a ZIP archive for any pack group that defines
 * `exportZipLabel` and `exportLevelIds`, using each level's `exportFilename`.
 * Contains zero hardcoded group or submission names.
 */
export async function buildGroupExportZip(
  group: PackGroup,
  levels: ExportableLevel[],
  progress: Record<string, StoredLevelProgress>,
  defaultExt: '.hdl' | '.asm'
): Promise<GroupExportResult> {
  const zip = new JSZip();
  const levelMap = new Map(levels.map((l) => [l.id, l]));
  const ids = group.exportLevelIds ?? [];

  let fileCount = 0;
  let solvedCount = 0;

  for (const id of ids) {
    const lvl = levelMap.get(id);
    if (!lvl) continue;
    const prog = progress[id];
    const filename = lvl.exportFilename || `${lvl.id}${defaultExt}`;
    const content = prog?.code ?? lvl.starterCode;
    zip.file(filename, content);
    fileCount++;
    if (prog?.solved) solvedCount++;
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const zipFilename = sanitizeZipFileName(group.exportZipLabel || group.title);
  return { fileCount, solvedCount, zipFilename, blob };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerTextDownload(text: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  triggerBlobDownload(new Blob([text], { type: mime }), filename);
}
