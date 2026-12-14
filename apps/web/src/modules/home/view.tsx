import { createContext, useContext } from 'react'

/**
 * Home's two views: Today (the board) and Lists (every to-do and repeating
 * job). Home is the workspace's front page (/:orgSlug) and has no sub-pages of
 * its own, so the choice is held here rather than in the address.
 */
export type HomeView = 'today' | 'lists'

export const HomeViewContext = createContext<{ view: HomeView; set: (v: HomeView) => void }>({ view: 'today', set: () => undefined })

export function useHomeView() {
  return useContext(HomeViewContext)
}
