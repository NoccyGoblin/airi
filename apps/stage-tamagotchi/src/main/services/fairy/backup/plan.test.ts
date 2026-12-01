import { describe, expect, it } from 'vitest'

import { backupDrive, backupDue, backupsToDelete } from './plan'

describe('backupDrive', () => {
  it('picks the other drive with the most free space', () => {
    const drives = [{ id: 'C:', freeBytes: 900 }, { id: 'D:', freeBytes: 100 }, { id: 'E:', freeBytes: 500 }]
    expect(backupDrive(drives, 'C:')?.id).toBe('E:')
  })

  it('finds nothing when the system drive is the only one', () => {
    expect(backupDrive([{ id: 'C:', freeBytes: 900 }], 'c:')).toBeUndefined()
  })
})

describe('backupsToDelete', () => {
  it('keeps the newest days and leaves other folders alone', () => {
    const names = ['2026-11-28', '2026-12-01', 'my stuff', '2026-11-30', '2026-11-29']
    expect(backupsToDelete(names, 2)).toEqual(['2026-11-29', '2026-11-28'])
  })

  it('always keeps at least one backup', () => {
    expect(backupsToDelete(['2026-12-01', '2026-11-30'], 0)).toEqual(['2026-11-30'])
  })
})

describe('backupDue', () => {
  it('waits until the last backup is old enough', () => {
    expect(backupDue(0, 1_000, 500)).toBe(true)
    expect(backupDue(800, 1_000, 500)).toBe(false)
  })
})
