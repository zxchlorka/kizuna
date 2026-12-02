import { afterEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from '@/stores/toast'

vi.stubGlobal('window', globalThis)

describe('toast action', () => {
  afterEach(() => {
    vi.useRealTimers()
    useToastStore.setState({ toasts: [] })
  })

  it('keeps the action and stays 8 s instead of 3.2 s', () => {
    vi.useFakeTimers()
    const onClick = vi.fn()
    useToastStore.getState().push({ tone: 'info', title: 'Deleted orders', action: { label: 'Undo', onClick } })
    useToastStore.getState().push({ tone: 'info', title: 'Copied' })

    const [withAction] = useToastStore.getState().toasts
    expect(withAction.action?.label).toBe('Undo')
    withAction.action?.onClick()
    expect(onClick).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(3300)
    expect(useToastStore.getState().toasts.map((toast) => toast.title)).toEqual(['Deleted orders'])
    vi.advanceTimersByTime(5000)
    expect(useToastStore.getState().toasts).toEqual([])
  })
})
