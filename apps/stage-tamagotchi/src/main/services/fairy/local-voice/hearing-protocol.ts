/** FAIRY: the messages between the main process and the hearing process (./hearing-process.ts). */

export interface HearingRequest {
  id: number
  model: { id: string, dtype: 'fp32' | 'q8' }
  /** Mono audio at 16 kHz. */
  samples: Float32Array
}

export type HearingReply
  = | { type: 'text', id: number, text: string }
    | { type: 'error', id: number, message: string }
    | { type: 'log', message: string }
