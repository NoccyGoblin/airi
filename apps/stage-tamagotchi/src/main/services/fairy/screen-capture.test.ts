import { describe, expect, it } from 'vitest'

import { captureJpegScript, hideList } from './screen-capture'

describe('hideList', () => {
  it('quotes app names as a PowerShell array', () => {
    expect(hideList(['discord', 'Discord PTB'])).toBe('@(\'discord\', \'Discord PTB\')')
    expect(hideList([])).toBe('@()')
  })

  it('drops characters that could break the script', () => {
    expect(hideList(['disc\'ord; Remove-Item C:/temp', '$()'])).toBe('@(\'discord Remove-Item Ctemp\')')
  })
})

describe('captureJpegScript', () => {
  it('passes the apps to hide to the capture', () => {
    expect(captureJpegScript({ x: 0, y: 0, width: 100, height: 50 }, 100, 80, ['discord'])).toContain('Get-FairyShot 0 0 100 50 100 50 @(\'discord\')')
  })
})
