import type { SessionUser } from './types'

/** Pages that can be given to a user with custom access. Insights, Settings and every admin action stay admin-only. */
export const PAGES = ['dashboard', 'sale', 'patients', 'invoices', 'receipts', 'inventory', 'appointments'] as const
export type Page = (typeof PAGES)[number]

/**
 * What a user with custom access may call: the channel is allowed when they have ONE of these pages ('*' = always).
 * Every 'user' channel must be listed; a channel that is missing here is refused (a test checks the list).
 */
export const CHANNEL_PAGES: Record<string, Page[] | '*'> = {
  'auth:changePassword': '*',
  'auth:printRecovery': '*',
  'settings:get': '*',
  'email:pending': '*',
  'sync:status': '*',
  'sync:now': '*',
  'users:names': ['sale'],
  'patients:search': ['patients', 'sale', 'appointments'],
  'patients:get': ['patients', 'sale', 'appointments'],
  'patients:profile': ['patients', 'sale'],
  'patients:nextFileNo': ['patients', 'sale'],
  'patients:create': ['patients', 'sale'],
  'patients:update': ['patients'],
  'photos:get': ['patients'],
  'photos:add': ['patients'],
  'products:list': ['inventory', 'sale'],
  'products:byBarcode': ['inventory', 'sale'],
  'products:batches': ['inventory'],
  'products:movements': ['inventory'],
  'services:list': ['inventory', 'sale'],
  'notices:list': ['inventory', 'sale'],
  'notices:markRead': ['inventory', 'sale'],
  'invoices:create': ['sale'],
  'invoices:get': ['invoices'],
  'invoices:list': ['invoices'],
  'invoices:addPayment': ['invoices'],
  'receipts:generate': ['invoices', 'receipts'],
  // Someone who only makes sales reaches the receipts of their own sales (checked in receiptRow).
  'receipts:open': ['receipts', 'invoices', 'sale'],
  'receipts:html': ['receipts', 'invoices', 'sale'],
  'receipts:email': ['receipts', 'invoices', 'sale'],
  'receipts:print': ['receipts', 'invoices', 'sale'],
  'receipts:whatsapp': ['receipts', 'invoices', 'sale'],
  'receipts:list': ['receipts'],
  'app:whatsapp': ['patients', 'appointments', 'dashboard'],
  'appointments:list': ['appointments', 'dashboard'],
  'appointments:save': ['appointments'],
  'appointments:delete': ['appointments'],
  'reports:dashboard': ['dashboard']
}

/** May this user use the page? Admins and normal staff: yes. Custom access: only the chosen pages. */
export function can(u: Pick<SessionUser, 'role' | 'access'> | null | undefined, page: Page): boolean {
  if (!u) return false
  return u.role === 'admin' || !u.access || u.access.includes(page)
}

export function canCall(u: Pick<SessionUser, 'role' | 'access'>, channel: string): boolean {
  if (u.role === 'admin' || !u.access) return true
  const need = Object.prototype.hasOwnProperty.call(CHANNEL_PAGES, channel) ? CHANNEL_PAGES[channel] : undefined
  return need === '*' || !!need?.some((p) => u.access!.includes(p))
}
