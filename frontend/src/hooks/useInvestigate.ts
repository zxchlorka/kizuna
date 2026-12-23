import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { DEFAULT_HOURS, investigationPath, type LinkPlace } from '@/lib/investigate'
import { useInvestigationStore } from '@/stores/investigation'

/** Opens the investigation of one id. The period of the last one stays. */
export function useInvestigate() {
  const navigate = useNavigate()
  return useCallback(
    (start: LinkPlace, value: string) => {
      const hours = useInvestigationStore.getState().query?.hours ?? DEFAULT_HOURS
      navigate(investigationPath({ start, value, hours }))
    },
    [navigate]
  )
}
