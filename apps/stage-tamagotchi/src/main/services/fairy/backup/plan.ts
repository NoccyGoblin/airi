/** FAIRY: the small decisions of her daily backup. See ./index.ts. */

export interface Drive {
  /** For example `D:`. */
  id: string
  freeBytes: number
}

/** The drive for backups: the fixed drive with the most free space that is not the system drive. */
export function backupDrive(drives: readonly Drive[], systemDrive: string) {
  return drives
    .filter(drive => drive.id.toUpperCase() !== systemDrive.toUpperCase())
    .sort((a, b) => b.freeBytes - a.freeBytes)[0]
}

/** A backup folder name is the day, for example `2026-12-01`. */
export const BACKUP_NAME = /^\d{4}-\d{2}-\d{2}$/

/** The backup folders to delete, so the newest `keep` stay. Other folders are never touched. */
export function backupsToDelete(names: readonly string[], keep: number) {
  return names.filter(name => BACKUP_NAME.test(name)).sort().reverse().slice(Math.max(1, keep))
}

/** Whether the last backup is old enough for a new one. */
export function backupDue(lastAt: number, now: number, everyMs: number) {
  return now - lastAt >= everyMs
}
