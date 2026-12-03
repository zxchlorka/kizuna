// Environment tags carry colour because the environment is what the eye looks for:
// production is red to stop a hand, dev and stage get their own calm hues.
export function getConnectionTagClass(tag: string) {
  const normalized = tag.trim().toLowerCase()

  if (normalized === 'production' || normalized === 'prod') {
    return 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
  }

  if (normalized === 'development' || normalized === 'dev') {
    return 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
  }

  if (normalized === 'staging' || normalized === 'stage') {
    return 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300'
  }

  return 'border-border bg-secondary text-secondary-foreground'
}
