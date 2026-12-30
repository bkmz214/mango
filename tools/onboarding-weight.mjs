// Масштаб старой (до онбординга) истории прослушиваний.
//
// После явного уточнения вкуса первый выбор не должен тонуть в старой истории:
// первую неделю события до онбординга не звучат, затем их вес плавно
// возвращается (через месяц ~80%). Раньше эта логика жила только в personal-волне;
// /weekly, /mix, /station и /wave?scope=new её теряли — один и тот же пользователь
// получал разные рекомендации в зависимости от экрана.
export const ONBOARDING_GRACE_DAYS = 7
export const ONBOARDING_RETURN_DAYS = 14

export function onboardingWeightScale(onboardingTsMs, now = Date.now()) {
  const ts = Number(onboardingTsMs) || 0
  if (!(ts > 0)) return 1
  const daysSince = Math.max(0, (now - ts) / 86400000)
  return daysSince <= ONBOARDING_GRACE_DAYS ? 0 : 1 - Math.exp(-(daysSince - ONBOARDING_GRACE_DAYS) / ONBOARDING_RETURN_DAYS)
}

export function onboardingWeightedEvents(events = [], onboardingTsMs = 0, now = Date.now()) {
  const list = Array.isArray(events) ? events : []
  const ts = Number(onboardingTsMs) || 0
  if (!ts) return list
  const scale = onboardingWeightScale(ts, now)
  if (scale >= 1) return list
  return list.map((event) => {
    const eventTs = Number(event?.ts) || 0
    return eventTs < ts ? { ...event, weightScale: scale } : event
  })
}
