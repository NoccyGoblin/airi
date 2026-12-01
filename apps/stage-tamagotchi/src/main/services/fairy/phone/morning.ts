import { useLogg } from '@guiiai/logg'
import { errorMessageFrom } from '@moeru/std'
import { format } from 'date-fns'

/**
 * FAIRY: the morning message. The phone app asks for it at the first unlock of the day, with the phone's rough
 * location. The weather comes from Open-Meteo, which needs no account. Only a location rounded to about 10 km leaves
 * the PC, and only to Open-Meteo.
 */

const log = useLogg('fairy-phone').useGlobalConfig()
const WEATHER_TIMEOUT_MS = 6_000

export interface MorningWeather {
  now: number
  code: number
  low: number
  high: number
  rainChance?: number
}

/** Words for the WMO weather codes that Open-Meteo uses. */
export function weatherWords(code: number) {
  if (code === 0)
    return 'clear sky'
  if (code <= 2)
    return 'partly cloudy'
  if (code === 3)
    return 'overcast'
  if (code <= 48)
    return 'fog'
  if (code <= 57)
    return 'drizzle'
  if (code <= 67)
    return 'rain'
  if (code <= 77)
    return 'snow'
  if (code <= 82)
    return 'rain showers'
  if (code <= 86)
    return 'snow showers'
  return 'thunderstorm'
}

/** Rounds a coordinate to one decimal, about 10 km, so no exact place leaves the PC. */
export function roughCoordinate(value: number) {
  return Math.round(value * 10) / 10
}

/** Today's weather at a rough location, or nothing when Open-Meteo does not answer. */
export async function fetchMorningWeather(latitude: number, longitude: number): Promise<MorningWeather | undefined> {
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.searchParams.set('latitude', String(roughCoordinate(latitude)))
  url.searchParams.set('longitude', String(roughCoordinate(longitude)))
  url.searchParams.set('current', 'temperature_2m,weather_code')
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_probability_max')
  url.searchParams.set('timezone', 'auto')
  url.searchParams.set('forecast_days', '1')
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) })
    if (!response.ok)
      throw new Error(`Open-Meteo answered ${response.status}`)
    const data = await response.json() as {
      current?: { temperature_2m?: number, weather_code?: number }
      daily?: { temperature_2m_max?: number[], temperature_2m_min?: number[], precipitation_probability_max?: (number | null)[] }
    }
    const now = data.current?.temperature_2m
    const code = data.current?.weather_code
    const high = data.daily?.temperature_2m_max?.[0]
    const low = data.daily?.temperature_2m_min?.[0]
    if (now === undefined || code === undefined || high === undefined || low === undefined)
      return undefined
    return { now, code, low, high, rainChance: data.daily?.precipitation_probability_max?.[0] ?? undefined }
  }
  catch (error) {
    log.warn(`no weather for the morning message: ${errorMessageFrom(error)}`)
    return undefined
  }
}

/** The notice that asks her for the morning message. It gives the facts. Her card decides how she says it. */
export function morningNotice(at: Date, weather: MorningWeather | undefined) {
  const parts = [`Morning: the owner just unlocked their phone for the first time today. It is ${format(at, 'EEEE d MMMM, HH:mm')}.`]
  if (weather) {
    const rain = weather.rainChance !== undefined ? `, ${weather.rainChance}% chance of rain` : ''
    parts.push(`The weather where they are: ${Math.round(weather.now)}°C and ${weatherWords(weather.code)} now, ${Math.round(weather.low)} to ${Math.round(weather.high)}°C today${rain}.`)
  }
  parts.push('Write them a short good-morning message for their phone. It shows as a notification, so keep it to two or three sentences.')
  return parts.join(' ')
}
