import { useEffect } from 'react'
import { NavLink, useLocation } from 'react-router-dom'

import { useNavBadges } from './use-nav-badges'

const KEY = 'plan-tab'
type PlanPath = '/upcoming' | '/debts' | '/reminders' | '/savings'
const PATHS: PlanPath[] = ['/upcoming', '/debts', '/reminders', '/savings']

/** Where the pill's Plan goes: the half of Plan open last, on this device. */
export function lastPlanPath(): PlanPath {
  try {
    const saved = localStorage.getItem(KEY)
    return PATHS.find((path) => path === saved) ?? '/upcoming'
  } catch {
    return '/upcoming'
  }
}

function remember(path: PlanPath) {
  try {
    localStorage.setItem(KEY, path)
  } catch {
    // Private mode or blocked storage: Plan opens on Upcoming.
  }
}

/**
 * Plan's tabs on a phone — Upcoming, Debts, Reminders (2026-12-12) and Savings
 * (2027-01-02) as one page, the way Funds held Wallets and Allocations (design/navigation-redesign.html). Each is
 * still its own route, so a link or a reload lands where it should; this
 * only joins them under the one pill item. Hidden from `lg`, where the
 * sidebar lists them. Each tab is as wide as its label
 * needs, so four fit a phone.
 */
export function PlanSwitch() {
  const { pathname } = useLocation()
  const { overdue, reminders } = useNavBadges()
  const current: PlanPath = PATHS.find((path) => pathname.startsWith(path)) ?? '/upcoming'
  useEffect(() => remember(current), [current])

  const tabs: { path: PlanPath; label: string; count?: number }[] = [
    { path: '/upcoming', label: 'Upcoming', count: overdue },
    { path: '/debts', label: 'Debts' },
    { path: '/reminders', label: 'Reminders', count: reminders },
    { path: '/savings', label: 'Savings' },
  ]

  return (
    <nav aria-label="Plan" className="flex gap-0.5 rounded-lg bg-muted p-1 lg:hidden">
      {tabs.map(({ path, label, count }) => (
        <NavLink
          key={path}
          to={path}
          replace
          className={({ isActive }) =>
            [
              'flex h-9 flex-auto items-center justify-center gap-1 rounded-[0.625rem] px-1 text-[0.8125rem] min-[390px]:text-sm font-semibold transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
              isActive
                ? 'bg-card text-foreground ring-1 ring-border'
                : 'text-muted-foreground hover:text-foreground',
            ].join(' ')
          }
        >
          {label}
          {count ? (
            <span className="rounded-full bg-destructive px-1.5 text-[0.6875rem] leading-4.5 font-bold text-destructive-foreground">
              {count}
              <span className="sr-only"> overdue</span>
            </span>
          ) : null}
        </NavLink>
      ))}
    </nav>
  )
}
